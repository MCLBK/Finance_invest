"""Calculations checked against figures worked out by hand."""
from datetime import date

import pytest

from app.db import SessionLocal
from app.models import Company, LedgerEntry, Organization
from app.providers import edgar, prices
from app.providers.http import ProviderError
from app.services import corporate, fundamentals


def row(start, end, val, form="10-Q", filed="2025-01-30", accn="0000000001-25-000001"):
    return {**({"start": start} if start else {}), "end": end, "val": val, "form": form, "filed": filed, "accn": accn}


def facts(**tags):
    return {"cik": 1, "facts": {"us-gaap": {k: {"units": {"USD": v}} for k, v in tags.items()}}}


def test_edgar_derives_fourth_quarter_and_prefers_restatement():
    out = edgar.parse_facts(facts(
        Assets=[row(None, "2024-12-31", 500, "10-K")],
        Revenues=[row("2024-01-01", "2024-03-31", 10), row("2024-04-01", "2024-06-30", 11), row("2024-07-01", "2024-09-30", 12),
                  row("2024-01-01", "2024-09-30", 33), row("2024-01-01", "2024-12-31", 50, "10-K", "2025-02-01"),
                  row("2024-01-01", "2024-12-31", 49, "10-K", "2026-02-01")]))
    got = {(f.metric, f.frequency, f.period_end): f for f in out}
    assert got["revenue", "annual", date(2024, 12, 31)].value == 49
    q4 = got["revenue", "quarter", date(2024, 12, 31)]
    assert (q4.value, q4.quality) == (16, "derived")


def test_edgar_cash_flow_quarters_come_from_cumulative_figures():
    out = edgar.parse_facts(facts(
        Assets=[row(None, "2024-06-30", 500)],
        NetCashProvidedByUsedInOperatingActivities=[row("2024-01-01", "2024-03-31", 5), row("2024-01-01", "2024-06-30", 12)],
        PaymentsToAcquirePropertyPlantAndEquipment=[row("2024-01-01", "2024-03-31", 1), row("2024-01-01", "2024-06-30", 4)]))
    got = {(f.metric, f.period_end): f.value for f in out if f.frequency == "quarter"}
    assert got["operating_cash_flow", date(2024, 6, 30)] == 7
    assert got["free_cash_flow", date(2024, 6, 30)] == 4


def test_edgar_does_not_mix_currencies():
    data = facts(Assets=[row(None, "2024-12-31", 500, "20-F")])
    data["facts"]["us-gaap"]["Assets"]["units"] = {"CNY": [row(None, "2024-12-31", 700, "20-F"), row(None, "2023-12-31", 600, "20-F")],
                                                   "USD": [row(None, "2024-12-31", 100, "20-F")]}
    data["facts"]["us-gaap"]["Revenues"] = {"units": {"USD": [row("2024-01-01", "2024-12-31", 9, "20-F")],
                                                      "CNY": [row("2024-01-01", "2024-12-31", 63, "20-F")]}}
    out = {f.metric: f for f in edgar.parse_facts(data)}
    assert (out["revenue"].value, out["revenue"].unit) == (63, "CNY")


def test_valuation_and_its_refusals():
    c = Company(name="X", sector="Technology", snapshot={"basis": "Fiscal year", "period_end": "2025-12-31", "currency": "USD", "prior": {}, "ratios": {},
                "values": {"diluted_shares": 1e9, "net_income": 5e9, "revenue": 50e9, "equity": 20e9, "total_debt": 10e9, "cash": 4e9, "free_cash_flow": 4e9}})
    v = fundamentals.valuation(c, 100, "USD", False)
    assert v["market_cap"] == 1e11 and v["enterprise_value"] == 1.06e11
    assert v["multiples"]["pe"] == 20 and v["multiples"]["ps"] == 2 and v["multiples"]["fcf_yield"] == 4
    assert not fundamentals.valuation(c, 100, "EUR", False)["available"]
    assert not fundamentals.valuation(c, 100, "USD", True)["available"]
    c.snapshot["values"]["net_income"] = -1
    assert fundamentals.valuation(c, 100, "USD", False)["multiples"]["pe"] is None


def ledger(rows, start=1):
    l = corporate.Ledger.__new__(corporate.Ledger)
    l.org = Organization(name="T", currency="XOF", fiscal_year_start=start)
    l.rows = [LedgerEntry(period=date(2025, m, 1), category=c, account=a, activity=act, scenario=s, amount=v) for m, c, a, act, s, v in rows]
    l.actual = [r for r in l.rows if r.scenario == "actual"]
    l.budget = [r for r in l.rows if r.scenario == "budget"]
    l.months = sorted({r.period for r in l.actual if r.category != "cash_balance"})
    return l


def six_months():
    rows = []
    for m in range(1, 8):  # July makes an incomplete third quarter
        rows += [(m, "revenue", "Sales", "A", "actual", 100), (m, "cost_of_sales", "Goods", "A", "actual", 40),
                 (m, "operating_expense", "Rent", "", "actual", 10), (m, "operating_expense", "Fuel", "", "actual", 10 if m < 4 else 30)]
    return rows + [(7, "cash_balance", "Bank", "", "actual", 500)]


def test_variance_uses_complete_quarters_and_names_the_driver():
    v = corporate.variance(ledger(six_months()), "operating_expense")
    assert (v["from"], v["to"], v["before"], v["after"], v["change"], v["change_pct"]) == ("Q1 2025", "Q2 2025", 60, 120, 60, 100.0)
    assert v["drivers"][0]["name"] == "Fuel" and v["drivers"][0]["share"] == 100


def test_cash_scenario():
    s = corporate.scenario(ledger(six_months()), -10, 0, 6)
    # Base month: 100 - 40 - 40 = 20. With -10% revenue: 90 - 36 - 40 = 14.
    assert s["base_monthly"]["net"] == 20 and s["scenario_monthly"]["net"] == 14
    assert s["path"][-1]["base"] == 620 and s["path"][-1]["scenario"] == 584 and s["impact"] == -36


def test_fiscal_quarters_follow_the_fiscal_year():
    assert corporate.quarter_of(date(2025, 4, 1), 4) == (2025, 1)
    assert corporate.quarter_of(date(2025, 3, 1), 4) == (2024, 4)


def test_price_adapters_parse_documented_formats():
    td = prices.TwelveData("k").parse({"status": "ok", "meta": {"currency": "USD"}, "values": [
        {"datetime": "2025-01-03", "open": "2", "high": "3", "low": "1", "close": "2.5", "volume": "10"},
        {"datetime": "2025-01-02", "open": "1", "high": "2", "low": "1", "close": "2", "volume": "9"}]})
    assert [b.close for b in td.bars] == [2, 2.5] and td.quality == "end_of_day"
    av = prices.AlphaVantage("k").parse({"Time Series (Daily)": {"2025-01-02": {"1. open": "1", "2. high": "2", "3. low": "1", "4. close": "2", "5. volume": "9"}}})
    assert av.bars[0].volume == 9
    with pytest.raises(ProviderError):
        prices.AlphaVantage("k").parse({"Note": "limit"})


def test_demo_prices_belong_only_to_fictional_companies():
    from sqlalchemy import select

    from app.models import PriceBar
    with SessionLocal() as db:
        kinds = set(db.execute(select(Company.coverage, PriceBar.quality).join(PriceBar, PriceBar.company_id == Company.id)))
    assert kinds == {("demo", "simulated")}


def test_edgar_ignores_a_revenue_tag_used_for_a_minor_component():
    year = ("2023-01-01", "2023-12-31")
    out = edgar.parse_facts(facts(
        Assets=[row(None, "2023-12-31", 500, "20-F")], Revenues=[row(*year, 2, "20-F")],
        RevenueFromContractWithCustomerExcludingAssessedTax=[row(*year, 900, "20-F")]))
    assert [f.value for f in out if f.metric == "revenue"] == [900]


def test_edgar_keeps_a_fiscal_year_recast_by_a_later_8k():
    year = ("2022-01-01", "2022-12-31")
    out = edgar.parse_facts(facts(Assets=[row(None, "2022-12-31", 500, "10-K")],
                                  Revenues=[row(*year, 43, "10-K", "2023-02-21"), row(*year, 44, "8-K", "2025-06-26")]))
    assert [(f.value, f.frequency) for f in out if f.metric == "revenue"] == [(44, "annual")]


def test_unknown_names_in_a_comparison_are_reported():
    from app.services import lookup

    with SessionLocal() as db:
        assert lookup.unknown_names(db, "Compare Zephyr Motors and Quill Foods based on margins") == ["Zephyr Motors", "Quill Foods"]
        assert lookup.unknown_names(db, "Analyze the banking industry in West Africa") == []


def test_feed_summary_drops_leaked_fields():
    from app.providers.news import _summary

    raw = "Avis A <span>jdoe</span> Thu, 12/24/2026 - 17:14 <p>La banque agit. Le taux est de 3,00%.</p> Marché 52 Thu, 12/24/2026 - 12:00 fichier.pdf"
    assert _summary(raw, "Avis A") == "La banque agit. Le taux est de 3,00%."
