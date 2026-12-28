"""Environment-based configuration. No secret has a usable default."""
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    product_name: str = "Cadran"
    environment: str = "development"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'var' / 'cadran.db').as_posix()}"
    # "database" suits hosts without a lasting disk.
    document_storage: Literal["disk", "database"] = "disk"
    upload_dir: Path = BACKEND_DIR / "var" / "uploads"
    allowed_origins: str = "http://localhost:3000"
    # The site's own address, added to the origins above. Hosts that assign it can pass it in.
    public_url: str = ""
    # Header holding the visitor's address, for rate limits. Set it only when the proxy in front
    # overwrites the header and the API cannot be reached directly; otherwise callers could forge it.
    client_ip_header: str = ""
    session_days: int = 14
    max_upload_mb: int = 15

    # Runs ingestion, alerts and research jobs inside the API process.
    # Set to false in production and run `python -m app.worker` separately.
    worker_in_process: bool = True

    # Adds fictional, clearly labelled securities so price features can be explored
    # without a market data licence. Real companies never receive simulated prices.
    demo_mode: bool = True

    # The SEC asks automated clients to identify themselves with a contact address.
    sec_user_agent: str = "cadran-research-client/0.1"

    anthropic_api_key: str | None = None
    anthropic_model: str = "claude-opus-5-6"
    twelve_data_api_key: str | None = None
    alpha_vantage_api_key: str | None = None
    fred_api_key: str | None = None

    @field_validator("database_url")
    @classmethod
    def _psycopg_driver(cls, url: str) -> str:
        """Hosts hand out postgres:// or postgresql:// addresses; SQLAlchemy needs the driver named."""
        for scheme in ("postgres://", "postgresql://"):
            if url.startswith(scheme):
                return "postgresql+psycopg://" + url.removeprefix(scheme)
        return url

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def origins(self) -> set[str]:
        return {o.strip().rstrip("/") for o in f"{self.allowed_origins},{self.public_url}".split(",") if o.strip()}


@lru_cache
def get_settings() -> Settings:
    return Settings()
