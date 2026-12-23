from decimal import Decimal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Config(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str
    contato_robo: str = ""
    valor_minimo: Decimal = Decimal(1_000_000)
    datajud_api_key: str = ""
    datajud_uso_autorizado: bool = False

    @property
    def user_agent(self) -> str:
        return f"ValoraPrecatorios/0.1 (+{self.contato_robo})" if self.contato_robo else "ValoraPrecatorios/0.1"
