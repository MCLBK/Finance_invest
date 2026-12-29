"""A sample monthly ledger so a new workspace can be explored before importing real data."""
import csv
import io
import random
from datetime import date

from ..i18n import tr
from .corporate import add_months


def sample_ledger_csv() -> bytes:
    rng = random.Random(20)
    today = date.today().replace(day=1)
    first = add_months(today, -24)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Period", "Category", "Account", "Activity", "Scenario", "Amount"])
    cash = 86_000_000.0
    lines = {"Distribution": (46_000_000, 0.009, 0.71), "Installation services": (18_500_000, 0.016, 0.48),
             "Maintenance contracts": (9_200_000, 0.021, 0.31)}
    opex = {"Salaries": 14_200_000, "Rent and utilities": 3_100_000, "Transport and fuel": 4_300_000,
            "Marketing": 1_900_000, "Professional fees": 1_150_000}
    for i in range(24):
        period = add_months(first, i)
        net = 0.0

        def row(category, account, activity, value, budget=None):
            w.writerow([period.isoformat(), tr(category), account, tr(activity), "actual", round(value)])
            if i >= 12 and budget:
                w.writerow([period.isoformat(), tr(category), account, tr(activity), "budget", round(budget)])

        for name, (base, growth, cost) in lines.items():
            plan = base * (1 + growth) ** i
            rev = plan * rng.uniform(0.94, 1.06) * (1.12 if period.month == 12 else 1)
            cos = rev * cost * rng.uniform(0.98, 1.03)
            row("Revenue", tr("{0} sales", tr(name)), name, rev, plan * 1.03)
            row("Cost of sales", tr("{0} direct costs", tr(name)), name, cos, plan * 1.03 * cost)
            net += rev - cos
        for account, base in opex.items():
            value = base * (1.006**i) * rng.uniform(0.96, 1.04)
            if account == "Transport and fuel" and i >= 21:
                value *= 1.32
            if account == "Professional fees" and i == 16:
                value *= 3.1
            row("Operating expenses", tr(account), "", value, base * 1.006**i)
            net -= value
        interest, tax = 820_000, max(0, net * 0.2)
        row("Financial costs", tr("Loan interest"), "", interest)
        row("Taxes", tr("Income tax"), "", tax)
        cash += (net - interest - tax) * 0.55
        row("Cash balance", tr("Bank accounts"), "", cash)
    return out.getvalue().encode("utf-8-sig")
