"""API Pública do DataJud (CNJ).

O que ela NÃO entrega: valor, nome de credor pessoa física, CPF, posição na fila. Serve para
descobrir processos com expedição de precatório e acompanhar a movimentação.

Os termos de uso vedam exploração comercial e limitam a 120 requisições por minuto; por isso o
cliente só roda com DATAJUD_USO_AUTORIZADO=true.
"""
import asyncio
import time
from datetime import datetime, timezone
from typing import Any, AsyncIterator

import httpx

from .config import Config
from .modelos import ProcessoRadar

BASE = "https://api-publica.datajud.cnj.jus.br"
INDICES = {t: f"api_publica_{t.lower()}" for t in ("TRF3", "TRF4", "TJSP", "TJRS", "TJSC", "TJPR")}
CLASSE_PRECATORIO = 1265       # TPU: 1265 Precatório · 1266 RPV
MOVIMENTO_EXPEDICAO = 12457    # TPU: Expedição de precatório/rpv
PAGINA = 500
INTERVALO = 60 / 100           # 100 por minuto, abaixo do teto de 120


class DataJudBloqueado(RuntimeError):
    pass


def consulta(alvo: str, desde: str | None, depois: list | None) -> dict[str, Any]:
    filtro: list[dict] = [{"term": {"classe.codigo": CLASSE_PRECATORIO}} if alvo == "precatorio"
                          else {"term": {"movimentos.codigo": MOVIMENTO_EXPEDICAO}}]
    if desde:
        filtro.append({"range": {"@timestamp": {"gte": desde}}})
    corpo: dict[str, Any] = {
        "size": PAGINA, "track_total_hits": False,
        "query": {"bool": {"filter": filtro}}, "sort": [{"@timestamp": {"order": "asc"}}],
        "_source": ["numeroProcesso", "classe", "orgaoJulgador", "movimentos.codigo", "movimentos.dataHora", "@timestamp"],
    }
    if depois:
        corpo["search_after"] = depois
    return corpo


class DataJud:
    def __init__(self, cfg: Config, cliente: httpx.AsyncClient, intervalo: float = INTERVALO):
        if not cfg.datajud_uso_autorizado:
            raise DataJudBloqueado("DataJud desligado: os termos vedam uso comercial. Obtenha autorização escrita do CNJ "
                                   "e defina DATAJUD_USO_AUTORIZADO=true.")
        if not cfg.datajud_api_key:
            raise DataJudBloqueado("Defina DATAJUD_API_KEY com a chave vigente publicada na wiki do DataJud.")
        self._http, self._chave, self._intervalo, self._ultima = cliente, cfg.datajud_api_key, intervalo, 0.0

    async def _post(self, indice: str, corpo: dict) -> dict:
        for tentativa in range(5):
            espera = self._ultima + self._intervalo - time.monotonic()
            if espera > 0:
                await asyncio.sleep(espera)
            self._ultima = time.monotonic()
            try:
                r = await self._http.post(f"{BASE}/{indice}/_search", json=corpo, timeout=90,
                                          headers={"Authorization": f"APIKey {self._chave}"})
            except httpx.TransportError:
                if tentativa == 4:
                    raise
            else:
                if r.status_code in (401, 403):
                    raise DataJudBloqueado("Chave recusada. O CNJ troca a chave pública: atualize DATAJUD_API_KEY.")
                if r.status_code != 429 and r.status_code < 500:
                    r.raise_for_status()
                    dados = r.json()
                    if dados.get("timed_out"):
                        raise RuntimeError("DataJud devolveu resultado parcial (timed_out)")
                    return dados
                if tentativa == 4:
                    r.raise_for_status()
            await asyncio.sleep(self._intervalo * 2 ** (tentativa + 1))
        raise AssertionError("inalcançável")

    async def buscar(self, tribunal: str, alvo: str = "precatorio", desde: str | None = None,
                     depois: list | None = None) -> AsyncIterator[tuple[list[ProcessoRadar], list[str], list]]:
        """Entrega (processos, rejeitados, cursor) por página. Gravar o cursor permite retomar."""
        while True:
            hits = (await self._post(INDICES[tribunal], consulta(alvo, desde, depois)))["hits"]["hits"]
            if not hits:
                return
            bons, ruins = [], []
            for h in hits:
                try:
                    bons.append(_converter(tribunal, h["_source"]))
                except (ValueError, KeyError) as e:
                    ruins.append(str(e))
            depois = hits[-1]["sort"]
            yield bons, ruins, depois
            if len(hits) < PAGINA:
                return


def _converter(tribunal: str, s: dict) -> ProcessoRadar:
    expedicoes = [d for m in s.get("movimentos") or [] if m.get("codigo") == MOVIMENTO_EXPEDICAO and (d := _iso(m.get("dataHora")))]
    return ProcessoRadar(
        tribunal=tribunal, numero_cnj=s["numeroProcesso"], classe=(s.get("classe") or {}).get("nome"),
        orgao_julgador=(s.get("orgaoJulgador") or {}).get("nome"),
        expedicao_em=max(expedicoes, default=None), atualizado_na_fonte=_iso(s.get("@timestamp")),
    )


def _iso(t: str | None) -> datetime | None:
    if not t:
        return None
    try:
        d = datetime.fromisoformat(t.replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
