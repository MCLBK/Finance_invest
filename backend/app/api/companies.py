from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from ..ai.copilot import search_companies
from ..deps import DB, CurrentUser
from ..i18n import tr
from ..models import Company, Filing, PriceBar, WatchlistItem, utcnow
from ..providers import prices
from ..providers.http import ProviderError
from ..providers.macro import FRED_BY_KEY, FX_LABELS, WB_BY_KEY
from ..security import limiter
from ..services import fundamentals, fx, ingest

router = APIRouter(tags=["companies"])


def last_prices(db, ids: list[int]) -> dict[int, dict]:
    """Latest close and change against the previous session, with provenance."""
    ranked = select(PriceBar, func.row_number().over(partition_by=PriceBar.company_id, order_by=PriceBar.day.desc()).label("n")) \
        .where(PriceBar.company_id.in_(ids)).subquery()
    out: dict[int, dict] = {}
    for r in db.execute(select(ranked).where(ranked.c.n <= 2).order_by(ranked.c.n)):
        if r.n == 1:
            out[r.company_id] = {"price": r.close, "currency": r.currency, "day": r.day, "source": r.source, "quality": r.quality,
                                 "retrieved_at": r.retrieved_at, "volume": r.volume, "change_pct": None}
        else:
            out[r.company_id]["change_pct"] = round((out[r.company_id]["price"] / r.close - 1) * 100, 2)
    return out


def summary(c: Company, price: dict | None = None) -> dict:
    s = c.snapshot or {}
    return {"id": c.id, "ticker": c.ticker, "name": c.name, "exchange": c.exchange, "country": c.country, "sector": c.sector,
            "industry": tr(c.industry), "coverage": c.coverage, "basis": tr(s["basis"]) if s else None, "period_end": s.get("period_end"),
            "currency": s.get("currency"), "values": s.get("values", {}), "ratios": s.get("ratios", {}),
            "stale": fundamentals.is_stale(c), "risk_count": len(fundamentals.risk_indicators(c)) if s else None, "quote": price}


def get_company(db, company_id: int) -> Company:
    c = db.get(Company, company_id)
    if not c:
        raise HTTPException(404, tr("Company not found."))
    return c


SORTS = {"revenue", "net_income", "free_cash_flow", *fundamentals.RATIOS}


@router.get("/companies")
def list_companies(db: DB, _: CurrentUser, q: str = Query("", max_length=80), sector: str = "", exchange: str = "", coverage: str = "",
                   min_growth: float | None = None, min_net_margin: float | None = None, max_debt_to_equity: float | None = None,
                   profitable: bool = False, positive_fcf: bool = False, sort: str = "revenue", descending: bool = True,
                   page: Annotated[int, Query(ge=1)] = 1, size: Annotated[int, Query(ge=1, le=100)] = 25):
    rows = search_companies(db, q, 500) if q.strip() else list(db.scalars(select(Company)))
    ratio = lambda c, k: (c.snapshot or {}).get("ratios", {}).get(k)  # noqa: E731
    value = lambda c, k: (c.snapshot or {}).get("values", {}).get(k)  # noqa: E731
    # A company missing a figure never passes a filter on that figure.
    tests = [(sector, lambda c: c.sector == sector), (exchange, lambda c: c.exchange == exchange), (coverage, lambda c: c.coverage == coverage),
             (min_growth is not None, lambda c: (x := ratio(c, "revenue_growth")) is not None and x >= min_growth),
             (min_net_margin is not None, lambda c: (x := ratio(c, "net_margin")) is not None and x >= min_net_margin),
             (max_debt_to_equity is not None, lambda c: (x := ratio(c, "debt_to_equity")) is not None and x <= max_debt_to_equity),
             (profitable, lambda c: (value(c, "net_income") or 0) > 0), (positive_fcf, lambda c: (value(c, "free_cash_flow") or 0) > 0)]
    for on, test in tests:
        if on:
            rows = [c for c in rows if test(c)]
    if not (q.strip() and sort == "relevance"):
        if sort in ("name", "ticker"):
            rows.sort(key=lambda c: getattr(c, sort).lower(), reverse=descending)
        else:
            key = sort if sort in SORTS else "revenue"
            get = ratio
            if key not in fundamentals.RATIOS:  # amounts are only comparable in one currency
                rates, _day = fx.eur_rates(db)
                get = lambda c, k: fx.convert(value(c, k), c.snapshot["currency"], "USD", rates) if value(c, k) is not None else None  # noqa: E731
            known = sorted((c for c in rows if get(c, key) is not None), key=lambda c: get(c, key), reverse=descending)
            rows = known + sorted((c for c in rows if get(c, key) is None), key=lambda c: c.name)
    page_rows = rows[(page - 1) * size:page * size]
    quotes = last_prices(db, [c.id for c in page_rows])
    return {"total": len(rows), "page": page, "size": size, "items": [summary(c, quotes.get(c.id)) for c in page_rows]}


@router.get("/companies/facets")
def facets(db: DB, _: CurrentUser):
    def values(col):
        return [{"value": v, "count": n} for v, n in db.execute(select(col, func.count()).where(col != "").group_by(col).order_by(col))]

    return {"sectors": values(Company.sector), "exchanges": values(Company.exchange),
            "metrics": {k: {"label": a, "help": b} for k, (a, b) in fundamentals.METRICS.items()},
            "ratios": {k: {"label": a, "unit": u, "help": b} for k, (a, u, b) in fundamentals.RATIOS.items()}}


@router.get("/companies/{company_id}")
def detail(company_id: int, db: DB, user: CurrentUser):
    c = get_company(db, company_id)
    quote = last_prices(db, [c.id]).get(c.id)
    foreign = bool(db.scalar(select(Filing.id).where(Filing.company_id == c.id, Filing.form.in_(["20-F", "6-K", "40-F"])).limit(1)))
    peers = [p for p in db.scalars(select(Company).where(Company.sector == c.sector, Company.id != c.id)) if p.snapshot and p.coverage == c.coverage]
    peers.sort(key=lambda p: -p.snapshot["values"].get("revenue", 0))
    return {**summary(c, quote), "headquarters": c.headquarters, "description": c.description, "source": c.source, "source_url": c.source_url,
            "refreshed_at": c.refreshed_at, "foreign_issuer": foreign, "risks": fundamentals.risk_indicators(c),
            "watched": bool(db.scalar(select(WatchlistItem.id).where(WatchlistItem.user_id == user.id, WatchlistItem.company_id == c.id))),
            "peers": [summary(p) for p in peers[:6]], "price_provider": getattr(prices.active_provider(), "name", None),
            "valuation": fundamentals.valuation(c, quote["price"], quote["currency"], foreign) if quote else None}


@router.get("/companies/{company_id}/financials")
def financials(company_id: int, db: DB, _: CurrentUser, frequency: Literal["annual", "quarter"] = "annual"):
    c = get_company(db, company_id)
    series = fundamentals.load(db, c.id, frequency)
    periods = sorted(series["revenue"] or series["net_income"])[-(8 if frequency == "annual" else 12):]
    return {"periods": periods, "rows": [{"metric": m, "label": label, "help": tip, "cells": [
        {"value": f.value, "unit": f.unit, "quality": f.quality, "tag": f.tag, "source_url": f.source_url, "filed_at": f.filed_at}
        if (f := series[m].get(p)) else None for p in periods]}
        for m, (label, tip) in fundamentals.METRICS.items() if any(p in series[m] for p in periods)]}


@router.get("/companies/{company_id}/filings")
def filings(company_id: int, db: DB, _: CurrentUser):
    get_company(db, company_id)
    return [{"form": f.form, "title": f.title, "url": f.url, "filed_at": f.filed_at, "report_date": f.report_date}
            for f in db.scalars(select(Filing).where(Filing.company_id == company_id).order_by(Filing.filed_at.desc()))]


RANGES = {"1M": 31, "3M": 92, "6M": 183, "1Y": 366, "3Y": 1096, "5Y": 1827}


@router.get("/companies/{company_id}/prices")
def price_history(company_id: int, db: DB, _: CurrentUser, range: Literal["1M", "3M", "6M", "1Y", "3Y", "5Y"] = "1Y"):
    c = get_company(db, company_id)
    newest = db.scalar(select(func.max(PriceBar.retrieved_at)).where(PriceBar.company_id == c.id))
    message = None
    if c.coverage == "full" and prices.active_provider() and (not newest or utcnow() - newest > timedelta(hours=20)):
        try:
            limiter.check("price-provider", 8, 60)
            ingest.sync_price(c.id)
        except (ProviderError, HTTPException) as exc:
            message = exc.detail if isinstance(exc, HTTPException) else str(exc)
        db.expire_all()
    since = date.today() - timedelta(days=RANGES[range])
    bars = list(db.scalars(select(PriceBar).where(PriceBar.company_id == c.id, PriceBar.day >= since).order_by(PriceBar.day)))
    if not bars:
        reason = message or (tr("No price feed is connected. Add a Twelve Data or Alpha Vantage key to show end-of-day prices.")
                             if c.coverage == "full" else tr("Prices for this exchange need a licensed feed, which is not connected."))
        return {"available": False, "reason": reason, "bars": []}
    closes = [b.close for b in bars]
    peak, drawdown = closes[0], 0.0
    for x in closes:
        peak = max(peak, x)
        drawdown = min(drawdown, x / peak - 1)
    returns = [b / a - 1 for a, b in zip(closes, closes[1:])]
    vol = (sum((r - sum(returns) / len(returns)) ** 2 for r in returns) / (len(returns) - 1)) ** 0.5 * 252**0.5 if len(returns) > 20 else None
    last = bars[-1]
    return {"available": True, "currency": last.currency, "source": last.source, "quality": last.quality, "as_of": last.day,
            "retrieved_at": last.retrieved_at, "message": message,
            "stats": {"return_pct": round((closes[-1] / closes[0] - 1) * 100, 2), "high": max(closes), "low": min(closes),
                      "max_drawdown_pct": round(drawdown * 100, 2), "volatility_pct": round(vol * 100, 1) if vol else None,
                      "average_volume": round(sum(b.volume or 0 for b in bars) / len(bars))},
            "bars": [{"day": b.day, "open": b.open, "high": b.high, "low": b.low, "close": b.close, "volume": b.volume} for b in bars]}


class PriceInput(BaseModel):
    price: float = Field(gt=0, lt=1e9)


@router.post("/companies/{company_id}/valuation")
def value_at(company_id: int, body: PriceInput, db: DB, _: CurrentUser):
    c = get_company(db, company_id)
    foreign = bool(db.scalar(select(Filing.id).where(Filing.company_id == c.id, Filing.form.in_(["20-F", "6-K", "40-F"])).limit(1)))
    return fundamentals.valuation(c, body.price, (c.snapshot or {}).get("currency", ""), foreign)


class AddCompany(BaseModel):
    cik: int = Field(gt=0, lt=10_000_000_000)


@router.post("/companies", status_code=201)
def add_company(body: AddCompany, user: CurrentUser):
    limiter.check(f"add-company:{user.id}", 10, 3600)
    try:
        return {"id": ingest.sync_company(body.cik)}
    except ProviderError as exc:
        text = str(exc)
        raise HTTPException(404 if "404" in text else 502, tr("No SEC registrant with financial statements matches this CIK.") if "404" in text else text) from exc


@router.get("/compare")
def compare(db: DB, _: CurrentUser, ids: Annotated[list[int], Query(min_length=1, max_length=5)]):
    rows = [get_company(db, i) for i in dict.fromkeys(ids)]
    history = {}
    for c in rows:
        s = fundamentals.load(db, c.id, "annual")
        history[c.id] = [{"year": d.year, "revenue": f.value, "unit": f.unit,
                          "operating_margin": round(s["operating_income"][d].value / f.value * 100, 2) if d in s["operating_income"] and f.value > 0 else None}
                         for d, f in list(s["revenue"].items())[-8:]]
    quotes = last_prices(db, [c.id for c in rows])
    return {"companies": [{**summary(c, quotes.get(c.id)), "risks": fundamentals.risk_indicators(c), "history": history[c.id]} for c in rows]}


@router.get("/watchlist")
def watchlist(db: DB, user: CurrentUser):
    rows = list(db.scalars(select(Company).join(WatchlistItem, WatchlistItem.company_id == Company.id)
                           .where(WatchlistItem.user_id == user.id).order_by(WatchlistItem.created_at)))
    quotes = last_prices(db, [c.id for c in rows])
    return [summary(c, quotes.get(c.id)) for c in rows]


@router.put("/watchlist/{company_id}", status_code=204)
def watch(company_id: int, db: DB, user: CurrentUser):
    get_company(db, company_id)
    if not db.scalar(select(WatchlistItem.id).where(WatchlistItem.user_id == user.id, WatchlistItem.company_id == company_id)):
        db.add(WatchlistItem(user_id=user.id, company_id=company_id))
        db.commit()


@router.delete("/watchlist/{company_id}", status_code=204)
def unwatch(company_id: int, db: DB, user: CurrentUser):
    db.execute(delete(WatchlistItem).where(WatchlistItem.user_id == user.id, WatchlistItem.company_id == company_id))
    db.commit()


@router.get("/search")
def search(db: DB, user: CurrentUser, q: Annotated[str, Query(min_length=1, max_length=80)]):
    from ..models import Report
    from ..services.lookup import SECTOR_WORDS, fold

    f = fold(q).strip()
    indicators = [("indicator", i.label, i.unit, f"/economy?indicator={i.key}") for i in WB_BY_KEY.values()]
    indicators += [("indicator", i.label, i.unit, "/economy") for i in FRED_BY_KEY.values()] if ingest.get_settings().fred_api_key else []
    fx = [("rate", label, k, f"/economy?pair={k}") for k, label in FX_LABELS.items()]
    sectors = [("sector", s, tr("Companies in this sector"), f"/invest?sector={s.replace('&', '%26')}") for s in SECTOR_WORDS]
    out = [{"type": "company", "title": c.name, "detail": f"{c.ticker} · {c.exchange}", "href": f"/companies/{c.id}"} for c in search_companies(db, q, 6)]
    out += [{"type": t, "title": tr(a), "detail": tr(b), "href": h} for t, a, b, h in (*sectors, *indicators, *fx) if f in fold(a) or f in fold(tr(a)) or f in b.lower()][:7]
    reports = db.scalars(select(Report).where(Report.user_id == user.id).order_by(Report.created_at.desc()).limit(200))
    out += [{"type": "report", "title": r.title, "detail": tr("Your report"), "href": f"/reports/{r.id}"} for r in reports if f in fold(r.title)][:4]
    return out
