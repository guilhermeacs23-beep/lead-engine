"""Gravação no Postgres. Tudo de uma coleta entra em uma transação: ou entra inteira, ou não entra."""
import hashlib
import json

import psycopg
from psycopg.types.json import Jsonb

from .modelos import PrecatorioColetado, ProcessoRadar, esfera_de

# coalesce(novo, atual): fonte que não traz o campo não apaga o que outra já trouxe.
# "xmax = 0" só é verdadeiro na linha recém-inserida, e separa novos de atualizados.
UPSERT = """
insert into public.prec_precatorios as p (tribunal, numero_cnj, numero_oficio, ente_id, natureza, preferencia, ano_orcamento,
  apresentado_em, posicao_fila, valor_face, valor_saldo, data_base, status_pagamento, situacao_original, visto_na_lista_em)
values (%(tribunal)s, %(numero_cnj)s, %(numero_oficio)s, %(ente_id)s, %(natureza)s, %(preferencia)s, %(ano_orcamento)s,
  %(apresentado_em)s, %(posicao_fila)s, %(valor_face)s, %(valor_saldo)s, %(data_base)s, coalesce(%(status)s, 'requisitado')::public.prec_status_precatorio,
  %(situacao_original)s, now())
on conflict (tribunal, numero_cnj) do update set
  numero_oficio = coalesce(excluded.numero_oficio, p.numero_oficio), ente_id = coalesce(excluded.ente_id, p.ente_id),
  natureza = case when excluded.natureza = 'nao_informada' then p.natureza else excluded.natureza end,
  preferencia = coalesce(excluded.preferencia, p.preferencia), ano_orcamento = coalesce(excluded.ano_orcamento, p.ano_orcamento),
  apresentado_em = coalesce(excluded.apresentado_em, p.apresentado_em), posicao_fila = excluded.posicao_fila,
  valor_face = coalesce(excluded.valor_face, p.valor_face), valor_saldo = coalesce(excluded.valor_saldo, p.valor_saldo),
  data_base = coalesce(excluded.data_base, p.data_base),
  status_pagamento = coalesce(%(status)s::public.prec_status_precatorio, p.status_pagamento),
  situacao_original = coalesce(excluded.situacao_original, p.situacao_original), visto_na_lista_em = excluded.visto_na_lista_em
returning id, xmax = 0
"""


class Banco:
    def __init__(self, url: str):
        self.con = psycopg.connect(url, autocommit=True, prepare_threshold=None)  # compatível com o pooler do Supabase

    def iniciar(self, fonte: str) -> str:
        return self.con.execute("insert into public.prec_coletas (fonte) values (%s) returning id", (fonte,)).fetchone()[0]

    def finalizar(self, coleta, status: str, erro: str | None = None, cursor=None, **n) -> None:
        self.con.execute(
            "update public.prec_coletas set terminada_em = now(), status = %s, erro = %s, cursor = %s, lidos = %s, novos = %s, atualizados = %s, rejeitados = %s where id = %s",
            (status, erro, Jsonb(cursor) if cursor else None, n.get("lidos", 0), n.get("novos", 0), n.get("atualizados", 0), n.get("rejeitados", 0), coleta))

    def ultimo_cursor(self, fonte: str):
        r = self.con.execute("select cursor from public.prec_coletas where fonte = %s and cursor is not null order by iniciada_em desc limit 1", (fonte,)).fetchone()
        return r[0] if r else None

    def filtrar(self, itens: list[PrecatorioColetado], minimo) -> list[PrecatorioColetado]:
        """Só interessa crédito a partir do mínimo. Quem já está no banco continua sendo atualizado,
        mesmo que um pagamento parcial derrube o saldo abaixo do corte."""
        ja = {(t, n) for t, n in self.con.execute("select tribunal, numero_cnj from public.prec_precatorios")}
        return [i for i in itens if (i.valor_saldo if i.valor_saldo is not None else i.valor_face or 0) >= minimo or (i.tribunal, i.numero_cnj) in ja]

    def gravar(self, coleta, itens: list[PrecatorioColetado]) -> tuple[int, int]:
        novos = 0
        entes: dict[str, str] = {}
        # Mesmo número repetido no arquivo: fica a última ocorrência.
        unicos = {(i.tribunal, i.numero_cnj): i for i in itens}
        with self.con.transaction(), self.con.cursor() as cur:
            for i in unicos.values():
                if i.ente and i.ente not in entes:
                    entes[i.ente] = cur.execute(
                        "insert into public.prec_entes (nome, esfera, uf, regime) values (%s,%s,%s,%s) "
                        "on conflict (nome) do update set uf = coalesce(prec_entes.uf, excluded.uf) returning id",
                        (i.ente, esfera_de(i.ente), i.uf, i.regime)).fetchone()[0]
                dados = i.model_dump(exclude={"bruto", "fonte", "url", "ente", "uf", "regime"}) | {"ente_id": entes.get(i.ente)}
                pid, novo = cur.execute(UPSERT, dados).fetchone()
                novos += novo
                conteudo = json.dumps(i.bruto, ensure_ascii=False, sort_keys=True)
                cur.execute(
                    "insert into public.prec_fontes (precatorio_id, coleta_id, fonte, url, hash_conteudo, conteudo) values (%s,%s,%s,%s,%s,%s) on conflict do nothing",
                    (pid, coleta, i.fonte, i.url, hashlib.sha256(conteudo.encode()).hexdigest(), Jsonb(i.bruto)))
        return novos, len(unicos) - novos

    def marcar_ausentes(self, fonte: str, entes: set[str]) -> int:
        """Quem saiu da lista pode ter sido pago ou cancelado: vira 'verificar', nunca 'quitado' por dedução.
        Só olha entes presentes nesta coleta e desiste se mais de 30% sumiu de uma vez (lista incompleta)."""
        with self.con.transaction():
            corte = "now() - interval '1 hour'"
            base = """from public.prec_precatorios p join public.prec_entes e on e.id = p.ente_id
                      where e.nome = any(%s) and p.status_pagamento in ('requisitado','pago_parcial')
                      and exists (select 1 from public.prec_fontes f where f.precatorio_id = p.id and f.fonte = %s)"""
            total, sumiram = self.con.execute(f"select count(*), count(*) filter (where p.visto_na_lista_em < {corte}) {base}", (list(entes), fonte)).fetchone()
            if not sumiram or sumiram > total * 0.3:
                return 0
            return self.con.execute(
                f"update public.prec_precatorios set status_pagamento = 'verificar', posicao_fila = null where id in (select p.id {base} and p.visto_na_lista_em < {corte})",
                (list(entes), fonte)).rowcount

    def gravar_radar(self, itens: list[ProcessoRadar]) -> None:
        with self.con.transaction(), self.con.cursor() as cur:
            cur.executemany(
                """insert into public.prec_radar as r (tribunal, numero_cnj, classe, orgao_julgador, expedicao_em, atualizado_na_fonte, precatorio_id)
                values (%(tribunal)s,%(numero_cnj)s,%(classe)s,%(orgao_julgador)s,%(expedicao_em)s,%(atualizado_na_fonte)s,
                  (select id from public.prec_precatorios where tribunal = %(tribunal)s and numero_cnj = %(numero_cnj)s))
                on conflict (tribunal, numero_cnj) do update set classe = excluded.classe, orgao_julgador = excluded.orgao_julgador,
                  expedicao_em = coalesce(excluded.expedicao_em, r.expedicao_em), atualizado_na_fonte = excluded.atualizado_na_fonte,
                  precatorio_id = coalesce(r.precatorio_id, excluded.precatorio_id)""",
                [i.model_dump() for i in itens])
