"""Annual accounts: SYSCOHADA workbooks, published PDF reports, validation and privacy."""
import io

import pytest
from conftest import company_id
from openpyxl import Workbook
from reportlab.pdfgen import canvas

from app.services.statements import _amounts, _pick


def syscohada() -> bytes:
    wb = Workbook()
    actif = wb.active
    actif.title = "BILAN ACTIF"
    for r in (["Entreprise ADA SARL", None, None, None, None, "Exercice clos le 31/12/2025"],
              ["REF", "ACTIF", "Note", "EXERCICE AU 31/12/N", None, None, "EXERCICE AU 31/12/N-1"],
              [None, None, None, "BRUT", "AMORT et DEPREC.", "NET", "NET"],
              ["AZ", "TOTAL ACTIF IMMOBILISE", None, 90_000_000, 30_000_000, 60_000_000, 55_000_000],
              ["BK", "TOTAL ACTIF CIRCULANT", None, 52_000_000, 2_000_000, 50_000_000, 40_000_000],
              ["BT", "TOTAL TRESORERIE-ACTIF", None, 10_000_000, None, 10_000_000, 5_000_000],
              ["BZ", "TOTAL GENERAL", None, 152_000_000, 32_000_000, 120_000_000, 100_000_000]):
        actif.append(r)
    passif = wb.create_sheet("BILAN PASSIF")
    for r in (["REF", "PASSIF", "Note", "EXERCICE AU 31/12/N", "EXERCICE AU 31/12/N-1"],
              ["CP", "TOTAL CAPITAUX PROPRES ET RESSOURCES ASSIMILEES", None, 48_000_000, 40_000_000],
              ["DD", "TOTAL DETTES FINANCIERES ET RESSOURCES ASSIMILEES", None, 24_000_000, 25_000_000],
              ["DP", "TOTAL PASSIF CIRCULANT", None, 40_000_000, 30_000_000],
              ["DT", "TOTAL TRESORERIE-PASSIF", None, 8_000_000, 5_000_000],
              ["DZ", "TOTAL GENERAL", None, 120_000_000, 100_000_000]):
        passif.append(r)
    resultat = wb.create_sheet("COMPTE DE RESULTAT")
    for r in (["REF", "LIBELLES", None, "Note", "EXERCICE AU 31/12/N", "EXERCICE AU 31/12/N-1"],
              ["XB", "CHIFFRE D'AFFAIRES (A + B + C + D)", None, None, 200_000_000, 160_000_000],
              ["RK", "Charges de personnel", "-", 27, -30_000_000, -28_000_000],
              ["XE", "RESULTAT D'EXPLOITATION (XD+TJ+RL)", None, None, 20_000_000, 15_000_000],
              ["RM", "Frais financiers et charges assimilées", "-", 29, -2_000_000, -2_500_000],
              ["XI", "RESULTAT NET (XG+XH+RQ+RS)", None, None, 12_000_000, 9_000_000]):
        resultat.append(r)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def report(rows, title="Etats financiers au 31 décembre 2025 (en millions de FCFA)") -> bytes:
    out = io.BytesIO()
    c = canvas.Canvas(out)
    c.drawString(60, 800, "Rapport annuel. Mot du président.")
    c.showPage()
    c.drawString(60, 800, title)
    c.drawString(330, 780, "2025")
    c.drawString(450, 780, "2024")
    for i, (label, now, before) in enumerate(rows):
        c.drawString(60, 750 - i * 20, label)
        c.drawRightString(360, 750 - i * 20, now)
        c.drawRightString(480, 750 - i * 20, before)
    c.save()
    return out.getvalue()


SONATEL = [("Chiffre d'affaires", "1 776 402", "1 626 300"), ("Charges de personnel", "(150 200)", "(141 000)"), ("Résultat d'exploitation", "520 100", "498 700"),
           ("Résultat net", "393 700", "331 900"), ("Capitaux propres", "1 050 000", "980 000"), ("Total actif", "2 900 000", "2 700 000")]


def upload(client, org, name, data):
    r = client.post(f"/api/workspaces/{org}/documents", files={"file": (name, data)})
    assert r.status_code == 201, r.text
    return f"/api/workspaces/{org}/documents/{r.json()['id']}/statement"


def confirm(client, path, proposal, **extra):
    lines = {x["metric"]: {"current": x["current"], "previous": x["previous"]} for x in proposal["lines"]}
    return client.put(path, json={"period_end": proposal["period_end"], "unit": int(proposal["unit"]), "lines": lines, **extra})


def test_syscohada_workbook_is_recognised(ada, org):
    path = upload(ada, org, "etats-financiers.xlsx", syscohada())
    p = ada.get(path).json()
    got = {x["metric"]: (x["current"], x["previous"]) for x in p["lines"]}
    assert p["syscohada"] and p["period_end"] == "2025-12-31" and p["unit"] == 1
    assert got["assets"] == (120e6, 100e6) and got["liabilities_total"] == (120e6, 100e6)  # net amounts, not gross
    assert got["fixed_assets"] == (60e6, 55e6) and got["revenue"] == (200e6, 160e6) and got["staff_costs"] == (30e6, 28e6)
    assert ada.get(f"/api/workspaces/{org}/accounts").json()["years"] == []  # nothing is kept before confirmation
    assert confirm(ada, path, p).status_code == 200
    a = ada.get(f"/api/workspaces/{org}/accounts").json()
    assert [y["period_end"] for y in a["years"]] == ["2024-12-31", "2025-12-31"]
    ratios = {r["key"]: r["values"][1] for r in a["ratios"]}
    assert ratios["net_margin"] == pytest.approx(6) and ratios["autonomy"] == pytest.approx(40)
    assert ratios["working_capital"] == 12e6 and ratios["working_capital_need"] == 10e6 and ratios["net_treasury"] == 2e6


def test_published_report_shows_its_page_and_keeps_corrections(ada, org):
    sonatel = company_id("SNTS")
    path = upload(ada, org, "rapport.pdf", report(SONATEL))
    p = ada.get(path).json()
    got = {x["metric"]: x for x in p["lines"]}
    assert p["period_end"] == "2025-12-31" and p["unit"] == 1e6
    assert (got["revenue"]["current"], got["revenue"]["previous"]) == (1776402, 1626300) and got["revenue"]["where"] == "page 2"
    assert got["staff_costs"]["current"] == 150200 and got["assets"]["current"] == 2900000
    next(x for x in p["lines"] if x["metric"] == "net_income")["current"] = 394000
    assert confirm(ada, path, p, company_id=sonatel).status_code == 200
    lines = {x["metric"]: x["values"] for x in ada.get(f"/api/workspaces/{org}/accounts?company_id={sonatel}").json()["lines"]}
    assert lines["revenue"][1]["value"] == 1776402e6 and lines["revenue"][1]["reference"] == "page 2" and not lines["revenue"][1]["corrected"]
    assert lines["net_income"][1]["corrected"] and lines["net_income"][1]["reference"] == ""
    assert ada.get(f"/api/workspaces/{org}/accounts").json()["years"] == []  # not mixed with the workspace's own accounts
    assert ada.get(f"/api/companies/{sonatel}").json()["coverage"] == "directory"  # nothing published to everyone


def test_confirmed_accounts_stay_in_their_workspace(ada, org, make_user):
    path = upload(ada, org, "etats.xlsx", syscohada())
    p = ada.get(path).json()
    eve = make_user("eve@example.com", "Eve")
    assert eve.get(path).status_code == 404 and confirm(eve, path, p).status_code == 404
    assert eve.get(f"/api/workspaces/{org}/accounts").status_code == 404
    other = eve.post("/api/workspaces", json={"name": "Eve SA"}).json()["id"]
    assert confirm(eve, path.replace(org, other), p).status_code == 404
    confirm(ada, path, p, company_id=company_id("SNTS"))
    assert eve.get(f"/api/workspaces/{other}/accounts?company_id={company_id('SNTS')}").json()["years"] == []


def test_deleting_the_document_deletes_its_figures(ada, org):
    path = upload(ada, org, "etats.xlsx", syscohada())
    confirm(ada, path, ada.get(path).json())
    assert ada.delete(path.removesuffix("/statement")).status_code == 204
    assert ada.get(f"/api/workspaces/{org}/accounts").json()["years"] == []


def test_covered_companies_and_bad_input_are_refused(ada, org):
    path = upload(ada, org, "etats.xlsx", syscohada())
    p = ada.get(path).json()
    assert confirm(ada, path, p, company_id=company_id("NVDA")).status_code == 422
    assert confirm(ada, path, p, period_end="2099-12-31").status_code == 422
    assert ada.put(path, json={"period_end": "2025-12-31", "lines": {"nonsense": {"current": 1}}}).status_code == 422
    assert ada.put(path, json={"period_end": "2025-12-31", "lines": {}}).status_code == 422


@pytest.mark.parametrize("run,values", [
    ("1 776 402   1 626 300", [1776402, 1626300]), ("1 200 1 100", [1200, 1100]), ("123 456 789 98 765 432", [123456789, 98765432]),
    ("(1 250)   -", [-1250, None]), ("12,5  11,0", [12.5, 11.0])])
def test_printed_amounts(run, values):
    assert _amounts(run) == (values, False)


def test_columns_printed_too_close_are_flagged():
    assert _amounts("123 456 789 120 456 789") == ([123456789, 120456789], True)
    assert _pick([21, 5000, 4000], True) == (5000, 4000) and _pick([4000, 5000], False) == (5000, 4000)
