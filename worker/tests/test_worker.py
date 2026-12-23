import asyncio
import json
from decimal import Decimal
from pathlib import Path

import httpx
import pytest
import respx

from precatorios_worker import datajud, tjpr, trf4
from precatorios_worker.cnj import formatar, normalizar
from precatorios_worker.config import Config
from precatorios_worker.modelos import dinheiro, esfera_de, natureza_de, situacao_para_status

FIX = Path(__file__).parent / "fixtures"


def cfg(**k):
    return Config(_env_file=None, database_url="x", **k)


def test_cnj():
    assert formatar(normalizar("5000182-09.2025.4.04.9333")) == "5000182-09.2025.4.04.9333"
    for ruim in ("5000182-10.2025.4.04.9333", "123", ""):
        with pytest.raises(ValueError):
            normalizar(ruim)


def test_dinheiro_nao_adivinha():
    assert dinheiro("R$ 76.617.735,83") == Decimal("76617735.83")
    assert dinheiro("") is None
    for ruim in ("R$ 497.086C,3R4EDOR", "R$ 1.764.912,05 C", "1234.56"):
        with pytest.raises(ValueError):
            dinheiro(ruim)


@pytest.mark.parametrize("texto,esperado", [("PAGO PARCIALMENTE", "pago_parcial"), ("PAGO INTEGRALMENTE", "quitado"),
                                            ("SUSPENSO", "suspenso"), ("REQUISITADO", "requisitado"), ("CREDOR - INDIVIDUAL", "verificar")])
def test_situacao(texto, esperado):
    assert situacao_para_status(texto) == esperado


def test_classificacao():
    assert natureza_de("Alimentar/Doença Grave") == ("alimentar", "Doença Grave")
    assert esfera_de("MUNICÍPIO DE CURITIBA/PR") == "municipio"
    assert esfera_de("DEPARTAMENTO DE ESTRADAS DE RODAGEM-DER/PR") == "estado"
    assert esfera_de("EMPRESA BRASILEIRA DE CORREIOS E TELÉGRAFOS - ECT") == "outro"


def test_trf4():
    itens, erros = trf4.ler((FIX / "trf4.html").read_text(), "EE")
    assert len(itens) == 2 and len(erros) == 1  # terceira linha tem dígito verificador errado
    a, b = itens
    assert (a.valor_saldo, a.valor_face, a.uf, a.preferencia, a.regime) == (Decimal("312525.22"), Decimal("416165.78"), "PR", "Idoso", "especial")
    assert b.status == "quitado"
    assert "1940" not in a.model_dump_json()  # data de nascimento nunca é guardada


def test_trf4_layout_mudou():
    with pytest.raises(RuntimeError):
        trf4.ler("<table><tr><th>Entidade Devedora</th><th>Outra</th></tr></table>", "E")


def test_tjpr_csv():
    itens, erros, fora = tjpr.ler(FIX / "tjpr.csv")
    assert fora == {"TRT9": 1}
    assert [i.numero_oficio for i in itens] == ["2017/900085", "1996/42105"]
    assert itens[0].posicao_fila == 3117 and itens[1].status == "suspenso" and itens[1].posicao_fila is None
    assert len(erros) == 1 and "ilegível" in erros[0]


def test_datajud_desligado_por_padrao():
    with pytest.raises(datajud.DataJudBloqueado, match="uso comercial"):
        datajud.DataJud(cfg(datajud_api_key="k"), None)


def _hit(n, dv, i):
    return {"_source": {"numeroProcesso": f"{n:07d}{dv:02d}20254047000", "classe": {"nome": "Cumprimento de Sentença"}, "@timestamp": "2026-12-01T00:00:00Z",
                        "movimentos": [{"codigo": 12457, "dataHora": "2026-11-20T10:00:00.000Z"}, {"codigo": 1, "dataHora": "x"}]}, "sort": [i]}


def _dv(n):
    return 98 - int(f"{n:07d}" + "20254047000" + "00") % 97


@respx.mock
def test_datajud_pagina_e_repete_em_429(monkeypatch):
    monkeypatch.setattr(datajud, "PAGINA", 2)
    rota = respx.post(f"{datajud.BASE}/api_publica_trf4/_search")
    rota.side_effect = [httpx.Response(429),
                        httpx.Response(200, json={"hits": {"hits": [_hit(1, _dv(1), 10), _hit(2, _dv(2), 20)]}}),
                        httpx.Response(200, json={"hits": {"hits": [_hit(3, (_dv(3) + 1) % 97, 30)]}})]

    async def roda():
        async with httpx.AsyncClient() as c:
            d = datajud.DataJud(cfg(datajud_api_key="k", datajud_uso_autorizado=True), c, intervalo=0)
            return [p async for p in d.buscar("TRF4", "expedicao")]

    paginas = asyncio.run(roda())
    assert [len(p[0]) for p in paginas] == [2, 0] and len(paginas[1][1]) == 1 and paginas[-1][2] == [30]
    assert paginas[0][0][0].expedicao_em.year == 2026
    corpos = [json.loads(c.request.content) for c in rota.calls]
    assert corpos[0]["query"]["bool"]["filter"] == [{"term": {"movimentos.codigo": 12457}}]
    assert "search_after" not in corpos[1] and corpos[2]["search_after"] == [20]
    assert rota.calls[0].request.headers["authorization"] == "APIKey k"


@respx.mock
def test_datajud_chave_trocada():
    respx.post(f"{datajud.BASE}/api_publica_tjpr/_search").mock(return_value=httpx.Response(401))

    async def roda():
        async with httpx.AsyncClient() as c:
            async for _ in datajud.DataJud(cfg(datajud_api_key="velha", datajud_uso_autorizado=True), c, intervalo=0).buscar("TJPR"):
                pass

    with pytest.raises(datajud.DataJudBloqueado, match="Chave recusada"):
        asyncio.run(roda())
