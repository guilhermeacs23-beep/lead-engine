"""Numeração única do CNJ: NNNNNNN-DD.AAAA.J.TR.OOOO (Resolução CNJ 65/2008)."""
import re


def normalizar(numero: str) -> str:
    """Devolve os 20 dígitos ou levanta ValueError se o dígito verificador não fechar."""
    d = re.sub(r"\D", "", numero or "")
    if len(d) != 20:
        raise ValueError(f"número CNJ com {len(d)} dígitos: {numero!r}")
    sequencial, dv, resto = d[:7], d[7:9], d[9:]
    if 98 - int(sequencial + resto + "00") % 97 != int(dv):
        raise ValueError(f"dígito verificador inválido: {numero!r}")
    return d


def formatar(d: str) -> str:
    return f"{d[:7]}-{d[7:9]}.{d[9:13]}.{d[13]}.{d[14:16]}.{d[16:]}"
