"""Company and corporate report builders, producing the shared document format."""
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import Company, Filing, Organization
from . import corporate, fundamentals
from .docformat import Sources, chart, claim, claims, comparison_table, fmt_ratio, table, text
from .fundamentals import METRICS, RATIOS, money

DISCLAIMER = "Research material, not investment advice. Past performance does not guarantee future returns."


def _doc(title, subtitle, period, sections, src, disclaimer=DISCLAIMER) -> dict:
    return {"title": title, "subtitle": subtitle, "period": period, "generated_on": date.today().isoformat(),
            "sections": [{"id": f"s{n}", "title": t, "blocks": b} for n, (t, b) in enumerate(sections, 1) if b],
            "sources": src.items, "disclaimer": disclaimer}


def company_report(db: Session, c: Company) -> dict:
    if not c.snapshot:
        raise ValueError("No financial statements are connected for this company.")
    src, s = Sources(), c.snapshot
    i, cur, r, v = src.company(c), s["currency"], s["ratios"], s["values"]
    annual = fundamentals.load(db, c.id, "annual")
    years = list(annual["revenue"])[-5:]
    risks = fundamentals.risk_indicators(c)
    peers = [p for p in db.scalars(select(Company).where(Company.sector == c.sector, Company.id != c.id, Company.coverage == c.coverage)) if p.snapshot]
    peers.sort(key=lambda p: -p.snapshot["values"].get("revenue", 0))

    head = [claim("fact" if s["basis"] == "Fiscal year" else "calculation",
                  f"{c.name} reported revenue of {money(v.get('revenue'), cur)} and net income of {money(v.get('net_income'), cur)} "
                  f"({s['basis'].lower()} to {s['period_end']}).", i)]
    if "revenue_growth" in r:
        head.append(claim("calculation", f"Revenue changed by {r['revenue_growth']:+.1f}% on the same period a year earlier.", i))
    if "operating_margin" in r:
        head.append(claim("calculation", f"The operating margin was {r['operating_margin']:.1f}%.", i))
    head.append(claim("calculation", f"{len(risks)} of the platform's risk thresholds are crossed"
                      + (f": {', '.join(x['title'].lower() for x in risks)}." if risks else "."), i))

    rows = [[METRICS[m][0], *(money(annual[m][y].value, annual[m][y].unit.replace("/shares", "") if m != "diluted_shares" else "")
                              if m != "eps_diluted" else f"{annual[m][y].value:,.2f}" for y in years)]
            for m in ("revenue", "gross_profit", "operating_income", "net_income", "eps_diluted", "operating_cash_flow", "free_cash_flow", "total_debt")
            if all(y in annual[m] for y in years)]
    charts = [chart("Revenue and net income", "bar", f"{cur} bn", [
        {"name": METRICS[m][0], "points": [[f"FY{y.year}", round(annual[m][y].value / 1e9, 2)] for y in years if y in annual[m]]}
        for m in ("revenue", "net_income")], i)] if years else []
    filings = db.scalars(select(Filing).where(Filing.company_id == c.id).order_by(Filing.filed_at.desc()).limit(8))
    next_steps = [claim("interpretation", f"Examine the cause of: {x['title'].lower()} ({x['rule'].lower()}).", i) for x in risks[:3]]
    next_steps.append(claim("interpretation", "Assess valuation at the current market price before drawing an investment conclusion.", i))
    return _doc(f"{c.name} ({c.ticker})", "Company analysis", f"{s['basis']} to {s['period_end']}", [
        ("Executive summary", [claims(*head)]),
        ("Company", [text(c.description)] * bool(c.description) + [table("Identity", ["Item", "Detail"], [
            ["Exchange", c.exchange], ["Sector", c.sector], ["Industry", c.industry], ["Headquarters", c.headquarters or "n/a"]], i)]),
        ("Financial performance", charts + ([table("Five-year summary", ["Measure", *(f"FY{y.year}" for y in years)], rows, i)] if rows else [])),
        ("Financial ratios", [table("Latest ratios", ["Ratio", "Value", "Meaning"], [[RATIOS[k][0], fmt_ratio(k, x), RATIOS[k][2]] for k, x in r.items()], i)]),
        ("Competitive position", [comparison_table([c, *peers[:3]], src)] if peers else []),
        ("Risks", [claims(*(claim("calculation", f"{x['title']}. {x['detail']} Rule: {x['rule'].lower()}.", i) for x in risks))] if risks else
         [claims(claim("calculation", "No risk threshold is crossed. This does not mean the company is free of risk.", i))]),
        ("Recent filings", [table("Filings", ["Filing", "Form", "Filed"], [[f.title, f.form, f.filed_at.isoformat()] for f in filings], i)]
         if c.coverage == "full" else []),
        ("Conclusions and next steps", [claims(*next_steps)]),
        ("Methodology", [text("Figures come from the source listed below. Trailing figures add the last four reported quarters. A fourth quarter "
                              "is the full year less the first nine months. Ratios use the balance sheet at the end of the period.")]),
    ], src)


def corporate_report(db: Session, org: Organization) -> dict:
    l = corporate.Ledger(db, org)
    o = corporate.overview(l)
    if not o["has_data"]:
        raise ValueError("Import financial data into this workspace first.")
    src = Sources()
    i = src.add(org.name, "Imported financial records", "", o["to"], "private")
    m = lambda x: money(x, org.currency)  # noqa: E731
    t, p = o["trailing"], o["prior"]
    head = [claim("calculation", f"Over the last {t['months']} months, revenue was {m(t['revenue'])}, operating income {m(t['operating_income'])} "
                  f"and net income {m(t['net_income'])}.", i)]
    if p and p["revenue"]:
        head.append(claim("calculation", f"Revenue changed by {(t['revenue'] / p['revenue'] - 1) * 100:+.1f}% on the previous 12 months.", i))
    if o["cash"]:
        head.append(claim("fact", f"Cash stood at {m(o['cash'][-1]['value'])} at the end of {o['cash'][-1]['month'][:7]}.", i))
    keys = [("revenue", "Revenue"), ("cost_of_sales", "Cost of sales"), ("gross_profit", "Gross profit"), ("operating_expense", "Operating expenses"),
            ("operating_income", "Operating income"), ("net_income", "Net income")]
    q = o["quarters"][-4:]
    acts, budget, odd, fc = corporate.activities(l), corporate.budget_execution(l), corporate.anomalies(l), corporate.forecast(l)
    var = corporate.variance(l, "operating_expense")
    recs = []
    if acts["rows"]:
        low = min(acts["rows"], key=lambda r: r["margin"] if r["margin"] is not None else 999)
        recs.append(claim("interpretation", f"Review pricing and direct costs of {low['name']}, the activity with the lowest margin ({low['margin']}%).", i))
    if var and var["change"] > 0 and var["drivers"]:
        recs.append(claim("interpretation", f"Check {var['drivers'][0]['name']}, the main driver of the last increase in operating expenses.", i))
    if odd:
        recs.append(claim("interpretation", f"Confirm the {odd[0]['account']} entry of {odd[0]['month'][:7]}, which is far from its usual level.", i))
    return _doc(org.name, "Financial performance report", f"{o['from'][:7]} to {o['to'][:7]}", [
        ("Executive summary", [claims(*head)]),
        ("Performance", [chart("Monthly revenue and net income", "line", org.currency, [
            {"name": n, "points": [[x["month"], x[k]] for x in o["monthly"]]} for k, n in (keys[0], keys[5])], i)]
         + ([table("Last complete quarters", ["Measure", *(x["label"] for x in q)], [[n, *(m(x[k]) for x in q)] for k, n in keys], i)] if q else [])),
        ("Change in operating expenses", [table(f"{var['from']} to {var['to']}", ["Account", var["from"], var["to"], "Change"],
                                                [[d["name"], m(d["before"]), m(d["after"]), m(d["change"])] for d in var["drivers"][:8]], i)] if var else []),
        ("Contribution by activity", [table("Last 12 months", ["Activity", "Revenue", "Contribution", "Margin"],
                                            [[r["name"], m(r["revenue"]), m(r["contribution"]), f"{r['margin']}%"] for r in acts["rows"]], i,
                                            note=f"Shared costs of {m(acts['shared_costs'])} are not allocated.")] if acts["rows"] else []),
        ("Budget execution", [table(f"{budget['from'][:7]} to {budget['to'][:7]}", ["Measure", "Actual", "Budget", "Execution"],
                                    [[r["label"], m(r["actual"]), m(r["budget"]), f"{r['execution']}%" if r["execution"] is not None else "n/a"]
                                     for r in budget["rows"]], i)] if budget else []),
        ("Unusual entries", [table("Months far from an account's median", ["Account", "Month", "Amount", "Typical"],
                                   [[a["account"], a["month"][:7], m(a["amount"]), m(a["typical"])] for a in odd[:8]], i)] if odd else []),
        ("Outlook", [claims(claim("projection", f"If the recent trend continues, monthly revenue would reach {m(fc['series']['revenue'][-1]['value'])} "
                                  f"in {fc['series']['revenue'][-1]['month'][:7]} (range {m(fc['series']['revenue'][-1]['low'])} to "
                                  f"{m(fc['series']['revenue'][-1]['high'])}).", i), *(claim("gap", a) for a in fc["assumptions"]))] if fc else []),
        ("Recommendations", [claims(*recs)] if recs else []),
        ("Methodology", [text("Figures are calculated from records imported into the workspace and have not been audited. Contribution is revenue less costs "
                              "recorded against an activity. Unusual entries use a modified z-score above 3.5.")]),
    ], src, "Prepared from unaudited internal records. Confidential.")
