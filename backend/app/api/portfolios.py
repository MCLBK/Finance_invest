from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select

from ..deps import DB, CurrentUser
from ..i18n import tr
from ..models import Portfolio, Position
from ..services import fx
from .companies import get_company, last_prices

router = APIRouter(prefix="/portfolios", tags=["portfolios"])
Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]


class PortfolioInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    kind: Literal["virtual", "tracked"] = "virtual"
    currency: Currency = "USD"


class PositionInput(BaseModel):
    company_id: int
    quantity: float = Field(gt=0, lt=1e12)
    cost_price: float = Field(gt=0, lt=1e9)
    currency: Currency = "USD"
    manual_price: float | None = Field(None, gt=0, lt=1e9)
    opened_on: date


class PriceUpdate(BaseModel):
    manual_price: float | None = Field(None, gt=0, lt=1e9)


def _get(db, user, pid: str) -> Portfolio:
    p = db.scalar(select(Portfolio).where(Portfolio.id == pid, Portfolio.user_id == user.id))
    if not p:
        raise HTTPException(404, tr("Portfolio not found."))
    return p


def value(db, p: Portfolio) -> dict:
    quotes = last_prices(db, [x.company_id for x in p.positions])
    rates, day = fx.eur_rates(db)

    def convert(x: float, cur: str) -> float | None:
        return fx.convert(x, cur, p.currency, rates)

    rows, converted = [], False
    for x in p.positions:
        q = quotes.get(x.company_id)
        # A price the user typed takes precedence and is labelled as theirs.
        price, cur, basis, as_of = (x.manual_price, x.currency, "entered", None) if x.manual_price else \
            (q["price"], q["currency"], q["quality"], q["day"]) if q else (None, x.currency, "missing", None)
        cost, val = convert(x.quantity * x.cost_price, x.currency), convert(x.quantity * price, cur) if price else None
        converted |= x.currency != p.currency
        rows.append({"id": x.id, "company_id": x.company_id, "ticker": x.company.ticker, "name": x.company.name, "sector": x.company.sector,
                     "quantity": x.quantity, "cost_price": x.cost_price, "currency": x.currency, "price": price, "price_basis": basis, "price_day": as_of,
                     "cost": cost, "value": val, "gain": val - cost if val is not None and cost is not None else None,
                     "gain_pct": (val / cost - 1) * 100 if val is not None and cost else None, "opened_on": x.opened_on})
    priced = [r for r in rows if r["gain"] is not None]
    total, cost = sum(r["value"] for r in priced), sum(r["cost"] for r in priced)
    sectors: dict[str, float] = {}
    for r in priced:
        r["weight"] = r["value"] / total * 100 if total else None
        sectors[r["sector"]] = sectors.get(r["sector"], 0) + r["value"]
    top = max((r["weight"] or 0 for r in priced), default=0)
    notes = []
    if len(priced) < len(rows):
        notes.append(tr("{0} positions have no usable price and are excluded from totals. Enter a price to include them.", len(rows) - len(priced)))
    if converted and day:
        notes.append(tr("Converted at ECB reference rates of {0:%d %b %Y}, for both cost and value. Past currency gains are "
                        "not shown.", day))
    if any(r["price_basis"] == "simulated" for r in rows):
        notes.append(tr("Some prices are simulated and belong to fictional companies."))
    if top > 40 and len(priced) > 1:
        notes.append(tr("The largest position is {0:.0f}% of the portfolio, a high concentration.", top))
    return {"id": p.id, "name": p.name, "kind": p.kind, "currency": p.currency, "positions": rows, "value": total, "cost": cost,
            "gain": total - cost, "gain_pct": (total / cost - 1) * 100 if cost else None,
            "sectors": [{"name": k, "value": v, "weight": v / total * 100} for k, v in sorted(sectors.items(), key=lambda s: -s[1])] if total else [],
            "notes": notes}


@router.get("")
def list_all(db: DB, user: CurrentUser):
    return [value(db, p) for p in db.scalars(select(Portfolio).where(Portfolio.user_id == user.id).order_by(Portfolio.created_at))]


@router.post("", status_code=201)
def create(body: PortfolioInput, db: DB, user: CurrentUser):
    p = Portfolio(user_id=user.id, **body.model_dump())
    db.add(p)
    db.commit()
    return value(db, p)


@router.delete("/{pid}", status_code=204)
def delete(pid: str, db: DB, user: CurrentUser):
    db.delete(_get(db, user, pid))
    db.commit()


@router.post("/{pid}/positions", status_code=201)
def add_position(pid: str, body: PositionInput, db: DB, user: CurrentUser):
    p = _get(db, user, pid)
    get_company(db, body.company_id)
    if body.opened_on > date.today():
        raise HTTPException(422, tr("The purchase date cannot be in the future."))
    p.positions.append(Position(**body.model_dump()))
    db.commit()
    return value(db, p)


@router.patch("/{pid}/positions/{position_id}")
def set_price(pid: str, position_id: str, body: PriceUpdate, db: DB, user: CurrentUser):
    p = _get(db, user, pid)
    x = next((x for x in p.positions if x.id == position_id), None)
    if not x:
        raise HTTPException(404, tr("Position not found."))
    x.manual_price = body.manual_price
    db.commit()
    return value(db, p)


@router.delete("/{pid}/positions/{position_id}")
def remove_position(pid: str, position_id: str, db: DB, user: CurrentUser):
    p = _get(db, user, pid)
    p.positions = [x for x in p.positions if x.id != position_id]
    db.commit()
    return value(db, p)
