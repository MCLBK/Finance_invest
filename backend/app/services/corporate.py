"""Analysis of an organization's own monthly figures.

Every function takes an org_id and reads only that organization's ledger. Results
carry the period and the assumptions needed to check them.
"""
from collections import defaultdict
from datetime import date
from statistics import mean, median, stdev

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..i18n import Labels, tr
from ..models import LedgerEntry, Organization

CATEGORIES = Labels({
    "revenue": "Revenue",
    "cost_of_sales": "Cost of sales",
    "operating_expense": "Operating expenses",
    "financial_cost": "Financial costs",
    "tax": "Taxes",
    "cash_balance": "Closing cash balance",
})
COSTS = ("cost_of_sales", "operating_expense", "financial_cost", "tax")


def add_months(d: date, n: int) -> date:
    y, m = divmod(d.year * 12 + d.month - 1 + n, 12)
    return date(y, m + 1, 1)


def quarter_of(d: date, fiscal_start: int) -> tuple[int, int]:
    shifted = add_months(d, -(fiscal_start - 1))
    return shifted.year, (shifted.month - 1) // 3 + 1


def quarter_label(q: tuple[int, int]) -> str:
    return tr("Q{0} {1}", q[1], str(q[0]))


class Ledger:
    """An in-memory view of one organization's figures."""

    def __init__(self, db: Session, org: Organization):
        self.org = org
        self.rows = list(db.scalars(select(LedgerEntry).where(LedgerEntry.org_id == org.id)))
        self.actual = [r for r in self.rows if r.scenario == "actual"]
        self.budget = [r for r in self.rows if r.scenario == "budget"]
        self.months = sorted({r.period for r in self.actual if r.category != "cash_balance"})

    def total(self, category: str, months, rows=None) -> float:
        wanted = set(months)
        return sum(r.amount for r in (self.actual if rows is None else rows) if r.category == category and r.period in wanted)

    def pnl(self, months, rows=None) -> dict[str, float]:
        t = {c: self.total(c, months, rows) for c in ("revenue", *COSTS)}
        t["gross_profit"] = t["revenue"] - t["cost_of_sales"]
        t["operating_income"] = t["gross_profit"] - t["operating_expense"]
        t["net_income"] = t["operating_income"] - t["financial_cost"] - t["tax"]
        return {k: round(v, 2) for k, v in t.items()}

    def cash(self) -> dict[date, float]:
        out: dict[date, float] = defaultdict(float)
        for r in self.actual:
            if r.category == "cash_balance":
                out[r.period] += r.amount
        return dict(sorted(out.items()))

    def quarters(self) -> dict[tuple[int, int], list[date]]:
        """Complete quarters only: a partial quarter would distort comparisons."""
        q: dict[tuple[int, int], list[date]] = defaultdict(list)
        for m in self.months:
            q[quarter_of(m, self.org.fiscal_year_start)].append(m)
        return {k: v for k, v in sorted(q.items()) if len(v) == 3}


def overview(l: Ledger) -> dict:
    if not l.months:
        return {"has_data": False}
    monthly = [{"month": m.isoformat(), **l.pnl([m])} for m in l.months]
    quarters = [{"label": quarter_label(k), "months": [m.isoformat() for m in v], **l.pnl(v)} for k, v in l.quarters().items()]
    last12 = l.months[-12:]
    prev12 = [add_months(m, -12) for m in last12]
    complete_prior = len(last12) == 12 and all(m in set(l.months) for m in prev12)
    cash = l.cash()
    return {
        "has_data": True, "currency": l.org.currency,
        "from": l.months[0].isoformat(), "to": l.months[-1].isoformat(),
        "monthly": monthly, "quarters": quarters,
        "trailing": {"months": len(last12), **l.pnl(last12)},
        "prior": l.pnl(prev12) if complete_prior else None,
        "cash": [{"month": m.isoformat(), "value": round(v, 2)} for m, v in cash.items()],
        "missing_months": _gaps(l.months),
    }


def _gaps(months: list[date]) -> list[str]:
    have, out, m = set(months), [], months[0]
    while m <= months[-1]:
        if m not in have:
            out.append(m.isoformat())
        m = add_months(m, 1)
    return out


def variance(l: Ledger, category: str, by: str = "account") -> dict | None:
    """Explains the change between the last two complete quarters, driver by driver."""
    q = l.quarters()
    if len(q) < 2:
        return None
    (k0, m0), (k1, m1) = list(q.items())[-2:]

    def group(months):
        g: dict[str, float] = defaultdict(float)
        for r in l.actual:
            if r.category == category and r.period in months:
                g[(r.account if by == "account" else r.activity) or tr("Not specified")] += r.amount
        return g

    a, b = group(m0), group(m1)
    before, after = sum(a.values()), sum(b.values())
    change = after - before
    drivers = sorted(({"name": n, "before": round(a.get(n, 0), 2), "after": round(b.get(n, 0), 2),
                       "change": round(b.get(n, 0) - a.get(n, 0), 2),
                       "share": round((b.get(n, 0) - a.get(n, 0)) / change * 100, 1) if change else None}
                      for n in a.keys() | b.keys()), key=lambda d: -abs(d["change"]))
    rev = l.total("revenue", m0), l.total("revenue", m1)
    return {
        "category": category, "label": CATEGORIES[category], "from": quarter_label(k0), "to": quarter_label(k1),
        "before": round(before, 2), "after": round(after, 2), "change": round(change, 2),
        "change_pct": round(change / before * 100, 1) if before else None, "drivers": drivers,
        "share_of_revenue": [round(before / rev[0] * 100, 1) if rev[0] else None, round(after / rev[1] * 100, 1) if rev[1] else None],
        "currency": l.org.currency,
    }


def activities(l: Ledger) -> dict:
    """Contribution of each activity: revenue less the costs recorded against it."""
    months = set(l.months[-12:])
    g: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))
    shared = 0.0
    for r in l.actual:
        if r.period not in months or r.category not in ("revenue", "cost_of_sales", "operating_expense"):
            continue
        if r.activity:
            g[r.activity][r.category] += r.amount
        elif r.category != "revenue":
            shared += r.amount
        else:
            g["Not specified"]["revenue"] += r.amount
    rows = []
    for name, v in g.items():
        contribution = v["revenue"] - v["cost_of_sales"] - v["operating_expense"]
        rows.append({"name": name, "revenue": round(v["revenue"], 2),
                     "direct_costs": round(v["cost_of_sales"] + v["operating_expense"], 2),
                     "contribution": round(contribution, 2),
                     "margin": round(contribution / v["revenue"] * 100, 1) if v["revenue"] else None})
    rows.sort(key=lambda r: -r["contribution"])
    return {"rows": rows, "shared_costs": round(shared, 2), "months": len(months), "currency": l.org.currency,
            "from": min(months).isoformat() if months else None, "to": max(months).isoformat() if months else None}


def budget_execution(l: Ledger) -> dict | None:
    months = sorted({r.period for r in l.budget} & set(l.months))
    if not months:
        return None
    year = quarter_of(months[-1], l.org.fiscal_year_start)[0]
    months = [m for m in months if quarter_of(m, l.org.fiscal_year_start)[0] == year]
    actual, budget = l.pnl(months), l.pnl(months, l.budget)
    rows = []
    for key in ("revenue", "cost_of_sales", "operating_expense", "operating_income"):
        a, b = actual[key], budget[key]
        cost = key in COSTS
        rows.append({"key": key, "label": CATEGORIES.get(key, tr("Operating income")), "actual": a, "budget": b,
                     "gap": round(a - b, 2), "execution": round(a / b * 100, 1) if b > 0 else None,
                     "favourable": a <= b if cost else a >= b})
    return {"from": months[0].isoformat(), "to": months[-1].isoformat(), "rows": rows, "currency": l.org.currency}


def anomalies(l: Ledger) -> list[dict]:
    """Months far from an account's own median, measured with the median absolute deviation."""
    series: dict[tuple[str, str], dict[date, float]] = defaultdict(lambda: defaultdict(float))
    for r in l.actual:
        if r.category != "cash_balance":
            series[(r.category, r.account)][r.period] += r.amount
    out = []
    for (cat, account), s in series.items():
        if len(s) < 8:
            continue
        mid = median(s.values())
        mad = median(abs(v - mid) for v in s.values())
        if mad == 0 or mid == 0:
            continue
        for m, v in s.items():
            score = 0.6745 * (v - mid) / mad
            if abs(score) > 3.5 and abs(v / mid - 1) > 0.25:
                out.append({"month": m.isoformat(), "account": account, "category": CATEGORIES[cat], "amount": round(v, 2),
                            "typical": round(mid, 2), "deviation_pct": round((v / mid - 1) * 100, 1), "score": round(score, 1)})
    return sorted(out, key=lambda a: a["month"], reverse=True)[:20]


def forecast(l: Ledger, horizon: int = 6) -> dict | None:
    """Straight-line trend on the last 12 months with a band from past residuals."""
    months = l.months[-12:]
    if len(months) < 6 or _gaps(months):
        return None
    xs = list(range(len(months)))
    out = {}
    for key in ("revenue", "operating_expense"):
        ys = [l.total(key, [m]) for m in months]
        xm, ym = mean(xs), mean(ys)
        slope = sum((x - xm) * (y - ym) for x, y in zip(xs, ys)) / sum((x - xm) ** 2 for x in xs)
        spread = 1.28 * stdev([y - (ym + slope * (x - xm)) for x, y in zip(xs, ys)])
        out[key] = [{"month": add_months(months[-1], i).isoformat(),
                     "value": round(max(0, ym + slope * (len(xs) - 1 + i - xm)), 2),
                     "low": round(max(0, ym + slope * (len(xs) - 1 + i - xm) - spread), 2),
                     "high": round(max(0, ym + slope * (len(xs) - 1 + i - xm) + spread), 2)} for i in range(1, horizon + 1)]
    return {"series": out, "basis": tr("Linear trend over {0} months", len(months)),
            "assumptions": [tr("Recent trends continue unchanged; seasonality is not modelled."),
                            tr("The band covers about 80% of past monthly deviations, not all possible outcomes.")]}


def scenario(l: Ledger, revenue_change: float, opex_change: float = 0, months: int = 6) -> dict | None:
    """Projects cash when revenue and operating expenses move by a given percentage."""
    base = l.months[-3:]
    if len(base) < 3:
        return None
    cash = l.cash()
    avg = {k: v / 3 for k, v in l.pnl(base).items()}
    opening = list(cash.values())[-1] if cash else None

    def monthly(rev_pct, opex_pct):
        rev = avg["revenue"] * (1 + rev_pct / 100)
        cos = avg["cost_of_sales"] * (1 + rev_pct / 100)
        opex = avg["operating_expense"] * (1 + opex_pct / 100)
        return {"revenue": rev, "cost_of_sales": cos, "operating_expense": opex,
                "net": rev - cos - opex - avg["financial_cost"] - avg["tax"]}

    b, s = monthly(0, 0), monthly(revenue_change, opex_change)
    path = [{"month": add_months(base[-1], i).isoformat(),
             "base": round((opening or 0) + b["net"] * i, 2), "scenario": round((opening or 0) + s["net"] * i, 2)}
            for i in range(0, months + 1)]
    runway = round(opening / -s["net"], 1) if opening and s["net"] < 0 else None
    return {
        "revenue_change": revenue_change, "opex_change": opex_change, "months": months, "currency": l.org.currency,
        "opening_cash": opening, "opening_month": list(cash)[-1].isoformat() if cash else None,
        "base_monthly": {k: round(v, 2) for k, v in b.items()}, "scenario_monthly": {k: round(v, 2) for k, v in s.items()},
        "path": path, "impact": round((s["net"] - b["net"]) * months, 2), "runway_months": runway,
        "basis": tr("Average of {0:%b %Y} to {1:%b %Y}", base[0], base[-1]),
        "assumptions": [
            tr("Cost of sales moves in proportion to revenue."),
            tr("Operating expenses stay fixed unless you change them; financial costs and taxes are unchanged."),
            tr("Income is assumed to be collected, and costs paid, in the month they are recorded."),
            *([] if cash else [tr("No cash balance has been imported, so the path starts from zero and shows the change only.")]),
        ],
    }
