import os
import shutil
import tempfile
from datetime import date, timedelta
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="cadran-tests-"))
# Point TEST_DATABASE_URL at an empty, disposable PostgreSQL database to run the suite there.
_pg = os.environ.get("TEST_DATABASE_URL")
os.environ.update(DATABASE_URL=_pg or f"sqlite:///{(_tmp / 'test.db').as_posix()}", UPLOAD_DIR=str(_tmp / "uploads"), WORKER_IN_PROCESS="false",
                  ANTHROPIC_API_KEY="", TWELVE_DATA_API_KEY="", ALPHA_VANTAGE_API_KEY="", FRED_API_KEY="", ENVIRONMENT="test")

import pytest  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402

from app.db import SessionLocal, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Company, FinancialFact, NewsItem, Observation, utcnow  # noqa: E402
from app.security import limiter  # noqa: E402
from app.services import ingest  # noqa: E402
from app.services.fundamentals import compute_snapshot  # noqa: E402

SEED = "cadran_seed"
PASSWORD = "correct horse battery"


def add_company(db, ticker, name, sector, revenue, net_income, growth=0.1):
    c = Company(ticker=ticker, name=name, exchange="Nasdaq", country="United States", sector=sector, coverage="full", source="SEC EDGAR",
                source_url="https://www.sec.gov/x")
    db.add(c)
    db.flush()
    for i in range(5):
        end, k = date(2021 + i, 12, 31), (1 + growth) ** (i - 4)
        for m, v in {"revenue": revenue * k, "net_income": net_income * k, "operating_income": net_income * 1.2 * k, "equity": revenue,
                     "assets": revenue * 2, "total_debt": revenue * 0.3, "diluted_shares": 1e9, "cash": revenue * 0.1}.items():
            db.add(FinancialFact(company_id=c.id, metric=m, frequency="annual", period_end=end, value=v, unit="USD", source="SEC EDGAR"))
    db.flush()
    c.snapshot = compute_snapshot(db, c)
    return c


def _copy_database(source: str, target: str) -> None:
    engine.dispose()
    admin = create_engine(engine.url.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.exec_driver_sql(f'DROP DATABASE IF EXISTS "{target}" WITH (FORCE)')
        conn.exec_driver_sql(f'CREATE DATABASE "{target}" TEMPLATE "{source}"')
    admin.dispose()


@pytest.fixture(scope="session")
def seeded():
    """Builds the reference data once; each test starts from a copy of this file."""
    command.upgrade(Config(Path(__file__).parents[1] / "alembic.ini"), "head")
    ingest.seed_directory()
    ingest.seed_demo()
    with SessionLocal() as db:
        add_company(db, "NVDA", "NVIDIA CORP", "Semiconductors", 200e9, 100e9, 0.5)
        add_company(db, "MSFT", "MICROSOFT CORP", "Technology", 300e9, 100e9, 0.15)
        add_company(db, "TSLA", "Tesla, Inc.", "Automotive & EV", 100e9, -2e9, -0.05)
        for y in range(2015, 2026):
            for a, v in (("BEN", 1.1), ("CIV", 3.4), ("NGA", 24.0)):
                for ind, val, unit in (("inflation", v, "%"), ("gdp_growth", v + 3, "%"), ("gdp", v * 1e10, "USD")):
                    db.add(Observation(indicator=ind, area=a, period=date(y, 12, 31), value=val, unit=unit, frequency="annual",
                                       source="World Bank", source_url="https://data.worldbank.org"))
        for i in range(60):
            day = date.today() - timedelta(days=i)
            db.add(Observation(indicator="EURUSD", area="FX", period=day, value=1.10 - i * 0.001, unit="USD per EUR", frequency="daily", source="ECB", source_url="https://ecb"))
            db.add(Observation(indicator="USDXOF", area="FX", period=day, value=655.957 / (1.10 - i * 0.001), unit="XOF per USD", frequency="daily", source="ECB", source_url="https://ecb"))
        db.add(NewsItem(url="https://bceao.int/1", title="Décision de politique monétaire", source="BCEAO", region="UEMOA", topics=["rates"], published_at=utcnow()))
        db.commit()
    if _pg:
        _copy_database(engine.url.database, SEED)
        return None
    with engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA wal_checkpoint(TRUNCATE)")
    engine.dispose()
    return shutil.copy(_tmp / "test.db", _tmp / "seed.db")


@pytest.fixture(autouse=True)
def database(seeded):
    limiter.reset()
    if _pg:
        _copy_database(SEED, engine.url.database)
        yield
        return
    engine.dispose()
    for suffix in ("-wal", "-shm"):
        (_tmp / f"test.db{suffix}").unlink(missing_ok=True)
    shutil.copy(seeded, _tmp / "test.db")
    yield
    engine.dispose()


@pytest.fixture
def make_user():
    def make(email="ada@example.com", name="Ada"):
        client = TestClient(app)
        r = client.post("/api/auth/register", json={"email": email, "name": name, "password": PASSWORD})
        assert r.status_code == 201, r.text
        return client
    return make


@pytest.fixture
def ada(make_user):
    return make_user()


@pytest.fixture
def org(ada):
    return ada.post("/api/workspaces", json={"name": "Ada SARL"}).json()["id"]


@pytest.fixture
def org_data(ada, org):
    assert ada.post(f"/api/workspaces/{org}/sample").status_code == 201
    return org


def company_id(ticker: str) -> int:
    from sqlalchemy import select
    with SessionLocal() as db:
        return db.scalar(select(Company.id).where(Company.ticker == ticker))
