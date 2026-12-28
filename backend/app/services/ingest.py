"""Synchronises external sources into the database. Each source fails independently."""
import logging
import random
import re
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import SessionLocal
from ..models import Company, Filing, FinancialFact, NewsItem, Observation, PriceBar, SourceStatus, WatchlistItem, utcnow
from ..providers import directory, edgar, macro, news, prices
from ..providers.http import ProviderError
from . import fundamentals
from .topics import classify

log = logging.getLogger(__name__)
_write = threading.Lock()  # SQLite allows one writer; keeps parallel downloads from colliding


def record(key: str, ok: bool, message: str) -> None:
    with _write, SessionLocal() as db:
        s = db.get(SourceStatus, key) or SourceStatus(key=key)
        s.ok, s.message, s.attempted_at = ok, message[:400], utcnow()
        if ok:
            s.succeeded_at = s.attempted_at
        db.add(s)
        db.commit()


def is_stale(db: Session, key: str, max_age: timedelta) -> bool:
    s = db.get(SourceStatus, key)
    if not s:
        return True
    if not s.ok:  # back off after a failure instead of hammering the source
        return utcnow() - s.attempted_at > min(max_age, timedelta(hours=1))
    return utcnow() - s.succeeded_at > max_age


def guarded(key: str, job) -> bool:
    try:
        message = job()
    except ProviderError as exc:
        record(key, False, str(exc))
        return False
    except Exception:
        log.exception("synchronisation of %s failed", key)
        record(key, False, "Unexpected error while processing this source; see server logs.")
        return False
    record(key, True, message)
    return True


def replace_observations(rows: list[macro.Obs]) -> None:
    unique = {(r.indicator, r.area, r.period): r for r in rows}
    with _write, SessionLocal() as db:
        db.execute(delete(Observation).where(Observation.indicator.in_({r.indicator for r in rows})))
        now = utcnow()
        db.add_all(Observation(**vars(r), retrieved_at=now) for r in unique.values())
        db.commit()


def sync_world_bank() -> str:
    def one(ind):
        try:
            rows = macro.world_bank(ind)
            replace_observations(rows)
            return len(rows), None
        except ProviderError as exc:
            return 0, f"{ind.label}: {exc}"

    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(one, macro.WORLD_BANK))
    errors = [e for _, e in results if e]
    if len(errors) == len(macro.WORLD_BANK):
        raise ProviderError(errors[0])
    return f"{sum(n for n, _ in results):,} observations" + (f"; {len(errors)} indicators unavailable" if errors else "")


def sync_fx() -> str:
    rows = macro.ecb_rates()
    replace_observations(rows)
    return f"{len(rows):,} daily rates to {max(r.period for r in rows)}"


def sync_fred() -> str:
    rows = [r for ind in macro.FRED for r in macro.fred(ind)]
    replace_observations(rows)
    return f"{len(rows):,} observations"


def sync_feed(feed: news.Feed) -> str:
    items = news.fetch(feed)
    added = 0
    with _write, SessionLocal() as db:
        known = {n.url: n for n in db.scalars(
            select(NewsItem).where(NewsItem.url.in_([i["url"] for i in items])))}
        for i in items:
            held = known.get(i["url"])
            if held and (held.title, held.summary) != (i["title"], i["summary"]):  # corrected by its issuer
                held.title, held.summary, held.analysis = i["title"], i["summary"], None
                held.topics = classify(f"{i['title']} {i['summary']}")
            elif not held:
                known[i["url"]] = NewsItem(**i, topics=classify(f"{i['title']} {i['summary']}"))
                db.add(known[i["url"]])
                added += 1
        db.commit()
    return f"{added} new of {len(items)} items"


def _place(profile: dict) -> tuple[str, str]:
    a = profile["addresses"]["business"]
    region = a.get("stateOrCountryDescription") or a.get("stateOrCountry") or a.get("country") or ""
    # US states are described by their two-letter code, countries by their name.
    country = "United States" if len(region) == 2 else region
    city = re.sub(rf"\s*{re.escape(region)}$", "", a.get("city") or "", flags=re.I).title()
    return ", ".join(x for x in (city, region) if x), country


def _clean_name(name: str) -> str:
    name = re.sub(r"\s*/[A-Z]*/?$", "", name).strip()
    if not name.isupper():
        return name
    return " ".join(w if len(w) <= 2 and w not in {"CO", "DE", "OF"} else w.capitalize() for w in name.split())


def sync_company(cik: int, sector: str = "", expected_ticker: str | None = None) -> int:
    """Downloads one SEC registrant and returns its company id."""
    profile = edgar.fetch_profile(cik)
    tickers = profile.get("tickers") or []
    if not tickers:
        raise ProviderError("This SEC registrant has no listed ticker.")
    if expected_ticker and expected_ticker not in tickers:
        raise ProviderError(f"CIK {cik} belongs to {profile['name']}, not to {expected_ticker}.")
    ticker = expected_ticker or tickers[0]
    exchange = (profile.get("exchanges") or [""])[tickers.index(ticker)] or "US OTC"
    facts = edgar.parse_facts(edgar.fetch_facts(cik))
    filings = edgar.parse_filings(profile)
    hq, country = _place(profile)

    with _write, SessionLocal() as db:
        c = db.scalar(select(Company).where(Company.cik == cik)) or Company(cik=cik)
        c.ticker, c.exchange, c.headquarters, c.country = ticker, exchange, hq, country
        c.name = directory.NAMES.get(ticker) or _clean_name(profile["name"])
        c.sector = sector or c.sector or "Other"
        c.industry = profile.get("sicDescription") or ""
        c.coverage, c.source = "full", edgar.SOURCE
        c.source_url = f"https://www.sec.gov/edgar/browse/?CIK={cik}"
        c.refreshed_at = utcnow()
        db.add(c)
        db.flush()
        db.execute(delete(FinancialFact).where(FinancialFact.company_id == c.id))
        now = utcnow()
        db.add_all(FinancialFact(company_id=c.id, source=edgar.SOURCE, retrieved_at=now, **vars(f)) for f in facts)
        db.execute(delete(Filing).where(Filing.company_id == c.id))
        db.add_all(Filing(company_id=c.id, **f) for f in filings)
        db.flush()
        c.snapshot = fundamentals.compute_snapshot(db, c)
        db.commit()
        return c.id


def sync_companies(max_age: timedelta = timedelta(hours=20)) -> str:
    with SessionLocal() as db:
        fresh = set(db.scalars(select(Company.cik).where(Company.cik.is_not(None), Company.refreshed_at > utcnow() - max_age)))
        known = {c.cik: (c.sector, c.ticker) for c in db.scalars(select(Company).where(Company.cik.is_not(None)))}
    todo = known | {cik: (sector, t) for sector, rows in directory.SEC_COMPANIES.items() for t, cik in rows}
    todo = {cik: v for cik, v in todo.items() if cik not in fresh}
    errors = []

    def one(item):
        cik, (sector, ticker) = item
        try:
            sync_company(cik, sector, ticker)
        except ProviderError as exc:
            errors.append(f"{ticker}: {exc}")
        except Exception:
            log.exception("company %s failed", ticker)
            errors.append(f"{ticker}: unexpected format")

    with ThreadPoolExecutor(3) as pool:  # stays far below the SEC limit of 10 requests per second
        list(pool.map(one, todo.items()))
    if errors and len(errors) == len(todo):
        raise ProviderError(errors[0])
    return f"{len(todo) - len(errors)} companies refreshed" + (f"; {'; '.join(errors[:4])}" if errors else "")


def store_prices(db: Session, company_id: int, series: prices.Series) -> None:
    db.execute(delete(PriceBar).where(PriceBar.company_id == company_id))
    now = utcnow()
    db.add_all(PriceBar(company_id=company_id, currency=series.currency, source=series.source,
                        quality=series.quality, retrieved_at=now, **vars(b)) for b in series.bars)


def sync_price(company_id: int) -> bool:
    """Fetches end-of-day prices for one company if a provider is configured."""
    provider = prices.active_provider()
    with SessionLocal() as db:
        c = db.get(Company, company_id)
        if not provider or not c or c.coverage != "full":
            return False
        series = provider.daily(c.ticker)
    with _write, SessionLocal() as db:
        store_prices(db, company_id, series)
        db.commit()
    return True


def sync_prices() -> str:
    """Only refreshes companies users follow, to respect provider quotas."""
    with SessionLocal() as db:
        ids = list(db.scalars(select(WatchlistItem.company_id).distinct().limit(8)))
    done = sum(sync_price(i) for i in ids)
    return f"{done} followed companies refreshed"


def seed_directory() -> None:
    with _write, SessionLocal() as db:
        for ticker, name, country, sector, industry in directory.BRVM_COMPANIES:
            c = db.scalar(select(Company).where(Company.ticker == ticker, Company.exchange == "BRVM"))
            if not c:
                c = Company(ticker=ticker, exchange="BRVM", coverage="directory", source="Cadran directory",
                            source_url="https://www.brvm.org/")
                db.add(c)
            c.name, c.country, c.sector, c.industry = name, country, sector, industry
        db.commit()


def seed_demo() -> None:
    """Creates fictional securities with simulated statements and prices."""
    today = date.today()
    with _write, SessionLocal() as db:
        for ticker, name, sector, cur, start, drift, vol, revenue, growth, margin in directory.DEMO_COMPANIES:
            c = db.scalar(select(Company).where(Company.ticker == ticker))
            if not c:
                c = Company(ticker=ticker, name=name, exchange="Demo", country="Fictional", sector=sector,
                            industry="Fictional company", coverage="demo", source="Simulated demo data",
                            description="A fictional company. Every price and figure on this page is simulated so that "
                                        "charts, alerts and portfolios can be explored without a market data licence.")
                db.add(c)
                db.flush()
                rng = random.Random(ticker)
                shares = revenue * 1.5 / start
                for i in range(5):
                    end = date(today.year - 5 + i, 12, 31)
                    rev = revenue * (1 + growth) ** i * (1 + rng.uniform(-0.02, 0.02))
                    ni = rev * margin * rng.uniform(0.85, 1.15)
                    ocf, capex = ni * 1.6, rev * 0.07
                    rows = {"revenue": rev, "gross_profit": rev * 0.42, "operating_income": ni * 1.45, "net_income": ni,
                            "eps_diluted": ni / shares, "operating_cash_flow": ocf, "capex": capex,
                            "free_cash_flow": ocf - capex, "interest_expense": ni * 0.15, "assets": rev * 1.6,
                            "equity": rev * 0.7, "cash": rev * 0.12, "total_debt": rev * 0.45,
                            "current_assets": rev * 0.4, "current_liabilities": rev * 0.3, "diluted_shares": shares}
                    db.add_all(FinancialFact(company_id=c.id, metric=m, frequency="annual", period_end=end, value=v,
                                             unit={"eps_diluted": f"{cur}/shares", "diluted_shares": "shares"}.get(m, cur),
                                             quality="simulated", source="Simulated demo data") for m, v in rows.items())
                db.flush()
                c.snapshot = fundamentals.compute_snapshot(db, c)
            last = db.scalar(select(func.max(PriceBar.day)).where(PriceBar.company_id == c.id))
            if not last or last < today - timedelta(days=3):
                store_prices(db, c.id, prices.simulated(ticker, start, drift, vol, cur))
            c.refreshed_at = utcnow()
        db.commit()


def run_due() -> None:
    """Refreshes whatever is out of date. Safe to call often."""
    settings = get_settings()
    seed_directory()
    if settings.demo_mode:
        seed_demo()
    jobs = [(f"news:{f.key}", timedelta(hours=1), lambda f=f: sync_feed(f)) for f in news.FEEDS]
    jobs += [("fx", timedelta(hours=6), sync_fx), ("world_bank", timedelta(days=7), sync_world_bank)]
    if settings.fred_api_key:
        jobs.append(("fred", timedelta(hours=12), sync_fred))
    if prices.active_provider():
        jobs.append(("prices", timedelta(hours=20), sync_prices))
    jobs.append(("sec_edgar", timedelta(hours=20), sync_companies))
    for key, age, job in jobs:
        with SessionLocal() as db:
            due = is_stale(db, key, age)
        if due:
            guarded(key, job)
