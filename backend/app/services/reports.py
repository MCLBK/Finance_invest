"""Company and corporate report builders, producing the shared document format."""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..i18n import filing_title, fmt, language, tr
from ..models import Company, Filing, Organization
from . import corporate, fundamentals
from .docformat import Sources, chart, claim, claims, comparison_table, fmt_ratio, table, text
from .fundamentals import METRICS, RATIOS, money

DISCLAIMER = "Research material, not investment advice. Past performance does not guarantee future returns."


def _doc(title, subtitle, period, sections, src, disclaimer=DISCLAIMER) -> dict:
    return {"title": title, "subtitle": subtitle, "period": period, "generated_on": date.today().isoformat(),
            "sections": [{"id": f"s{n}", "title": t, "blocks": b} for n, (t, b) in enumerate(sections, 1) if b],
            "sources": src.items, "disclaimer": tr(disclaimer), "language": language()}


def company_report(db: Session, c: Company) -> dict:
    if not c.snapshot:
        raise ValueError(tr("No financial statements are connected for this company."))
    src, s = Sources(), c.snapshot
    i, cur, r, v = src.company(c), s["currency"], s["ratios"], s["values"]
    annual = fundamentals.load(db, c.id, "annual")
    years = list(annual["revenue"])[-5:]
    risks = fundamentals.risk_indicators(c)
    peers = [p for p in db.scalars(select(Company).where(Company.sector == c.sector, Company.id != c.id, Company.coverage == c.coverage)) if p.snapshot]
    peers.sort(key=lambda p: -p.snapshot["values"].get("revenue", 0))

    head = [claim("fact" if s["basis"] == "Fiscal year" else "calculation",
                  tr("{0} reported revenue of {1} and net income of {2} ({3} to {4}).",
                          c.name, money(v.get("revenue"), cur), money(v.get("net_income"), cur), tr(s["basis"]).lower(), s["period_end"]), i)]
    if "revenue_growth" in r:
        head.append(claim("calculation", tr("Revenue changed by {0:+.1f}% on the same period a year earlier.", r["revenue_growth"]), i))
    if "operating_margin" in r:
        head.append(claim("calculation", tr("The operating margin was {0:.1f}%.", r["operating_margin"]), i))
    head.append(claim("calculation", tr("{0} of the platform's risk thresholds are crossed", len(risks))
                      + (f": {', '.join(x['title'].lower() for x in risks)}." if risks else "."), i))

    rows = [[METRICS[m][0], *(money(annual[m][y].value, annual[m][y].unit.replace("/shares", "") if m != "diluted_shares" else "")
                              if m != "eps_diluted" else fmt(annual[m][y].value, ",.2f") for y in years)]
            for m in ("revenue", "gross_profit", "operating_income", "net_income", "eps_diluted", "operating_cash_flow", "free_cash_flow", "total_debt")
            if all(y in annual[m] for y in years)]
    charts = [chart(tr("Revenue and net income"), "bar", tr("{0} bn", cur), [
        {"name": METRICS[m][0], "points": [[tr("FY{0}", str(y.year)), round(annual[m][y].value / 1e9, 2)] for y in years if y in annual[m]]}
        for m in ("revenue", "net_income")], i)] if years else []
    filings = db.scalars(select(Filing).where(Filing.company_id == c.id).order_by(Filing.filed_at.desc()).limit(8))
    next_steps = [claim("interpretation", tr("Examine the cause of: {0} ({1}).", x["title"].lower(), x["rule"].lower()), i) for x in risks[:3]]
    next_steps.append(claim("interpretation", tr("Assess valuation at the current market price before drawing an investment conclusion."), i))
    return _doc(f"{c.name} ({c.ticker})", tr("Company analysis"), tr("{0} to {1}", tr(s["basis"]), s["period_end"]), [
        (tr("Executive summary"), [claims(*head)]),
        (tr("Company"), [text(tr(c.description))] * bool(c.description) + [table(tr("Identity"), [tr("Item"), tr("Detail")], [
            [tr("Exchange"), c.exchange], [tr("Sector"), tr(c.sector)], [tr("Industry"), tr(c.industry)], [tr("Headquarters"), c.headquarters or tr("n/a")]], i)]),
        (tr("Financial performance"), charts + ([table(tr("Five-year summary"), [tr("Measure"), *(tr("FY{0}", str(y.year)) for y in years)], rows, i)] if rows else [])),
        (tr("Financial ratios"), [table(tr("Latest ratios"), [tr("Ratio"), tr("Value"), tr("Meaning")], [[RATIOS[k][0], fmt_ratio(k, x), RATIOS[k][2]] for k, x in r.items()], i)]),
        (tr("Competitive position"), [comparison_table([c, *peers[:3]], src)] if peers else []),
        (tr("Risks"), [claims(*(claim("calculation", tr("{0}. {1} Rule: {2}.", x["title"], x["detail"], x["rule"].lower()), i) for x in risks))] if risks else
         [claims(claim("calculation", tr("No risk threshold is crossed. This does not mean the company is free of risk."), i))]),
        (tr("Recent filings"), [table(tr("Filings"), [tr("Filing"), tr("Form"), tr("Filed")], [[filing_title(f.title), f.form, f.filed_at.isoformat()] for f in filings], i)]
         if c.coverage == "full" else []),
        (tr("Conclusions and next steps"), [claims(*next_steps)]),
        (tr("Methodology"), [text(tr("Figures come from the source listed below. Trailing figures add the last four reported quarters. A "
                                 "fourth quarter is the full year less the first nine months. Ratios use the balance sheet at the end "
                                 "of the period."))]),
    ], src)


def corporate_report(db: Session, org: Organization) -> dict:
    l = corporate.Ledger(db, org)
    o = corporate.overview(l)
    if not o["has_data"]:
        raise ValueError(tr("Import financial data into this workspace first."))
    src = Sources()
    i = src.add(org.name, tr("Imported financial records"), "", o["to"], "private")
    m = lambda x: money(x, org.currency)  # noqa: E731
    t, p = o["trailing"], o["prior"]
    head = [claim("calculation", tr("Over the last {0} months, revenue was {1}, operating income {2} and net income {3}.",
            t["months"], m(t["revenue"]), m(t["operating_income"]), m(t["net_income"])), i)]
    if p and p["revenue"]:
        head.append(claim("calculation", tr("Revenue changed by {0:+.1f}% on the previous 12 months.", (t["revenue"] / p["revenue"] - 1) * 100), i))
    if o["cash"]:
        head.append(claim("fact", tr("Cash stood at {0} at the end of {1}.", m(o["cash"][-1]["value"]), o["cash"][-1]["month"][:7]), i))
    keys = [("revenue", tr("Revenue")), ("cost_of_sales", tr("Cost of sales")), ("gross_profit", tr("Gross profit")), ("operating_expense", tr("Operating expenses")),
            ("operating_income", tr("Operating income")), ("net_income", tr("Net income"))]
    q = o["quarters"][-4:]
    acts, budget, odd, fc = corporate.activities(l), corporate.budget_execution(l), corporate.anomalies(l), corporate.forecast(l)
    var = corporate.variance(l, "operating_expense")
    recs = []
    if acts["rows"]:
        low = min(acts["rows"], key=lambda r: r["margin"] if r["margin"] is not None else 999)
        recs.append(claim("interpretation", tr("Review pricing and direct costs of {0}, the activity with the lowest margin ({1}%).", low["name"], low["margin"]), i))
    if var and var["change"] > 0 and var["drivers"]:
        recs.append(claim("interpretation", tr("Check {0}, the main driver of the last increase in operating expenses.", var["drivers"][0]["name"]), i))
    if odd:
        recs.append(claim("interpretation", tr("Confirm the {0} entry of {1}, which is far from its usual level.", odd[0]["account"], odd[0]["month"][:7]), i))
    return _doc(org.name, tr("Financial performance report"), tr("{0} to {1}", o["from"][:7], o["to"][:7]), [
        (tr("Executive summary"), [claims(*head)]),
        (tr("Performance"), [chart(tr("Monthly revenue and net income"), "line", org.currency, [
            {"name": n, "points": [[x["month"], x[k]] for x in o["monthly"]]} for k, n in (keys[0], keys[5])], i)]
         + ([table(tr("Last complete quarters"), [tr("Measure"), *(x["label"] for x in q)], [[n, *(m(x[k]) for x in q)] for k, n in keys], i)] if q else [])),
        (tr("Change in operating expenses"), [table(tr("{0} to {1}", var["from"], var["to"]), [tr("Account"), var["from"], var["to"], tr("Change")],
                                                [[d["name"], m(d["before"]), m(d["after"]), m(d["change"])] for d in var["drivers"][:8]], i)] if var else []),
        (tr("Contribution by activity"), [table(tr("Last 12 months"), [tr("Activity"), tr("Revenue"), tr("Contribution"), tr("Margin")],
                                            [[r["name"], m(r["revenue"]), m(r["contribution"]), tr("{0}%", r["margin"])] for r in acts["rows"]], i,
                                            note=tr("Shared costs of {0} are not allocated.", m(acts["shared_costs"])))] if acts["rows"] else []),
        (tr("Budget execution"), [table(tr("{0} to {1}", budget["from"][:7], budget["to"][:7]), [tr("Measure"), tr("Actual"), tr("Budget"), tr("Execution")],
                                    [[r["label"], m(r["actual"]), m(r["budget"]), tr("{0}%", r["execution"]) if r["execution"] is not None else tr("n/a")]
                                     for r in budget["rows"]], i)] if budget else []),
        (tr("Unusual entries"), [table(tr("Months far from an account's median"), [tr("Account"), tr("Month"), tr("Amount"), tr("Typical")],
                                   [[a["account"], a["month"][:7], m(a["amount"]), m(a["typical"])] for a in odd[:8]], i)] if odd else []),
        (tr("Outlook"), [claims(claim("projection", tr("If the recent trend continues, monthly revenue would reach {0} in {1} (range {2} to {3}).",
                m(fc["series"]["revenue"][-1]["value"]), fc["series"]["revenue"][-1]["month"][:7], m(fc["series"]["revenue"][-1]["low"]),
                m(fc["series"]["revenue"][-1]["high"])), i), *(claim("gap", a) for a in fc["assumptions"]))] if fc else []),
        (tr("Recommendations"), [claims(*recs)] if recs else []),
        (tr("Methodology"), [text(tr("Figures are calculated from records imported into the workspace and have not been audited. "
                                 "Contribution is revenue less costs recorded against an activity. Unusual entries use a modified "
                                 "z-score above 3.5."))]),
    ], src, tr("Prepared from unaudited internal records. Confidential."))
