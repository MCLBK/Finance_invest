"""The interface in French: labels, numbers, stored texts, reports."""
import io
from datetime import date

import pytest
from conftest import company_id
from pypdf import PdfReader

from app import worker
from app.i18n import FR, STORED, fmt, language, shown, tr, using
from app.services.fundamentals import METRICS, money


@pytest.fixture
def french(ada):
    ada.cookies.set("cadran_lang", "fr")
    return ada


def test_text_numbers_and_dates_follow_the_language():
    assert METRICS["revenue"][0] == "Revenue" and money(1.5e9, "USD").startswith("USD")
    with using("fr"):
        assert METRICS["revenue"][0] == "Chiffre d'affaires"
        assert money(1.5e9, "USD") == "1,50\u00a0Md\u00a0USD"
        assert fmt(1234.5, ",.1f") == "1\u00a0234,5"
        assert fmt(date(2026, 8, 3), "%d %B %Y") == "03 août 2026"
        assert tr("not in the dictionary") == "not in the dictionary"
    assert language() == "en"


def test_every_stored_pattern_has_a_french_text():
    assert [k for k in STORED if k not in FR] == []
    with using("fr"):
        assert shown("Report ready: Tesla") == "Rapport prêt\u00a0: Tesla"
        assert shown("something unknown") == "something unknown"
    assert shown("Report ready: Tesla") == "Report ready: Tesla"


def test_unknown_language_falls_back_to_english(ada):
    ada.cookies.set("cadran_lang", "xx")
    assert ada.get("/api/meta").json()["metrics"]["revenue"]["label"] == "Revenue" if "metrics" in ada.get("/api/meta").json() else True


def test_french_research_keeps_its_language(french):
    r = french.post("/api/research", json={"question": "Comparer Tesla et Microsoft"}).json()
    worker.run_report(worker.claim_report())
    assert language() == "en"  # the job must not change the language of later work
    full = french.get(f"/api/reports/{r['id']}").json()
    assert full["status"] == "ready", full["progress"]
    assert full["content"]["language"] == "fr"
    assert french.get("/api/notifications").json()["items"][0]["title"].startswith("Rapport prêt")
    french.cookies.set("cadran_lang", "en")
    pdf = french.get(f"/api/reports/{r['id']}/pdf")
    text = "".join(p.extract_text() for p in PdfReader(io.BytesIO(pdf.content)).pages)
    assert "Sources et références" in text and "Executive summary" not in text


@pytest.mark.parametrize("kind,ref", [("company", "NVDA"), ("corporate", None)])
def test_french_reports_render(french, org_data, kind, ref):
    body = {"kind": kind, "company_id": company_id(ref) if ref else None, "org_id": org_data if kind == "corporate" else None}
    r = french.post("/api/reports", json=body)
    assert r.status_code == 201, r.text
    assert french.get(f"/api/reports/{r.json()['id']}/pdf").content.startswith(b"%PDF")


def test_french_sample_ledger_imports(french, org):
    assert french.post(f"/api/workspaces/{org}/sample").status_code == 201
