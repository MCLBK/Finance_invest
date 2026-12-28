"""Currency conversion at the latest ECB reference rates."""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Observation
from ..providers.macro import XOF_PER_EUR


def eur_rates(db: Session) -> tuple[dict[str, float], date | None]:
    """Units of each currency per euro at the latest reference date."""
    day = db.scalar(select(Observation.period).where(Observation.indicator == "EURUSD").order_by(Observation.period.desc()).limit(1))
    rows = db.scalars(select(Observation).where(Observation.area == "FX", Observation.period == day)) if day else []
    return {"EUR": 1.0, "XOF": XOF_PER_EUR, **{o.indicator[3:]: o.value for o in rows if o.indicator.startswith("EUR")}}, day


def convert(amount: float, source: str, target: str, rates: dict[str, float]) -> float | None:
    if source == target:
        return amount
    return amount / rates[source] * rates[target] if source in rates and target in rates else None
