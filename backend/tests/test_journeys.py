"""End-to-end journeys through the API."""
import io

import pytest
from conftest import company_id
from openpyxl import Workbook
from pypdf import PdfReader

from app import worker
from app.services import documents, research


def ask(client, question, **ctx):
    r = client.post("/api/copilot", json={"question": question, **ctx})
    assert r.status_code == 200, r.text
    return r.json()


def test_research_to_pdf(ada):
    r = ada.post("/api/research", json={"question": "Compare Tesla and Microsoft"}).json()
    worker.run_report(worker.claim_report())
    full = ada.get(f"/api/reports/{r['id']}").json()
    assert full["status"] == "ready", full["progress"]
    ids = {s["id"] for s in full["content"]["sources"]}
    items = [i for s in full["content"]["sections"] for b in s["blocks"] if b["type"] == "claims" for i in b["items"]]
    assert items and all(set(i["sources"]) <= ids for i in items)
    assert all(i["sources"] for i in items if i["kind"] in ("fact", "calculation"))
    assert "fictional" not in str(full["content"])
    pdf = ada.get(f"/api/reports/{r['id']}/pdf")
    assert pdf.headers["content-type"] == "application/pdf"
    text = "".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
    assert "Executive summary" in text and "Sources and references" in text and "Page 3" in text
    assert ada.get("/api/notifications").json()["unread"] == 1


def test_research_admits_when_it_has_no_evidence(ada):
    r = ada.post("/api/research", json={"question": "The market for antique teapots"}).json()
    worker.run_report(worker.claim_report())
    full = ada.get(f"/api/reports/{r['id']}").json()
    assert full["status"] == "failed" and "connected sources" in full["progress"]


def test_generated_claims_cannot_cite_unknown_sources():
    out = research.accept_claims([{"kind": "fact", "text": "a", "sources": [99]}, {"kind": "fact", "text": "b", "sources": [1, 99]},
                                  {"kind": "projection", "text": "c", "sources": []}], {1})
    assert [c["kind"] for c in out] == ["gap", "fact", "projection"] and out[1]["sources"] == [1]


@pytest.mark.parametrize("kind,ref", [("company", "NVDA"), ("company", "DEMO-SOL"), ("corporate", None)])
def test_reports_render(ada, org_data, kind, ref):
    body = {"kind": kind, "company_id": company_id(ref) if ref else None, "org_id": org_data if kind == "corporate" else None}
    r = ada.post("/api/reports", json=body)
    assert r.status_code == 201, r.text
    assert ada.get(f"/api/reports/{r.json()['id']}/pdf").content.startswith(b"%PDF")


def test_copilot_public_questions(ada):
    a = ask(ada, "Compare NVIDIA and Microsoft based on their latest available financial results.")
    assert a["evidence"]["blocks"][0]["columns"] == ["Measure", "NVDA", "MSFT"] and len(a["evidence"]["sources"]) == 2
    a = ask(ada, "What are the financial risks of Tesla?")
    assert "Loss-making" in str(a["evidence"]["blocks"])
    a = ask(ada, "What is inflation in Benin and Nigeria?")
    assert [r[0] for r in a["evidence"]["blocks"][0]["rows"]] == ["Benin", "Nigeria"]
    a = ask(ada, "What is the price of happiness?")
    assert not a["evidence"]["sources"] and a["evidence"]["missing"]


def test_copilot_answers_from_workspace_data(ada, org_data):
    for question, expected in (("Why did our operating expenses increase this quarter?", "Drivers of the change"),
                               ("Compare our revenue over the last three quarters.", "Quarterly performance"),
                               ("Which business activities contribute most to our profitability?", "Contribution by activity"),
                               ("What happens to our cash position if revenue decreases by 10%?", "Projected cash")):
        a = ask(ada, question, org_id=org_data)
        assert expected in str(a["evidence"]["blocks"]), question
        assert a["evidence"]["sources"][0]["quality"] == "private"
    assert "Revenue -10%" in str(a["evidence"]["blocks"]) and a["evidence"]["assumptions"]
    # Without a workspace the same question reaches no private data.
    a = ask(ada, "Compare our revenue over the last three quarters.")
    assert not a["evidence"]["sources"]


def test_import_flow_with_french_workbook(ada, org):
    wb = Workbook()
    wb.active.append(["Mois", "Catégorie", "Compte", "Montant"])
    for m in range(1, 7):
        wb.active.append([f"2025-{m:02d}", "Ventes", "Produits", "1 250 000,50"])
        wb.active.append([f"2025-{m:02d}", "Charges", "Salaires", -400000])
    buf = io.BytesIO()
    wb.save(buf)
    base = f"/api/workspaces/{org}/documents"
    d = ada.post(base, files={"file": ("bilan.xlsx", buf.getvalue())}).json()
    p = ada.get(f"{base}/{d['id']}/preview").json()
    assert p["mapping"]["period"] == 0 and p["mapping"]["amount"] == 3
    assert ada.post(f"{base}/{d['id']}/import", json={"mapping": p["mapping"]}).json()["rows"] == 12
    a = ada.get(f"/api/workspaces/{org}/analysis").json()
    assert a["quarters"][0]["revenue"] == 3750001.5 and a["quarters"][0]["operating_expense"] == 1200000
    # The same figures from a second file would be counted twice.
    wb.active.append(["2025-07", "Ventes", "Produits", 1])
    buf = io.BytesIO()
    wb.save(buf)
    d2 = ada.post(base, files={"file": ("copie.xlsx", buf.getvalue())}).json()
    r = ada.post(f"{base}/{d2['id']}/import", json={"mapping": p["mapping"]})
    assert r.status_code == 422 and "counted twice" in r.json()["detail"]
    assert ada.delete(f"{base}/{d['id']}").status_code == 204
    assert not ada.get(f"/api/workspaces/{org}/analysis").json()["has_data"]


def test_invalid_rows_import_nothing(ada, org):
    base = f"/api/workspaces/{org}/documents"
    data = b"Period,Category,Account,Amount\n2026-01,Revenue,Sales,100\n2026-02,Mystery,Sales,abc\n"
    d = ada.post(base, files={"file": ("a.csv", data)}).json()
    r = ada.post(f"{base}/{d['id']}/import", json={"mapping": {"period": 0, "category": 1, "account": 2, "amount": 3}})
    assert r.status_code == 422 and "Row 3" in r.json()["detail"]
    assert not ada.get(f"/api/workspaces/{org}/analysis").json()["has_data"]


@pytest.mark.parametrize("raw,value", [("1,234.50", 1234.5), ("1.234,50", 1234.5), ("1 234,5", 1234.5), ("(200)", -200), ("1,234", 1234), ("3,5", 3.5), (7, 7)])
def test_amount_formats(raw, value):
    assert documents.parse_amount(raw) == value


def test_pdf_documents_are_searchable(ada, org):
    from reportlab.pdfgen import canvas
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 700, "The lease agreement for the Cotonou warehouse ends on 30 June 2028.")
    c.save()
    d = ada.post(f"/api/workspaces/{org}/documents", files={"file": ("lease.pdf", buf.getvalue())}).json()
    assert d["status"] == "indexed"
    a = ask(ada, "When does our warehouse lease end?", org_id=org)
    assert "30 June 2028" in str(a["evidence"]["blocks"]) and a["evidence"]["sources"][0]["title"] == "lease.pdf, page 1"


def test_alerts_trigger_once(ada):
    demo = company_id("DEMO-HTL")
    r = ada.post("/api/alerts", json={"kind": "price", "company_id": demo, "op": "above", "value": 0.01}).json()
    assert r["triggered"] == 1
    from app.db import SessionLocal
    from app.services import alerts
    with SessionLocal() as db:
        assert alerts.run(db) == 0
    assert "simulated" in ada.get("/api/notifications").json()["items"][0]["title"]
    assert ada.post("/api/alerts", json={"kind": "price", "company_id": company_id("NVDA"), "op": "above", "value": 1}).status_code == 422
    assert ada.post("/api/alerts", json={"kind": "indicator", "area": "NGA", "indicator": "inflation", "op": "above", "value": 20}).json()["triggered"] == 1


def test_portfolio_valuation(ada):
    p = ada.post("/api/portfolios", json={"name": "Core"}).json()
    url = f"/api/portfolios/{p['id']}/positions"
    v = ada.post(url, json={"company_id": company_id("NVDA"), "quantity": 10, "cost_price": 100, "opened_on": "2025-01-02"}).json()
    assert v["value"] == 0 and "no usable price" in v["notes"][0]
    v = ada.patch(f"{url}/{v['positions'][0]['id']}", json={"manual_price": 150}).json()
    assert (v["value"], v["gain"], v["positions"][0]["price_basis"]) == (1500, 500, "entered")
    v = ada.post(url, json={"company_id": company_id("MSFT"), "quantity": 1, "cost_price": 100, "manual_price": 200, "currency": "EUR", "opened_on": "2025-01-02"}).json()
    assert v["value"] == pytest.approx(1500 + 220)


def test_screener_and_overview(ada):
    r = ada.get("/api/companies", params={"min_growth": 10, "profitable": True, "coverage": "full", "sort": "revenue_growth"}).json()
    assert [c["ticker"] for c in r["items"]] == ["NVDA", "MSFT"]
    assert ada.get("/api/companies", params={"q": "tesla"}).json()["items"][0]["ticker"] == "TSLA"
    ada.put(f"/api/watchlist/{company_id('TSLA')}")
    o = ada.get("/api/overview").json()
    assert o["watchlist"][0]["ticker"] == "TSLA" and any("CFA" in b["text"] for b in o["brief"])
    for path in ("/api/status", "/api/economy/meta", "/api/economy/table", "/api/economy/news", "/api/economy/news/1", "/api/companies/facets",
                 f"/api/companies/{company_id('NVDA')}", f"/api/companies/{company_id('NVDA')}/financials", f"/api/companies/{company_id('DEMO-SOL')}/prices",
                 "/api/search?q=inflation", f"/api/compare?ids={company_id('NVDA')}&ids={company_id('TSLA')}"):
        assert ada.get(path).status_code == 200, path


def test_amounts_are_ranked_in_one_currency():
    from app.services import fx

    rates = {"EUR": 1.0, "USD": 1.1, "JPY": 165.0}
    assert fx.convert(48_000, "JPY", "USD", rates) == pytest.approx(320)
    assert fx.convert(5, "USD", "USD", {}) == 5
    assert fx.convert(5, "TWD", "USD", rates) is None
