-- Roda dentro de uma transação e desfaz tudo no fim. Qualquer falha interrompe.
\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('11111111-1111-1111-1111-111111111111'),('22222222-2222-2222-2222-222222222222');
insert into prec_membros(user_id,papel) values ('11111111-1111-1111-1111-111111111111','gestor');
insert into profiles(id,nome) values ('11111111-1111-1111-1111-111111111111','Dono'),('22222222-2222-2222-2222-222222222222','Oficina');
insert into prec_entes(id,nome,esfera) values ('33333333-3333-3333-3333-333333333333','ESTADO TESTE','estado');
insert into prec_precatorios(id,tribunal,numero_cnj,ente_id,natureza,ano_orcamento,valor_face,posicao_fila)
 values ('44444444-4444-4444-4444-444444444444','TJPR','99999990020258167000','33333333-3333-3333-3333-333333333333','alimentar',2026,4000000,10);
create function pg_temp.falha(cmd text, trecho text) returns void language plpgsql as $$
begin
  begin execute cmd; exception when others then
    if sqlerrm not ilike '%'||trecho||'%' then raise exception 'erro inesperado em [%]: %', cmd, sqlerrm; end if; return; end;
  raise exception 'deveria ter falhado: %', cmd;
end $$;
set local role anon;
select pg_temp.falha('select * from public.leads','permission denied');
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin if (select count(*) from prec_precatorios) + (select count(*) from prec_v_elegiveis) <> 0 or not exists (select 1 from leads where empresa = 'teste 1') then raise exception 'acesso de quem não é membro'; end if; end $$;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
select pg_temp.falha('insert into prec_membros(user_id) values (auth.uid())','permission denied');
select pg_temp.falha('update prec_precatorios set valor_face = 1','permission denied');
do $$ begin if (select score from prec_precatorios where id='44444444-4444-4444-4444-444444444444') <> 80 then raise exception 'score'; end if;
 if not exists (select 1 from prec_v_elegiveis where precatorio_id='44444444-4444-4444-4444-444444444444') then raise exception 'elegibilidade'; end if; end $$;
select prec_abrir_operacao('44444444-4444-4444-4444-444444444444') lead \gset
select pg_temp.falha('select prec_abrir_operacao(''44444444-4444-4444-4444-444444444444'')','já está no funil');
select status from leads where false;
select id op from prec_operacoes where lead_id = :'lead' \gset
insert into pipeline_historico(lead_id,etapa_para) values (:'lead','minerado');
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin if exists (select 1 from leads where segmento='precatorio') or exists (select 1 from pipeline_historico) then raise exception 'cartão vazou'; end if; end $$;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
update leads set status='em_prospeccao' where id=:'lead';
select pg_temp.falha(format('update leads set status=''documentacao'' where id=%L',:'lead'),'titular do crédito');
insert into prec_credores(id,tipo,nome,documento) values ('55555555-5555-5555-5555-555555555555','PF','Credor Teste','12345678909');
update prec_operacoes set credor_id='55555555-5555-5555-5555-555555555555' where id=:'op';
insert into prec_contatos(credor_id,tipo,valor,fonte,base_legal) values ('55555555-5555-5555-5555-555555555555','whatsapp','+55 (41) 99999-0000','autos','legitimo_interesse');
update leads set status='documentacao' where id=:'lead';
update prec_operacoes set documentos_ok=true where id=:'op';
select pg_temp.falha(format('update leads set status=''em_cotacao'' where id=%L',:'lead'),'proteção');
insert into prec_fidcs(id,razao_social,cnpj) values ('66666666-6666-6666-6666-666666666666','FIDC Teste','12345678000195');
insert into prec_protecoes(operacao_id,fidc_id,comprovante) values (:'op','66666666-6666-6666-6666-666666666666','protocolo 1');
update leads set status='em_cotacao' where id=:'lead';
select pg_temp.falha(format('update leads set status=''proposta_aceita'' where id=%L',:'lead'),'Nenhuma cotação');
insert into prec_cotacoes(id,operacao_id,fidc_id,valor_atualizado,desc_ir,desc_honorarios_destacados,teto_fidc,preco_cedente,honorario_fixo,custos_cartorio)
 values ('77777777-7777-7777-7777-777777777777',:'op','66666666-6666-6666-6666-666666666666',400000,12000,80000,210000,190000,15000,4000);
do $$ declare c prec_cotacoes; begin select * into c from prec_cotacoes;
 if (c.liquido_disponivel,c.desagio_valor,c.cedente_recebe,c.custo_total_fidc) is distinct from (308000.00,118000.00,190000.00,209000.00) then raise exception 'contas: %', c; end if; end $$;
select pg_temp.falha('update prec_cotacoes set status=''aceita''','transparencia');
select pg_temp.falha('update prec_cotacoes set status=''aceita'', honorario_informado_em=now(), honorario_fixo=20000','teto');
update prec_cotacoes set status='aceita', honorario_informado_em=now();
update leads set status='proposta_aceita' where id=:'lead';
update leads set status='cartorio' where id=:'lead';
insert into prec_formalizacoes(operacao_id,escritura_em,homologada_em) values (:'op',current_date,current_date);
select pg_temp.falha(format('update leads set status=''liquidado'' where id=%L',:'lead'),'Formalização incompleta');
update prec_formalizacoes set comunicacao_notarial_aplicavel=false, registro_eletronico_em=current_date, central_nacional_em=current_date, ente_comunicado_em=current_date, sem_vinculo_advogado=true;
select pg_temp.falha(format('update leads set status=''liquidado'' where id=%L',:'lead'),'ainda não recebido');
-- opt-out
select prec_registrar_opt_out('55555555-5555-5555-5555-555555555555','pediu no WhatsApp');
do $$ begin if (select count(*) from prec_contatos)<>0 or (select status from leads where segmento='precatorio')<>'descartado' then raise exception 'opt-out'; end if;
 if (select count(*) from prec_logs_lgpd)<>2 then raise exception 'log'; end if; end $$;
insert into prec_credores(id,tipo,nome) values ('88888888-8888-8888-8888-888888888888','PF','Outro cadastro');
select pg_temp.falha('insert into prec_contatos(credor_id,tipo,valor,fonte,base_legal) values (''88888888-8888-8888-8888-888888888888'',''telefone'',''41999990000'',''bureau'',''legitimo_interesse'')','opt-out');
select pg_temp.falha('update leads set telefone=''(41) 99999-0000''','opt-out');
select pg_temp.falha('delete from prec_logs_lgpd','permission denied');
reset role;
select pg_temp.falha('delete from prec_logs_lgpd','somente inclusão');
rollback;
\echo OK: funil, calculo, RLS e LGPD
