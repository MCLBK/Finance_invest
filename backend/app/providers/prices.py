"""Market price adapters. A provider is active only when its key is configured.

Add one by implementing `PriceProvider.daily` and listing it in `active_provider`.
"""
import math
import random
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Protocol

from ..config import get_settings
from .http import ProviderError, get


@dataclass
class Bar:
    day: date
    open: float
    high: float
    low: float
    close: float
    volume: float


@dataclass
class Series:
    bars: list[Bar]
    currency: str
    source: str
    quality: str


class PriceProvider(Protocol):
    name: str

    def daily(self, ticker: str) -> Series: ...


class TwelveData:
    name = "Twelve Data"

    def __init__(self, key: str):
        self.key = key

    def daily(self, ticker: str) -> Series:
        return self.parse(get("https://api.twelvedata.com/time_series", source=self.name, params={
            "symbol": ticker, "interval": "1day", "outputsize": 1300, "apikey": self.key}).json())

    def parse(self, body: dict) -> Series:
        if body.get("status") != "ok":
            raise ProviderError(f"{self.name}: request refused (code {body.get('code', 'unknown')}).")
        bars = [Bar(date.fromisoformat(v["datetime"][:10]), float(v["open"]), float(v["high"]), float(v["low"]),
                    float(v["close"]), float(v.get("volume") or 0)) for v in body["values"]]
        return Series(sorted(bars, key=lambda b: b.day), body["meta"]["currency"], self.name, "end_of_day")


class AlphaVantage:
    name = "Alpha Vantage"

    def __init__(self, key: str):
        self.key = key

    def daily(self, ticker: str) -> Series:
        return self.parse(get("https://www.alphavantage.co/query", source=self.name, params={
            "function": "TIME_SERIES_DAILY", "symbol": ticker, "apikey": self.key}).json())

    def parse(self, body: dict) -> Series:
        rows = body.get("Time Series (Daily)")
        if not rows:
            raise ProviderError(f"{self.name}: no series returned (quota reached or unknown symbol).")
        fields = ("1. open", "2. high", "3. low", "4. close", "5. volume")
        bars = [Bar(date.fromisoformat(d), *(float(r[k]) for k in fields)) for d, r in rows.items()]
        # The endpoint does not return a currency; only US listings are requested.
        return Series(sorted(bars, key=lambda b: b.day), "USD", self.name, "end_of_day")


def active_provider() -> PriceProvider | None:
    s = get_settings()
    if s.twelve_data_api_key:
        return TwelveData(s.twelve_data_api_key)
    if s.alpha_vantage_api_key:
        return AlphaVantage(s.alpha_vantage_api_key)
    return None


def simulated(seed: str, start: float, drift: float, vol: float, currency: str) -> Series:
    """Deterministic random walk, used only for the fictional demo securities."""
    rng = random.Random(seed)
    day, price, bars = date(2024, 1, 1), start, []
    while day <= date.today():
        if day.weekday() < 5:
            o = price
            price *= math.exp((drift - vol**2 / 2) / 252 + vol / math.sqrt(252) * rng.gauss(0, 1))
            hi = max(o, price) * (1 + abs(rng.gauss(0, 0.004)))
            lo = min(o, price) * (1 - abs(rng.gauss(0, 0.004)))
            bars.append(Bar(day, round(o, 2), round(hi, 2), round(lo, 2), round(price, 2),
                            round(rng.lognormvariate(12, 0.4))))
        day += timedelta(days=1)
    return Series(bars, currency, "Simulated demo data", "simulated")
