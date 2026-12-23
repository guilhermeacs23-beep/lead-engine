"""Lista pública de ordem cronológica do TRF4 (entidades fora do orçamento federal)."""
import asyncio
import re
from datetime import date, datetime

import httpx
from bs4 import BeautifulSoup

from .modelos import PrecatorioColetado, dinheiro, limpar, natureza_de

URL = "https://www.trf4.jus.br/trf4/controlador.php?acao=consulta_precatorios_ordem_cronologica_externa"
FONTE = "trf4_ordem_cronologica"
# O = Fazenda Pública Federal · E = extraorçamentárias, regime geral · EE = regime especial
TIPOS = {"O": "federal", "E": "geral", "EE": "especial"}


def ler(html: str, tipo: str) -> tuple[list[PrecatorioColetado], list[str]]:
    itens, erros = [], []
    tabela = next((t for t in BeautifulSoup(html, "html.parser").find_all("table") if "Entidade Devedora" in t.get_text()), None)
    if tabela is None:
        return itens, erros
    linhas = tabela.find_all("tr")
    # A página não fecha as tags <th>, então o cabeçalho é validado pelo texto e as colunas pela posição.
    cab = limpar(linhas[0].get_text(" "))
    if not re.search(r"Ordem Cronológica.*Entidade Devedora.*Proposta.*Autuação.*Prioridade.*Precatório.*Saldo.*Valor Expedido", cab):
        raise RuntimeError(f"TRF4 mudou o cabeçalho da lista: {cab[:200]}")
    m = re.search(r"Saldo\(R\$\) em\s+(\d{2})/(\d{4})", cab)
    data_base = date(int(m[2]), int(m[1]), 1) if m else None
    tem_uf = "UF" in cab.split()
    for tr in linhas[1:]:
        c = [limpar(td.get_text(" ")) for td in tr.find_all("td")]
        if len(c) < 9:
            continue
        try:
            natureza, preferencia = natureza_de(c[4])
            uf = re.search(r"/([A-Z]{2})$", c[1])
            saldo = dinheiro(c[6])
            itens.append(PrecatorioColetado(
                fonte=FONTE, url=URL, tribunal="TRF4", numero_cnj=c[5], ente=c[1],
                uf=(c[8] if tem_uf and re.fullmatch(r"[A-Z]{2}", c[8]) and c[8] != "UF" else uf[1] if uf else None),
                regime=TIPOS[tipo], natureza=natureza, preferencia=preferencia,
                ano_orcamento=int(c[2]), apresentado_em=datetime.strptime(c[3], "%d/%m/%Y %H:%M:%S"),
                posicao_fila=int(c[0]), valor_saldo=saldo, valor_face=dinheiro(c[7]), data_base=data_base,
                status="quitado" if saldo == 0 else "requisitado",
                bruto=dict(zip(["ordem", "ente", "proposta", "autuacao", "prioridade", "precatorio", "saldo", "valor"], c[:8])),
            ))
        except (ValueError, IndexError) as e:
            erros.append(f"{c[5] if len(c) > 5 else c}: {e}")
    return itens, erros


async def coletar(cliente: httpx.AsyncClient, pausa: float = 3.0):
    """Uma requisição por tipo de lista, com pausa entre elas."""
    itens, erros, vazias = [], [], []
    for i, tipo in enumerate(TIPOS):
        if i:
            await asyncio.sleep(pausa)
        r = await cliente.post(URL, data={"rdoTipo": tipo}, timeout=120)
        r.raise_for_status()
        novos, ruins = ler(r.content.decode("iso-8859-1"), tipo)
        itens += novos
        erros += ruins
        if not novos:
            vazias.append(TIPOS[tipo])
    return itens, erros, vazias
