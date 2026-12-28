"""Environment-based configuration. No secret has a usable default."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    product_name: str = "Cadran"
    environment: str = "development"
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'var' / 'cadran.db').as_posix()}"
    upload_dir: Path = BACKEND_DIR / "var" / "uploads"
    allowed_origins: str = "http://localhost:3000"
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

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def origins(self) -> set[str]:
        return {o.strip().rstrip("/") for o in self.allowed_origins.split(",") if o.strip()}


@lru_cache
def get_settings() -> Settings:
    return Settings()
