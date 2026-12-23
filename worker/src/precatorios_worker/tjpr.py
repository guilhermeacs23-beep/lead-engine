"""Lista de ordem cronológica do TJPR, a partir do arquivo baixado no portal.

O robots.txt do tribunal veda robôs nos endereços da consulta e da exportação CSV (/*p_p_id=).
Por isso uma pessoa exporta a lista do ente em
https://www.tjpr.jus.br/precatorios-em-ordem-cronologica-de-pagamento e o worker lê o arquivo.
"""
import csv
import io
import re
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Iterator

import pdfplumber

from .modelos import PrecatorioColetado, dinheiro, limpar, natureza_de, sem_acento, situacao_para_status

PAGINA = "https://www.tjpr.jus.br/precatorios-em-ordem-cronologica-de-pagamento"
FONTE = "tjpr_lista"
# campo interno -> trechos aceitos no cabeçalho (sem acento)
COLUNAS = {
    "origem": ("TRIB. ORIGEM", "TRIBUNAL DE ORIGEM"),
    "ordem": ("ORDEM",), "oficio": ("PRECATORIO", "OFICIO"), "suspenso": ("SUSPENSO",), "natureza": ("NATUREZA",),
    "orcamento": ("ORCAMENTO",), "data": ("DATA P/ ORDEM", "DATA PARA ORDEM", "APRESENTACAO"),
    "autos": ("PROJUDI", "AUTOS DO PRECATORIO"), "valor": ("VALOR DEFERIDO",), "situacao": ("SITUACAO",),
    "ente": ("ORGAO DEVEDOR", "ENTE DEVEDOR", "DEVEDOR"), "prioridade": ("PRIORIDADE",),
}
# No regime especial a fila é unificada: a mesma lista traz créditos da Justiça do Trabalho e do TRF4,
# com numeração própria e sem autos no TJPR. O TRF4 já vem pela coleta dele; o TRT9 está fora do escopo.
FORA_DO_ESCOPO = {"TRT9", "TRF4"}
OBRIGATORIAS = {"oficio", "autos", "valor", "orcamento"}


def mapear(cabecalho: list[str | None]) -> dict[str, int]:
    nomes = [sem_acento(limpar(c)) for c in cabecalho]
    mapa: dict[str, int] = {}
    for campo, opcoes in COLUNAS.items():
        for op in opcoes:  # igualdade antes de prefixo, para "Precatório" não casar com "Situação do Precatório"
            i = next((i for i, n in enumerate(nomes) if n == op), None)
            if i is None:
                i = next((i for i, n in enumerate(nomes) if n.startswith(op) and i not in mapa.values()), None)
            if i is not None:
                mapa[campo] = i
                break
    return mapa


def _linhas(caminho: Path) -> Iterator[list[str | None]]:
    if caminho.suffix.lower() == ".pdf":
        with pdfplumber.open(caminho) as pdf:
            for pagina in pdf.pages:
                for tabela in pagina.extract_tables():
                    yield from tabela
                pagina.close()
        return
    dados = caminho.read_bytes()
    try:
        texto = dados.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = dados.decode("iso-8859-1")
    sep = max(";,\t", key=texto[:4000].count)
    yield from csv.reader(io.StringIO(texto), delimiter=sep)


def ler(caminho: Path, ente_padrao: str | None = None, regime: str = "especial") -> tuple[list[PrecatorioColetado], list[str], Counter]:
    itens, erros, ignorados, mapa = [], [], Counter(), None
    for linha in _linhas(caminho):
        candidato = mapear(linha)
        if OBRIGATORIAS <= candidato.keys():
            mapa = candidato
            continue
        if mapa is None:
            continue
        v = {k: limpar(linha[i]) if i < len(linha) else "" for k, i in mapa.items()}
        if v.get("origem") in FORA_DO_ESCOPO:
            ignorados[v["origem"]] += 1
            continue
        if not re.fullmatch(r"\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}", v["autos"]):
            if any(v.values()):
                erros.append(f"sem número CNJ: {v.get('oficio') or linha}")
            continue
        try:
            natureza, preferencia = natureza_de(v.get("natureza", ""))
            situacao = v.get("situacao", "")
            status = situacao_para_status(situacao) if situacao else None
            if v.get("suspenso", "").lower() == "sim" and status in ("requisitado", "verificar", None):
                status = "suspenso"
            ente = v.get("ente") or ente_padrao
            uf = re.search(r"/([A-Z]{2})$", ente or "")
            itens.append(PrecatorioColetado(
                fonte=FONTE, url=PAGINA, tribunal="TJPR", numero_cnj=v["autos"], numero_oficio=v["oficio"] or None,
                ente=ente, uf=uf[1] if uf else "PR", regime=regime, natureza=natureza,
                preferencia=preferencia or (v.get("prioridade") if v.get("prioridade", "Normal") != "Normal" else None),
                ano_orcamento=int(v["orcamento"]), posicao_fila=int(v["ordem"]) if v.get("ordem", "").isdigit() else None,
                apresentado_em=_data(v.get("data", "")), valor_face=dinheiro(v["valor"]), status=status,
                situacao_original=situacao or None, bruto=v,
            ))
        except ValueError as e:
            erros.append(f"{v['autos']}: {e}")
    if mapa is None:
        raise RuntimeError(f"{caminho.name}: não achei as colunas {sorted(OBRIGATORIAS)}. O layout do TJPR mudou?")
    return itens, erros, ignorados


def _data(t: str) -> datetime | None:
    for f in ("%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M", "%d/%m/%Y"):
        try:
            return datetime.strptime(t, f)
        except ValueError:
            pass
    return None
