"""precatorios trf4 | precatorios tjpr ARQUIVO... | precatorios datajud --tribunal TRF4 --alvo expedicao"""
import argparse
import asyncio
import logging
import sys
from collections import Counter
from pathlib import Path

import httpx

from . import tjpr, trf4
from .banco import Banco
from .config import Config
from .datajud import INDICES, DataJud

log = logging.getLogger("precatorios")


def salvar_lista(db: Banco, coleta, fonte: str, itens, erros, aviso: str | None, minimo) -> int:
    if not itens:
        raise RuntimeError("Nenhum precatório lido: a página pode ter mudado.")
    escolhidos = db.filtrar(itens, minimo)
    novos, atualizados = db.gravar(coleta, escolhidos)
    ausentes = db.marcar_ausentes(fonte, {i.ente for i in itens if i.ente})
    # Mais de 2% de linhas ruins é sinal de layout novo: a coleta fica marcada como parcial.
    status = "parcial" if len(erros) > 0.02 * (len(itens) + len(erros)) else "ok"
    db.finalizar(coleta, status, erro="\n".join(([aviso] if aviso else []) + erros[:20]) or None,
                 lidos=len(itens) + len(erros), novos=novos, atualizados=atualizados, rejeitados=len(erros))
    log.info("%s: %d lidos, %d no corte, %d novos, %d atualizados, %d rejeitados, %d fora da lista",
             fonte, len(itens) + len(erros), len(escolhidos), novos, atualizados, len(erros), ausentes)
    return 0 if status == "ok" else 2


async def rodar(args, cfg: Config, db: Banco) -> int:
    fonte = {"trf4": trf4.FONTE, "tjpr": tjpr.FONTE}.get(args.comando) or f"datajud_{args.tribunal}_{args.alvo}".lower()
    coleta = db.iniciar(fonte)
    try:
        async with httpx.AsyncClient(headers={"User-Agent": cfg.user_agent}, follow_redirects=True) as http:
            if args.comando == "trf4":
                itens, erros, vazias = await trf4.coletar(http)
                aviso = f"Listas vazias na fonte: {', '.join(vazias)}" if vazias else None
                if aviso:
                    log.warning(aviso)
                return salvar_lista(db, coleta, fonte, itens, erros, aviso, cfg.valor_minimo)
            if args.comando == "tjpr":
                itens, erros, fora = [], [], Counter()
                for arq in args.arquivos:
                    a, b, c = tjpr.ler(arq, args.ente, args.regime)
                    itens += a
                    erros += b
                    fora += c
                aviso = "Fora do escopo: " + ", ".join(f"{n} do {t}" for t, n in fora.items()) if fora else None
                if aviso:
                    log.info(aviso)
                return salvar_lista(db, coleta, fonte, itens, erros, aviso, cfg.valor_minimo)
            cursor = db.ultimo_cursor(fonte)
            lidos = ruins = 0
            async for bons, maus, cursor in DataJud(cfg, http).buscar(args.tribunal, args.alvo, args.desde, cursor):
                db.gravar_radar(bons)
                lidos += len(bons) + len(maus)
                ruins += len(maus)
            db.finalizar(coleta, "ok", cursor=cursor, lidos=lidos, rejeitados=ruins)
            log.info("%s: %d lidos, %d rejeitados", fonte, lidos, ruins)
            return 0
    except Exception as e:
        db.finalizar(coleta, "erro", erro=f"{type(e).__name__}: {e}"[:2000])
        log.error("%s falhou: %s", fonte, e)
        return 1


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    p = argparse.ArgumentParser(prog="precatorios")
    s = p.add_subparsers(dest="comando", required=True)
    s.add_parser("trf4", help="lista pública do TRF4")
    t = s.add_parser("tjpr", help="arquivo PDF ou CSV exportado do portal do TJPR")
    t.add_argument("arquivos", nargs="+", type=Path)
    t.add_argument("--ente", help="ente devedor, quando o arquivo não traz a coluna")
    t.add_argument("--regime", choices=["especial", "geral"], default="especial")
    d = s.add_parser("datajud", help="exige autorização do CNJ")
    d.add_argument("--tribunal", choices=list(INDICES), required=True)
    d.add_argument("--alvo", choices=["precatorio", "expedicao"], default="expedicao")
    d.add_argument("--desde", help="AAAA-MM-DD")
    args = p.parse_args()
    cfg = Config()
    sys.exit(asyncio.run(rodar(args, cfg, Banco(cfg.database_url))))


if __name__ == "__main__":
    main()
