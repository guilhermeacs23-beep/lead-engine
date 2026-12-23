import re
import unicodedata
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from .cnj import normalizar

Status = Literal["requisitado", "pago_parcial", "quitado", "suspenso", "cancelado", "verificar"]
Natureza = Literal["alimentar", "comum", "nao_informada"]


class PrecatorioColetado(BaseModel):
    """Formato único que todo coletor entrega. Sem dado pessoal: as listas não identificam o credor
    e campos como data de nascimento são descartados na leitura."""

    fonte: str
    url: str
    tribunal: Literal["TRF3", "TRF4", "TJSP", "TJRS", "TJSC", "TJPR"]
    numero_cnj: str
    numero_oficio: str | None = None
    ente: str | None = None
    uf: str | None = None
    regime: Literal["federal", "geral", "especial", "nao_informado"] = "nao_informado"
    natureza: Natureza = "nao_informada"
    preferencia: str | None = None
    ano_orcamento: int | None = None
    apresentado_em: datetime | None = None
    posicao_fila: int | None = None
    valor_face: Decimal | None = None
    valor_saldo: Decimal | None = None
    data_base: date | None = None
    status: Status | None = None
    situacao_original: str | None = None
    bruto: dict[str, Any] = Field(default_factory=dict)

    @field_validator("numero_cnj")
    @classmethod
    def _cnj(cls, v: str) -> str:
        return normalizar(v)


class ProcessoRadar(BaseModel):
    tribunal: Literal["TRF3", "TRF4", "TJSP", "TJRS", "TJSC", "TJPR"]
    numero_cnj: str
    classe: str | None = None
    orgao_julgador: str | None = None
    expedicao_em: datetime | None = None
    atualizado_na_fonte: datetime | None = None

    @field_validator("numero_cnj")
    @classmethod
    def _cnj(cls, v: str) -> str:
        return normalizar(v)


def sem_acento(t: str) -> str:
    return unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode().upper()


def limpar(t: str | None) -> str:
    return re.sub(r"\s+", " ", t or "").strip()


def dinheiro(t: str | None) -> Decimal | None:
    """Só aceita o formato brasileiro completo. O PDF do TJPR traz linhas com textos sobrepostos
    ("R$ 497.086C,3R4EDOR"); extrair os dígitos dali daria um valor errado sem aviso."""
    t = limpar(t)
    if not t:
        return None
    if not re.fullmatch(r"(R\$ ?)?\d{1,3}(\.\d{3})*,\d{2}", t):
        raise ValueError(f"valor ilegível: {t!r}")
    return Decimal(re.sub(r"[^\d,]", "", t).replace(",", "."))


def natureza_de(t: str) -> tuple[Natureza, str | None]:
    """'Alimentar/Idoso' -> ('alimentar', 'Idoso')"""
    base, _, pref = limpar(t).partition("/")
    b = base.lower()
    if b.startswith("alimentar"):
        return "alimentar", pref or None
    if b.startswith("comum"):
        return "comum", pref or None
    return "nao_informada", limpar(t) or None


def esfera_de(ente: str) -> str:
    """Palpite pelo nome; entra com revisado=false para alguém confirmar no painel."""
    n = sem_acento(ente)
    if re.search(r"\bMUNICIP|PREFEITURA|\bSAMAE\b|\bIPPUC\b", n):
        return "municipio"
    if re.search(r"^ESTADO D|\bESTADUAL\b|DEPARTAMENTO DE ESTRADAS|\bDER\b|\bDETRAN\b|PARANAPREVIDENCIA|DO ESTADO D", n):
        return "estado"
    if re.search(r"^UNIAO\b|\bINSS\b|\bINCRA\b|\bIBAMA\b|UNIVERSIDADE FEDERAL", n):
        return "uniao"
    return "outro"


def situacao_para_status(t: str) -> Status:
    n = sem_acento(limpar(t))
    if "PARCIAL" in n:
        return "pago_parcial"
    if "INTEGRAL" in n or "QUITAD" in n:
        return "quitado"
    if "SUSPENS" in n:
        return "suspenso"
    if "CANCEL" in n:
        return "cancelado"
    return "requisitado" if "REQUISITADO" in n else "verificar"
