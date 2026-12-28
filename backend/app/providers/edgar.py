"""SEC EDGAR: company identity, filings and XBRL fundamentals as filed (public domain)."""
from dataclasses import dataclass
from datetime import date

from ..config import get_settings
from .http import get

SOURCE = "SEC EDGAR"

# Tags in order of preference; companies change tags over the years, so each
# period takes the first tag that reported it.
FLOWS: dict[str, list[str]] = {
    "revenue": ["RevenuesNetOfInterestExpense", "Revenues", "RegulatedAndUnregulatedOperatingRevenue",
                "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
                "RevenueFromContractWithCustomerIncludingAssessedTax", "ifrs:Revenue", "ifrs:RevenueFromContractsWithCustomers"],
    "gross_profit": ["GrossProfit", "ifrs:GrossProfit"],
    "operating_income": ["OperatingIncomeLoss", "ifrs:ProfitLossFromOperatingActivities"],
    "net_income": ["NetIncomeLoss", "ProfitLoss", "ifrs:ProfitLossAttributableToOwnersOfParent", "ifrs:ProfitLoss"],
    "eps_diluted": ["EarningsPerShareDiluted", "ifrs:DilutedEarningsLossPerShare"],
    "operating_cash_flow": ["NetCashProvidedByUsedInOperatingActivities",
                            "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
                            "ifrs:CashFlowsFromUsedInOperatingActivities"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets",
              "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PaymentsToAcquireOtherProductiveAssets",
              "ifrs:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
              "ifrs:PurchaseOfPropertyPlantAndEquipmentIntangibleAssetsOtherThanGoodwillInvestmentPropertyAndOtherNoncurrentAssets"],
    "interest_expense": ["InterestExpense", "InterestExpenseNonoperating", "ifrs:FinanceCosts"],
    "diluted_shares": ["WeightedAverageNumberOfDilutedSharesOutstanding", "ifrs:AdjustedWeightedAverageShares"],
}
STOCKS: dict[str, list[str]] = {
    "assets": ["Assets", "ifrs:Assets"],
    "current_assets": ["AssetsCurrent", "ifrs:CurrentAssets"],
    "current_liabilities": ["LiabilitiesCurrent", "ifrs:CurrentLiabilities"],
    "equity": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
               "ifrs:EquityAttributableToOwnersOfParent", "ifrs:Equity"],
    "cash": ["CashAndCashEquivalentsAtCarryingValue",
             "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "ifrs:CashAndCashEquivalents"],
    "debt_total": ["DebtLongtermAndShorttermCombinedAmount", "LongTermDebt",
                   "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities", "ifrs:Borrowings"],
    "debt_noncurrent": ["LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations", "LongTermNotesAndLoans"],
    "debt_current": ["DebtCurrent", "LongTermDebtCurrent", "LongTermDebtAndCapitalLeaseObligationsCurrent",
                     "NotesPayableCurrent"],
}
NOT_ADDITIVE = {"eps_diluted", "diluted_shares"}
REVENUE_TOTALS = {"Revenues", "RegulatedAndUnregulatedOperatingRevenue", "SalesRevenueNet",
                  "RevenueFromContractWithCustomerExcludingAssessedTax"}
QUARTER_MAX = 120  # 52-week filers close the year with a quarter of up to 17 weeks
ANNUAL_FORMS = ("10-K", "20-F", "40-F")
FORM_TITLES = {
    "10-K": "Annual report", "10-Q": "Quarterly report", "8-K": "Current report",
    "20-F": "Annual report (foreign issuer)", "6-K": "Report of foreign issuer",
    "40-F": "Annual report (Canadian issuer)", "DEF 14A": "Proxy statement",
}
EIGHT_K = {
    "1.01": "Material agreement", "1.03": "Bankruptcy or receivership", "2.01": "Acquisition or disposal",
    "2.02": "Results of operations", "2.03": "New financial obligation", "2.05": "Restructuring costs",
    "2.06": "Material impairment", "4.01": "Change of auditor", "4.02": "Prior financials no longer reliable",
    "5.02": "Leadership change", "5.07": "Shareholder vote", "7.01": "Regulation FD disclosure", "8.01": "Other event",
}


@dataclass
class Fact:
    metric: str
    frequency: str
    period_end: date
    value: float
    unit: str
    quality: str
    tag: str
    source_url: str
    filed_at: date


def _get_json(url: str):
    return get(url, source=SOURCE, user_agent=get_settings().sec_user_agent, timeout=60).json()


def fetch_profile(cik: int) -> dict:
    return _get_json(f"https://data.sec.gov/submissions/CIK{cik:010d}.json")


def fetch_facts(cik: int) -> dict:
    return _get_json(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik:010d}.json")


def parse_filings(profile: dict, limit: int = 40) -> list[dict]:
    recent = profile["filings"]["recent"]
    cik = int(profile["cik"])
    item_codes = recent.get("items") or [""] * len(recent["form"])
    out = []
    for i, form in enumerate(recent["form"]):
        if form not in FORM_TITLES:
            continue
        accession = recent["accessionNumber"][i]
        items = [EIGHT_K[c] for c in item_codes[i].split(",") if c in EIGHT_K]
        title = f"{FORM_TITLES[form]}: {', '.join(items)}" if items else FORM_TITLES[form]
        report = recent["reportDate"][i]
        out.append({
            "accession": accession, "form": form, "title": title[:300],
            "url": f"https://www.sec.gov/Archives/edgar/data/{cik}/{accession.replace('-', '')}/{recent['primaryDocument'][i]}",
            "filed_at": date.fromisoformat(recent["filingDate"][i]),
            "report_date": date.fromisoformat(report) if report else None,
        })
        if len(out) >= limit:
            break
    return out


def _units(facts: dict, tag: str) -> dict:
    taxonomy, name = ("ifrs-full", tag[5:]) if tag.startswith("ifrs:") else ("us-gaap", tag)
    return facts.get("facts", {}).get(taxonomy, {}).get(name, {}).get("units", {})


def _entries(facts: dict, tag: str, currency: str | None) -> tuple[str, list[dict]]:
    units = _units(facts, tag)
    for unit in units:
        if unit == "shares" or unit.split("/")[0] == currency:
            return unit, units[unit]
    return "", []  # never fall back to a convenience translation in another currency


def reporting_currency(facts: dict) -> str | None:
    """Currency of the most recent balance sheet."""
    candidates = [(max(r["end"] for r in rows), len(rows), unit)
                  for tag in ("Assets", "ifrs:Assets") for unit, rows in _units(facts, tag).items() if rows]
    return max(candidates)[2] if candidates else None


def parse_facts(facts: dict, since_year: int = 2015) -> list[Fact]:
    cik = int(facts["cik"])
    currency = reporting_currency(facts)
    out: dict[tuple[str, str, date], Fact] = {}
    fiscal_ends: set[date] = set()

    def put(metric, freq, end, value, unit, quality, tag, row):
        if end.year >= since_year:
            url = f"https://www.sec.gov/Archives/edgar/data/{cik}/{row['accn'].replace('-', '')}/"
            fact = Fact(metric, freq, end, float(value), unit, quality, tag, url, date.fromisoformat(row["filed"]))
            held = out.setdefault((metric, freq, end), fact)
            # Some issuers use one of these tags for a minor component; the total cannot be smaller.
            if tag in REVENUE_TOTALS and held.tag in REVENUE_TOTALS and tag != held.tag and fact.value > held.value:
                out[(metric, freq, end)] = fact

    for metric, tags in FLOWS.items():
        for tag in tags:
            unit, rows = _entries(facts, tag, currency)
            spans: dict[tuple[date, date], dict] = {}
            filed_annually: set[tuple[date, date]] = set()
            for r in rows:  # the latest filing wins, so restatements are honoured
                if "start" not in r:
                    continue
                key = (date.fromisoformat(r["start"]), date.fromisoformat(r["end"]))
                if r["form"].startswith(ANNUAL_FORMS):  # a later 8-K may recast the same year
                    filed_annually.add(key)
                if key not in spans or r["filed"] >= spans[key]["filed"]:
                    spans[key] = r
            for (start, end), r in spans.items():
                days = (end - start).days
                if 340 <= days <= 385:
                    put(metric, "annual", end, r["val"], unit, "reported", tag, r)
                    if (start, end) in filed_annually:
                        fiscal_ends.add(end)
                elif 75 <= days <= QUARTER_MAX:
                    put(metric, "quarter", end, r["val"], unit, "reported", tag, r)
            if metric in NOT_ADDITIVE:
                continue
            # Cash flows are filed year-to-date and Q4 is never filed alone:
            # derive the quarter as the difference of two cumulative periods.
            by_start: dict[date, list[date]] = {}
            for start, end in spans:
                by_start.setdefault(start, []).append(end)
            for start, ends in by_start.items():
                ends.sort()
                for prev, end in zip(ends, ends[1:]):
                    if 75 <= (end - prev).days <= QUARTER_MAX:
                        earlier, later = spans[(start, prev)], spans[(start, end)]
                        put(metric, "quarter", end, later["val"] - earlier["val"], unit, "derived", tag, later)

    # Trailing-twelve-month periods can appear in quarterly filings; keep fiscal years only.
    for key in [k for k in out if k[1] == "annual" and k[2] not in fiscal_ends]:
        del out[key]

    for metric, tags in STOCKS.items():
        for tag in tags:
            unit, rows = _entries(facts, tag, currency)
            latest: dict[date, dict] = {}
            for r in rows:
                end = date.fromisoformat(r["end"])
                if end not in latest or r["filed"] >= latest[end]["filed"]:
                    latest[end] = r
            for end, r in latest.items():
                put(metric, "quarter", end, r["val"], unit, "reported", tag, r)
                if end in fiscal_ends:
                    put(metric, "annual", end, r["val"], unit, "reported", tag, r)

    for freq, end in {(f, e) for (_, f, e) in out}:
        total, long, short, ocf, capex = (out.get((m, freq, end)) for m in (
            "debt_total", "debt_noncurrent", "debt_current", "operating_cash_flow", "capex"))
        parts = long.value + (short.value if short else 0) if long else None
        if long and (not total or parts > total.value):
            out[("total_debt", freq, end)] = Fact("total_debt", freq, end, parts, long.unit, "derived",
                                                  long.tag + (f" + {short.tag}" if short else ""),
                                                  long.source_url, long.filed_at)
        elif total:
            out[("total_debt", freq, end)] = Fact("total_debt", freq, end, total.value, total.unit, "reported",
                                                  total.tag, total.source_url, total.filed_at)
        if ocf and capex:
            out[("free_cash_flow", freq, end)] = Fact("free_cash_flow", freq, end, ocf.value - capex.value, ocf.unit,
                                                      "derived", "operating cash flow - capital expenditure",
                                                      ocf.source_url, ocf.filed_at)
    parts_only = {"debt_total", "debt_noncurrent", "debt_current"}
    return [f for (m, _, _), f in out.items() if m not in parts_only]
