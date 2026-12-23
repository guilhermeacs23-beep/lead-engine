-- Precatórios dentro do Lead Engine.
-- Regras de negócio que não podem falhar ficam no banco, não na tela.
--
-- Acesso: este banco também atende a oficina, e hoje qualquer usuário logado consegue editar `profiles`.
-- Por isso o acesso aos precatórios tem lista própria (prec_membros), que só o service_role altera.

create table public.prec_membros (
  user_id uuid primary key references auth.users(id) on delete cascade,
  papel text not null default 'operador' check (papel in ('gestor','operador')),
  criado_em timestamptz not null default now()
);
alter table public.prec_membros enable row level security;
create policy membro_le on public.prec_membros for select to authenticated using (user_id = (select auth.uid()));
create function public.prec_membro() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.prec_membros where user_id = (select auth.uid())) $$;
create function public.prec_gestor() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.prec_membros where user_id = (select auth.uid()) and papel = 'gestor') $$;

create type public.prec_esfera          as enum ('uniao','estado','municipio','outro');
create type public.prec_regime_ente     as enum ('federal','geral','especial','nao_informado');
create type public.prec_natureza        as enum ('alimentar','comum','nao_informada');
create type public.prec_status_precatorio as enum ('requisitado','pago_parcial','quitado','suspenso','cancelado','verificar');
create type public.prec_objeto_cessao   as enum ('credito_principal','honorarios_destacados');
create type public.prec_status_cotacao  as enum ('rascunho','enviada','respondida','aceita','recusada','expirada');
create type public.prec_quem_paga       as enum ('fidc','cedente');
create type public.prec_evento_lgpd     as enum
  ('origem_registrada','enriquecimento','acesso','contato','opt_out','exportacao','eliminacao','compartilhamento_fidc');

-- 1. Fontes públicas ----------------------------------------------------------
create table public.prec_coletas (
  id            uuid primary key default gen_random_uuid(),
  fonte         text not null,                -- trf4_ordem_cronologica, tjpr_lista, datajud
  iniciada_em   timestamptz not null default now(),
  terminada_em  timestamptz,
  status        text not null default 'rodando' check (status in ('rodando','ok','erro','parcial')),
  lidos int not null default 0, novos int not null default 0, atualizados int not null default 0, rejeitados int not null default 0,
  cursor jsonb, erro text
);
create index coletas_fonte_idx on public.prec_coletas (fonte, iniciada_em desc);

create table public.prec_entes (
  id           uuid primary key default gen_random_uuid(),
  nome         text not null unique,
  esfera       public.prec_esfera not null default 'outro',
  uf           char(2),
  regime       public.prec_regime_ente not null default 'nao_informado',
  ajuste_score smallint not null default 0 check (ajuste_score between -30 and 30),
  ajuste_motivo text,
  revisado     boolean not null default false  -- esfera deduzida do nome; alguém confirmou?
);

create table public.prec_precatorios (
  id                uuid primary key default gen_random_uuid(),
  tribunal          text not null check (tribunal in ('TRF3','TRF4','TJSP','TJRS','TJSC','TJPR')),
  numero_cnj        char(20) not null check (numero_cnj ~ '^[0-9]{20}$'),
  numero_oficio     text,                      -- ex.: 2017/900085 (TJPR)
  processo_origem   char(20) check (processo_origem ~ '^[0-9]{20}$'),
  ente_id           uuid references public.prec_entes(id),
  natureza          public.prec_natureza not null default 'nao_informada',
  preferencia       text,                      -- idoso, doença grave, deficiência: como publicado
  ano_orcamento     smallint check (ano_orcamento between 1980 and 2100),
  apresentado_em    timestamp,
  posicao_fila      integer check (posicao_fila > 0),
  valor_face        numeric(18,2) check (valor_face >= 0),
  valor_saldo       numeric(18,2) check (valor_saldo >= 0),
  data_base         date,
  status_pagamento  public.prec_status_precatorio not null default 'requisitado',
  situacao_original text,
  honorarios_destacados boolean,               -- null = ainda não verificado nos autos
  valor_honorarios  numeric(18,2) check (valor_honorarios >= 0),
  score             smallint not null default 0 check (score between 0 and 100),
  score_detalhe     jsonb not null default '{}',
  visto_na_lista_em timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tribunal, numero_cnj)
);
create index precatorios_triagem_idx on public.prec_precatorios (score desc, valor_face desc)
  where status_pagamento in ('requisitado','pago_parcial');
create index precatorios_ente_idx on public.prec_precatorios (ente_id, posicao_fila);

-- Prova de origem: de onde saiu cada dado, quando, e o conteúdo exato.
create table public.prec_fontes (
  id            bigint generated always as identity primary key,
  precatorio_id uuid not null references public.prec_precatorios(id) on delete cascade,
  coleta_id     uuid references public.prec_coletas(id) on delete set null,
  fonte         text not null,
  url           text not null,
  hash_conteudo char(64) not null,
  conteudo      jsonb not null,
  coletado_em   timestamptz not null default now(),
  unique (precatorio_id, fonte, hash_conteudo)
);

-- Processos com ordem de expedição, vistos antes de o precatório entrar na lista.
create table public.prec_radar (
  tribunal text not null, numero_cnj char(20) not null, classe text, orgao_julgador text,
  expedicao_em timestamptz, atualizado_na_fonte timestamptz,
  precatorio_id uuid references public.prec_precatorios(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (tribunal, numero_cnj)
);

-- 2. Score e teses ------------------------------------------------------------
create table public.prec_score_pesos (
  unico boolean primary key default true check (unico),
  uniao smallint not null default 50, estado smallint not null default 30,
  municipio smallint not null default 15, outro smallint not null default 10,
  orcamento_vencido_ou_atual smallint not null default 30,
  orcamento_proximo smallint not null default 25, orcamento_futuro smallint not null default 10,
  alimentar smallint not null default 10,
  fila_ate_50 smallint not null default 10, fila_ate_300 smallint not null default 5
);
insert into public.prec_score_pesos default values;

create function public.prec_calcular_score() returns trigger
language plpgsql security definer set search_path = '' as $$
declare p public.prec_score_pesos; e public.prec_entes;
  v_ente int; v_ano int; v_nat int; v_fila int; v_aj int; hoje int := extract(year from now());
begin
  select * into p from public.prec_score_pesos;
  select * into e from public.prec_entes where id = new.ente_id;
  v_ente := case coalesce(e.esfera::text,'outro') when 'uniao' then p.uniao when 'estado' then p.estado
                 when 'municipio' then p.municipio else p.outro end;
  v_ano  := case when new.ano_orcamento is null then 0 when new.ano_orcamento <= hoje then p.orcamento_vencido_ou_atual
                 when new.ano_orcamento = hoje + 1 then p.orcamento_proximo else p.orcamento_futuro end;
  v_nat  := case when new.natureza = 'alimentar' then p.alimentar else 0 end;
  v_fila := case when new.posicao_fila <= 50 then p.fila_ate_50 when new.posicao_fila <= 300 then p.fila_ate_300 else 0 end;
  v_aj   := coalesce(e.ajuste_score, 0);
  new.score := greatest(0, least(100, v_ente + v_ano + v_nat + v_fila + v_aj));
  new.score_detalhe := jsonb_build_object('ente',v_ente,'orcamento',v_ano,'natureza',v_nat,'fila',v_fila,'ajuste_ente',v_aj);
  new.updated_at := now();
  return new;
end $$;
create trigger precatorios_score before insert or update on public.prec_precatorios
  for each row execute function public.prec_calcular_score();

-- Rode ao mudar pesos ou ajuste de ente, e na virada do ano.
create function public.prec_recalcular_scores() returns integer
language plpgsql security definer set search_path = '' as $$
declare n int; begin update public.prec_precatorios set score = score; get diagnostics n = row_count; return n; end $$;

create table public.prec_fidcs (
  id                 uuid primary key default gen_random_uuid(),
  razao_social       text not null,
  cnpj               char(14) not null check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  administrador      text, gestor text, contato_nome text, contato_email text, contato_telefone text,
  contrato_originacao_em date,                 -- sem contrato assinado não há proteção de lead
  dias_protecao      smallint not null default 90 check (dias_protecao between 1 and 365),
  ativo              boolean not null default true,
  created_at         timestamptz not null default now(),
  unique (cnpj)
);

create table public.prec_teses (
  id            uuid primary key default gen_random_uuid(),
  fidc_id       uuid references public.prec_fidcs(id) on delete cascade,  -- null = filtro geral
  nome          text not null,
  ticket_minimo numeric(18,2) not null default 1000000 check (ticket_minimo >= 0),
  ticket_maximo numeric(18,2) check (ticket_maximo >= ticket_minimo),
  tribunais     text[] not null default '{TRF3,TRF4,TJSP,TJRS,TJSC,TJPR}',
  esferas       public.prec_esfera[] not null default '{uniao,estado,municipio}',
  naturezas     public.prec_natureza[] not null default '{alimentar,comum}',
  ano_minimo smallint, ano_maximo smallint,
  score_minimo  smallint not null default 0 check (score_minimo between 0 and 100),
  ativa         boolean not null default true
);

-- 3. Pessoas e LGPD -----------------------------------------------------------
create table public.prec_advogados (
  id uuid primary key default gen_random_uuid(),
  nome text not null, oab_numero text not null, oab_uf char(2) not null, cpf char(11) check (cpf ~ '^[0-9]{11}$'),
  created_at timestamptz not null default now(),
  unique (oab_uf, oab_numero)
);

create table public.prec_credores (
  id uuid primary key default gen_random_uuid(),
  tipo char(2) not null check (tipo in ('PF','PJ')),
  nome text not null,
  documento varchar(14) check ((tipo = 'PF' and documento ~ '^[0-9]{11}$') or (tipo = 'PJ' and documento ~ '^[0-9A-Z]{12}[0-9]{2}$')),
  falecido boolean not null default false,     -- exige inventário/habilitação antes da cessão
  bloqueado_em timestamptz,                    -- preenchido pelo opt-out
  created_at timestamptz not null default now(),
  unique (documento)
);

create table public.prec_vinculos (
  id uuid primary key default gen_random_uuid(),
  precatorio_id uuid not null references public.prec_precatorios(id) on delete cascade,
  credor_id     uuid references public.prec_credores(id) on delete cascade,
  advogado_id   uuid references public.prec_advogados(id) on delete set null,
  objeto        public.prec_objeto_cessao not null,
  valor         numeric(18,2) check (valor >= 0),
  -- parcela principal pertence a um credor; honorários destacados pertencem ao advogado
  check ((objeto = 'credito_principal' and credor_id is not null) or (objeto = 'honorarios_destacados' and advogado_id is not null)),
  unique nulls not distinct (precatorio_id, credor_id, advogado_id, objeto)
);

create table public.prec_contatos (
  id uuid primary key default gen_random_uuid(),
  credor_id uuid references public.prec_credores(id) on delete cascade,
  advogado_id uuid references public.prec_advogados(id) on delete cascade,
  tipo text not null check (tipo in ('telefone','whatsapp','email')),
  valor text not null,
  fonte text not null,                         -- bureau, autos, site do escritório, indicação
  base_legal text not null check (base_legal in ('legitimo_interesse','consentimento','procedimento_preliminar_contrato')),
  obtido_em timestamptz not null default now(),
  check (num_nonnulls(credor_id, advogado_id) = 1)
);

-- Lista de supressão. Guarda só o hash: sobrevive à exclusão do cadastro e impede
-- que uma nova carga do bureau traga a pessoa de volta.
create table public.prec_bloqueios (
  chave_hash char(64) primary key,
  tipo text not null check (tipo in ('documento','oab','telefone','email')),
  motivo text, criado_em timestamptz not null default now(), criado_por uuid references public.profiles(id) on delete set null
);

create function public.prec_chave_bloqueio(p_tipo text, p_valor text) returns char(64)
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(case
    when p_tipo in ('telefone','whatsapp') then 'telefone:' || right(regexp_replace(p_valor,'[^0-9]','','g'), 11)
    when p_tipo = 'email' then 'email:' || lower(btrim(p_valor))
    else p_tipo || ':' || upper(regexp_replace(p_valor,'[^0-9A-Za-z]','','g')) end, 'UTF8')), 'hex')
$$;

create table public.prec_logs_lgpd (
  id bigint generated always as identity primary key,
  evento public.prec_evento_lgpd not null,
  titular_hash char(64),                       -- identifica sem guardar o documento
  credor_id uuid, advogado_id uuid, precatorio_id uuid,   -- sem FK: o log sobrevive ao cadastro
  fonte text, base_legal text, finalidade text, detalhe jsonb not null default '{}',
  usuario_id uuid default auth.uid(), criado_em timestamptz not null default now()
);
create index logs_lgpd_credor_idx on public.prec_logs_lgpd (credor_id, criado_em desc);
create function public.prec_log_imutavel() returns trigger language plpgsql set search_path = '' as $$
begin raise exception 'log LGPD é somente inclusão' using errcode = 'P0001'; end $$;
create trigger logs_lgpd_imutavel before update or delete on public.prec_logs_lgpd for each row execute function public.prec_log_imutavel();
create trigger logs_lgpd_sem_truncate before truncate on public.prec_logs_lgpd execute function public.prec_log_imutavel();

create function public.prec_contato_guarda() returns trigger
language plpgsql security definer set search_path = '' as $$
declare doc text; oab text;
begin
  select documento into doc from public.prec_credores where id = new.credor_id;
  select oab_uf || oab_numero into oab from public.prec_advogados where id = new.advogado_id;
  if exists (select 1 from public.prec_bloqueios where chave_hash in (
      public.prec_chave_bloqueio(new.tipo, new.valor), public.prec_chave_bloqueio('documento', doc), public.prec_chave_bloqueio('oab', oab)))
     or exists (select 1 from public.prec_credores where id = new.credor_id and bloqueado_em is not null) then
    raise exception 'Contato bloqueado por opt-out' using errcode = 'P0001';
  end if;
  insert into public.prec_logs_lgpd (evento, titular_hash, credor_id, advogado_id, fonte, base_legal, finalidade, detalhe)
  values ('enriquecimento', public.prec_chave_bloqueio('documento', doc), new.credor_id, new.advogado_id,
          new.fonte, new.base_legal, 'oferta de intermediação de cessão de precatório', jsonb_build_object('tipo', new.tipo));
  return new;
end $$;
create trigger contatos_guarda before insert or update on public.prec_contatos for each row execute function public.prec_contato_guarda();

-- O modal do Lead Engine grava telefone e e-mail direto no lead: a supressão vale ali também.
create function public.prec_lead_contato_guarda() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.prec_bloqueios where chave_hash in
     (public.prec_chave_bloqueio('telefone', nullif(new.telefone,'')), public.prec_chave_bloqueio('email', nullif(new.email,'')))) then
    raise exception 'Contato bloqueado por opt-out' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger leads_contato_guarda before insert or update of telefone, email on public.leads
  for each row execute function public.prec_lead_contato_guarda();

alter table public.leads add column if not exists motivo_descarte text;

-- 4. Operação comercial -------------------------------------------------------
-- Uma operação = um cartão do Kanban (leads). O cartão continua sendo do Lead Engine.
create table public.prec_operacoes (
  id            uuid primary key default gen_random_uuid(),
  lead_id       uuid not null unique references public.leads(id) on delete cascade,
  precatorio_id uuid not null references public.prec_precatorios(id),
  credor_id     uuid references public.prec_credores(id),
  advogado_id   uuid references public.prec_advogados(id),
  objeto        public.prec_objeto_cessao not null default 'credito_principal',
  fracao        numeric(7,4) not null default 100 check (fracao > 0 and fracao <= 100),
  documentos_ok boolean not null default false,
  created_at    timestamptz not null default now()
);
create index operacoes_precatorio_idx on public.prec_operacoes (precatorio_id);

create table public.prec_protecoes (
  id            uuid primary key default gen_random_uuid(),
  operacao_id   uuid not null references public.prec_operacoes(id) on delete cascade,
  fidc_id       uuid not null references public.prec_fidcs(id),
  registrado_em date not null default current_date,
  validade_dias smallint not null default 90 check (validade_dias between 1 and 365),
  vence_em      date generated always as (registrado_em + validade_dias) stored,
  comprovante   text not null,                 -- protocolo ou e-mail de aceite do FIDC
  unique (operacao_id, fidc_id, registrado_em)
);
create index protecoes_vencimento_idx on public.prec_protecoes (vence_em);

-- Honorário do intermediário: só valor fixo. Não existe coluna de percentual de propósito
-- (Resolução CNJ 705/2026, arts. 51 a 53).
create table public.prec_cotacoes (
  id                uuid primary key default gen_random_uuid(),
  operacao_id       uuid not null references public.prec_operacoes(id) on delete cascade,
  fidc_id           uuid not null references public.prec_fidcs(id),
  status            public.prec_status_cotacao not null default 'rascunho',
  valor_atualizado  numeric(18,2) not null check (valor_atualizado > 0),
  data_base         date not null default current_date,
  desc_ir           numeric(18,2) not null default 0 check (desc_ir >= 0),
  desc_pss          numeric(18,2) not null default 0 check (desc_pss >= 0),
  desc_honorarios_destacados numeric(18,2) not null default 0 check (desc_honorarios_destacados >= 0),
  desc_outros       numeric(18,2) not null default 0 check (desc_outros >= 0),   -- penhoras, cessões anteriores
  fracao            numeric(7,4) not null default 100 check (fracao > 0 and fracao <= 100),
  teto_fidc         numeric(18,2) not null check (teto_fidc > 0),   -- desembolso máximo aprovado, tudo incluído
  preco_cedente     numeric(18,2) not null check (preco_cedente > 0),
  honorario_fixo    numeric(18,2) not null default 0 check (honorario_fixo >= 0),
  honorario_pago_por public.prec_quem_paga not null default 'fidc',
  honorario_informado_em timestamptz,          -- quando o cedente foi avisado do valor
  custos_cartorio   numeric(18,2) not null default 0 check (custos_cartorio >= 0),
  custos_pagos_por  public.prec_quem_paga not null default 'fidc',
  valida_ate        date,
  created_at        timestamptz not null default now(),
  liquido_disponivel numeric(18,2) generated always as
    (round((valor_atualizado - desc_ir - desc_pss - desc_honorarios_destacados - desc_outros) * fracao / 100, 2)) stored,
  desagio_valor     numeric(18,2) generated always as
    (round((valor_atualizado - desc_ir - desc_pss - desc_honorarios_destacados - desc_outros) * fracao / 100, 2) - preco_cedente) stored,
  cedente_recebe    numeric(18,2) generated always as
    (preco_cedente - case when honorario_pago_por = 'cedente' then honorario_fixo else 0 end
                   - case when custos_pagos_por  = 'cedente' then custos_cartorio else 0 end) stored,
  custo_total_fidc  numeric(18,2) generated always as
    (preco_cedente + case when honorario_pago_por = 'fidc' then honorario_fixo else 0 end
                   + case when custos_pagos_por  = 'fidc' then custos_cartorio else 0 end) stored,
  check (desc_ir + desc_pss + desc_honorarios_destacados + desc_outros < valor_atualizado),
  check (preco_cedente <= round((valor_atualizado - desc_ir - desc_pss - desc_honorarios_destacados - desc_outros) * fracao / 100, 2)),
  constraint aceite_exige_transparencia check (status <> 'aceita' or honorario_informado_em is not null),
  constraint aceite_cabe_no_teto check (status <> 'aceita' or
    preco_cedente + case when honorario_pago_por = 'fidc' then honorario_fixo else 0 end
                  + case when custos_pagos_por = 'fidc' then custos_cartorio else 0 end <= teto_fidc)
);
create unique index uma_cotacao_aceita on public.prec_cotacoes (operacao_id) where status = 'aceita';

-- Etapas formais da cessão. A comunicação notarial só se aplica quando houver.
create table public.prec_formalizacoes (
  operacao_id           uuid primary key references public.prec_operacoes(id) on delete cascade,
  comunicacao_notarial_em date, comunicacao_notarial_aplicavel boolean not null default true,
  escritura_em          date, cartorio text, livro_folha text,
  registro_eletronico_em date,
  central_nacional_em   date,
  ente_comunicado_em    date,                  -- crédito contra a União: formulário da AGU
  homologada_em         date,
  sem_vinculo_advogado  boolean not null default false,  -- declaração do art. 18
  honorario_recebido_em date, nota_fiscal text,
  check (homologada_em is null or escritura_em is not null)
);

-- Trava do funil: o cartão só avança se a etapa anterior estiver provada.
create function public.prec_funil_guarda() returns trigger
language plpgsql security definer set search_path = '' as $$
declare o public.prec_operacoes; f public.prec_formalizacoes; ordem text[] :=
  '{minerado,em_prospeccao,documentacao,em_cotacao,proposta_aceita,cartorio,liquidado}'; n int;
begin
  if new.segmento is distinct from 'precatorio' or new.status is not distinct from old.status then return new; end if;
  if new.status is null or new.status not in ('minerado','em_prospeccao','documentacao','em_cotacao','proposta_aceita','cartorio','liquidado','descartado') then
    raise exception 'Etapa inválida para precatório: %', new.status; end if;
  new.etapa_em := now();
  if new.status = 'descartado' then
    if coalesce(btrim(new.motivo_descarte),'') = '' then raise exception 'Informe o motivo do descarte'; end if;
  else
    select * into o from public.prec_operacoes where lead_id = new.id;
    n := array_position(ordem, new.status);
    if n >= 2 and exists (select 1 from public.prec_credores c where c.id = o.credor_id and c.bloqueado_em is not null) then
      raise exception 'Credor pediu para não ser contatado (opt-out)'; end if;
    if n >= 3 and o.credor_id is null and o.advogado_id is null then
      raise exception 'Identifique o titular do crédito antes de coletar documentos'; end if;
    if n >= 4 and not coalesce(o.documentos_ok, false) then
      raise exception 'Documentação incompleta'; end if;
    if n = 4 and not exists (select 1 from public.prec_protecoes p where p.operacao_id = o.id and p.vence_em >= current_date) then
      raise exception 'Registre a proteção do lead no FIDC antes de enviar a cotação'; end if;
    if n >= 5 and not exists (select 1 from public.prec_cotacoes c where c.operacao_id = o.id and c.status = 'aceita') then
      raise exception 'Nenhuma cotação aceita'; end if;
    if n >= 7 then
      select * into f from public.prec_formalizacoes where operacao_id = o.id;
      if f.homologada_em is null or f.registro_eletronico_em is null or f.central_nacional_em is null
         or f.ente_comunicado_em is null or not f.sem_vinculo_advogado
         or (f.comunicacao_notarial_aplicavel and f.comunicacao_notarial_em is null) then
        raise exception 'Formalização incompleta: confira as etapas da cessão'; end if;
      if f.honorario_recebido_em is null then raise exception 'Honorário ainda não recebido'; end if;
    end if;
  end if;
  return new;
end $$;
create trigger leads_funil before update of status on public.leads for each row execute function public.prec_funil_guarda();

-- 5. Funções chamadas pela tela ------------------------------------------------
create function public.prec_abrir_operacao(p_precatorio uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare p record; v_lead uuid;
begin
  if not public.prec_membro() then raise exception 'Usuário sem acesso'; end if;
  select x.*, e.nome ente, e.uf into p from public.prec_precatorios x left join public.prec_entes e on e.id = x.ente_id where x.id = p_precatorio;
  if not found then raise exception 'Precatório não encontrado'; end if;
  if p.status_pagamento not in ('requisitado','pago_parcial') then raise exception 'Precatório não elegível: %', p.status_pagamento; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_precatorio::text, 0));  -- dois cliques não abrem dois cartões
  if exists (select 1 from public.prec_operacoes o join public.leads l on l.id = o.lead_id
             where o.precatorio_id = p.id and o.objeto = 'credito_principal' and l.status not in ('descartado','liquidado')) then
    raise exception 'Este precatório já está no funil'; end if;
  insert into public.leads (tenant_id, empresa, segmento, estado, fonte, status, valor_estimado, score_ia, em_pipeline, responsavel_id, etapa_em)
  values ('00000000-0000-0000-0000-000000000001', coalesce(p.ente,'Ente não informado') || ' · ' || coalesce(p.numero_oficio, regexp_replace(p.numero_cnj, '^(\d{7})(\d{2})(\d{4}).*$', '\1-\2.\3')), 'precatorio', p.uf, lower(p.tribunal),
          'minerado', coalesce(p.valor_saldo, p.valor_face), p.score, true, (select id from public.profiles where id = (select auth.uid())), now())
  returning id into v_lead;
  insert into public.prec_operacoes (lead_id, precatorio_id) values (v_lead, p.id);
  return v_lead;
end $$;

create function public.prec_registrar_opt_out(p_credor uuid, p_motivo text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.prec_credores;
begin
  if not public.prec_membro() then raise exception 'Usuário sem acesso'; end if;
  select * into c from public.prec_credores where id = p_credor for update;
  if not found then raise exception 'Credor não encontrado'; end if;
  insert into public.prec_bloqueios (chave_hash, tipo, motivo, criado_por)
    select public.prec_chave_bloqueio('documento', c.documento), 'documento', p_motivo, auth.uid() where c.documento is not null
    union select public.prec_chave_bloqueio(k.tipo, k.valor), case k.tipo when 'whatsapp' then 'telefone' else k.tipo end, p_motivo, auth.uid()
      from public.prec_contatos k where k.credor_id = c.id
  on conflict do nothing;
  delete from public.prec_contatos where credor_id = c.id;
  update public.prec_credores set bloqueado_em = now() where id = c.id;
  update public.leads set status = 'descartado', motivo_descarte = 'Opt-out LGPD', telefone = null, email = null
    where status not in ('descartado','liquidado') and id in (select lead_id from public.prec_operacoes where credor_id = c.id);
  insert into public.prec_logs_lgpd (evento, titular_hash, credor_id, detalhe)
    values ('opt_out', public.prec_chave_bloqueio('documento', c.documento), c.id, jsonb_build_object('motivo', p_motivo));
end $$;

-- 6. Visões da tela ------------------------------------------------------------
create view public.prec_v_elegiveis with (security_invoker = true) as
select t.id tese_id, t.nome tese, p.id precatorio_id, p.tribunal, p.numero_cnj, p.numero_oficio,
       e.nome ente, e.esfera, p.natureza, p.ano_orcamento, p.posicao_fila, coalesce(p.valor_saldo, p.valor_face) valor, p.score, p.score_detalhe
from public.prec_teses t
join public.prec_precatorios p on p.tribunal = any (t.tribunais) and p.natureza = any (t.naturezas)
 and coalesce(p.valor_saldo, p.valor_face) >= t.ticket_minimo
 and (t.ticket_maximo is null or coalesce(p.valor_saldo, p.valor_face) <= t.ticket_maximo)
 and p.score >= t.score_minimo
 and (t.ano_minimo is null or p.ano_orcamento >= t.ano_minimo) and (t.ano_maximo is null or p.ano_orcamento <= t.ano_maximo)
 and p.status_pagamento in ('requisitado','pago_parcial')
join public.prec_entes e on e.id = p.ente_id and e.esfera = any (t.esferas)
where t.ativa;

create view public.prec_v_dashboard with (security_invoker = true) as
select
  coalesce(sum(l.valor_estimado) filter (where l.status not in ('descartado','liquidado')), 0) vgp_em_negociacao,
  count(*) filter (where l.status not in ('descartado','liquidado')) operacoes_ativas,
  coalesce(sum(c.honorario_fixo) filter (where l.status in ('proposta_aceita','cartorio')), 0) honorarios_contratados,
  coalesce(sum(c.honorario_fixo) filter (where l.status = 'liquidado'), 0) honorarios_recebidos
from public.leads l left join public.prec_operacoes o on o.lead_id = l.id
left join public.prec_cotacoes c on c.operacao_id = o.id and c.status = 'aceita'
where l.segmento = 'precatorio';

create view public.prec_v_conversao_tribunal with (security_invoker = true) as
select p.tribunal, count(*) operacoes,
  count(*) filter (where l.status = 'liquidado') liquidadas,
  count(*) filter (where l.status = 'descartado') descartadas,
  round(100.0 * count(*) filter (where l.status = 'liquidado') / nullif(count(*) filter (where l.status in ('liquidado','descartado')), 0), 1) conversao_pct
from public.prec_operacoes o join public.leads l on l.id = o.lead_id join public.prec_precatorios p on p.id = o.precatorio_id
group by p.tribunal;

create view public.prec_v_protecoes_vencendo with (security_invoker = true) as
select distinct on (g.operacao_id, g.fidc_id) o.lead_id, l.empresa, f.razao_social fidc, g.vence_em, g.vence_em - current_date dias_restantes
from public.prec_protecoes g join public.prec_operacoes o on o.id = g.operacao_id
join public.leads l on l.id = o.lead_id and l.status not in ('descartado','liquidado')
join public.prec_fidcs f on f.id = g.fidc_id
order by g.operacao_id, g.fidc_id, g.vence_em desc;

-- 7. Acesso --------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array '{prec_coletas,prec_entes,prec_precatorios,prec_fontes,prec_radar,prec_score_pesos,prec_logs_lgpd,prec_bloqueios}'::text[] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  foreach t in array '{prec_coletas,prec_entes,prec_precatorios,prec_fontes,prec_radar,prec_score_pesos}'::text[] loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.prec_membro()))', t||'_le', t);
  end loop;
  foreach t in array '{prec_fidcs,prec_teses,prec_advogados,prec_credores,prec_vinculos,prec_contatos,prec_operacoes,prec_protecoes,prec_cotacoes,prec_formalizacoes}'::text[] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.prec_membro())) with check ((select public.prec_membro()))', t||'_membros', t);
  end loop;
end $$;
create policy logs_le on public.prec_logs_lgpd for select to authenticated using ((select public.prec_gestor()));
create policy logs_inclui on public.prec_logs_lgpd for insert to authenticated with check ((select public.prec_membro()));
create policy pesos_gestor on public.prec_score_pesos for update to authenticated using ((select public.prec_gestor()));
create policy entes_gestor on public.prec_entes for update to authenticated using ((select public.prec_gestor()));
create policy honorarios_verifica on public.prec_precatorios for update to authenticated using ((select public.prec_membro()));

-- O cartão mora em `leads`: quem não é membro não vê o cartão, nem o que está pendurado nele.
drop policy leads_logados on public.leads;
create policy leads_logados on public.leads for all to authenticated
  using (segmento is distinct from 'precatorio' or (select public.prec_membro()))
  with check (segmento is distinct from 'precatorio' or (select public.prec_membro()));
drop policy atividades_logados on public.atividades;
create policy atividades_logados on public.atividades for all to authenticated
  using (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id))
  with check (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id));
drop policy pipeline_historico_logados on public.pipeline_historico;
create policy pipeline_historico_logados on public.pipeline_historico for all to authenticated
  using (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id))
  with check (lead_id is null or exists (select 1 from public.leads l where l.id = lead_id));

do $$ declare t text; begin
  foreach t in array '{prec_membros,prec_coletas,prec_entes,prec_precatorios,prec_fontes,prec_radar,prec_score_pesos,prec_bloqueios,prec_logs_lgpd,prec_fidcs,prec_teses,prec_advogados,prec_credores,prec_vinculos,prec_contatos,prec_operacoes,prec_protecoes,prec_cotacoes,prec_formalizacoes,prec_v_elegiveis,prec_v_dashboard,prec_v_conversao_tribunal,prec_v_protecoes_vencendo}'::text[] loop
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    if t <> 'prec_bloqueios' then execute format('grant select on public.%I to authenticated', t); end if;
  end loop;
  foreach t in array '{prec_fidcs,prec_teses,prec_advogados,prec_credores,prec_vinculos,prec_contatos,prec_operacoes,prec_protecoes,prec_cotacoes,prec_formalizacoes}'::text[] loop
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
grant insert on public.prec_logs_lgpd to authenticated;
grant update on public.prec_score_pesos to authenticated;
grant update (esfera, uf, regime, ajuste_score, ajuste_motivo, revisado) on public.prec_entes to authenticated;
grant update (honorarios_destacados, valor_honorarios, processo_origem) on public.prec_precatorios to authenticated;

revoke execute on function public.prec_membro(), public.prec_gestor(), public.prec_recalcular_scores(), public.prec_abrir_operacao(uuid),
  public.prec_registrar_opt_out(uuid, text), public.prec_chave_bloqueio(text, text), public.prec_calcular_score(), public.prec_log_imutavel(),
  public.prec_contato_guarda(), public.prec_lead_contato_guarda(), public.prec_funil_guarda() from public, anon, authenticated;
grant execute on function public.prec_membro(), public.prec_gestor(), public.prec_abrir_operacao(uuid), public.prec_registrar_opt_out(uuid, text) to authenticated;
grant execute on function public.prec_recalcular_scores() to service_role;

insert into public.prec_teses (nome) values ('Milionários');
