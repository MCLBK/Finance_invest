"""Annual accounts read from published reports and SYSCOHADA statements.

`extract` only proposes figures, each with the line and page it was read from. Nothing is
kept until a person confirms them, and they stay private to the workspace that did so.
"""
import csv
import io
import re
from collections import OrderedDict
from copy import deepcopy
from dataclasses import dataclass
from datetime import date, datetime

from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..i18n import language, tr
from ..models import AnnualFigure, Company, Document, DocumentChunk, utcnow
from .documents import UploadError, parse_amount, read
from .lookup import fold


@dataclass(frozen=True)
class Line:
    label: str
    code: str      # reference in the SYSCOHADA statements (revised 2017)
    pattern: str   # wording in reports that carry no reference, accents removed
    group: str     # income | assets | liabilities | cash_flow
    cost: bool = False


LINES = {
    "revenue": Line("Revenue", "XB", r"chiffre d.affaires|(total )?produit net bancaire|net banking income|(total )?revenues?\b", "income"),
    "value_added": Line("Value added", "XC", r"valeur ajoutee", "income"),
    "staff_costs": Line("Staff costs", "RK", r"(charges|frais) de personnel|staff costs", "income", True),
    "ebitda": Line("Gross operating surplus", "XD", r"excedent brut d.exploitation|resultat brut d.exploitation|ebitda", "income"),
    "operating_income": Line("Operating result", "XE", r"resultat d.exploitation|operating (income|profit)", "income"),
    "interest_expense": Line("Financial charges", "RM", r"frais financiers", "income", True),
    "tax": Line("Income tax", "RS", r"impots? sur (le|les) (resultats?|benefices?|societes)|income tax", "income", True),
    "net_income": Line("Net income", "XI", r"resultat net|benefice net|net (income|profit)", "income"),
    "fixed_assets": Line("Fixed assets", "AZ", r"total actif immobilise|total de l.actif immobilise", "assets"),
    "current_assets": Line("Current assets", "BK", r"total actif circulant|total de l.actif circulant", "assets"),
    "cash": Line("Cash and bank balances", "BT", r"total tresorerie ?- ?actif|tresorerie ?- ?actif", "assets"),
    "assets": Line("Total assets", "BZ", r"total (general|du bilan|bilan|assets|(de l.)?actif)(?! (immobilise|circulant))", "assets"),
    "equity": Line("Shareholders' equity", "CP", r"(total )?(des )?capitaux propres(?! et)|total equity", "liabilities"),
    "financial_debt": Line("Financial debt and similar", "DD", r"total dettes financieres|(emprunts et )?dettes financieres", "liabilities"),
    "current_liabilities": Line("Operating liabilities", "DP", r"total passif circulant", "liabilities"),
    "bank_overdrafts": Line("Short-term bank debt", "DT", r"total tresorerie ?- ?passif|tresorerie ?- ?passif", "liabilities"),
    "liabilities_total": Line("Total equity and liabilities", "DZ", r"total (du |de l.)?passif(?! circulant)", "liabilities"),
    "operating_cash_flow": Line("Operating cash flow", "ZB", r"flux (net )?de tresorerie (provenant )?des activites operationnelles", "cash_flow"),
}
_BY_CODE = {line.code: key for key, line in LINES.items()}
_CODES = "|".join(_BY_CODE)
_LABEL = {k: re.compile(rf"(?:\d+[.)]\s*)?(?:{line.pattern})") for k, line in LINES.items()}
_MONTHS = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split()
_UNITS = ((1e9, r"en milliards"), (1e6, r"en millions|\bmfcfa\b|\bm fcfa\b|\bmxof\b|millions (de )?(f ?cfa|xof)"),
          (1e3, r"en milliers|\bkfcfa\b|\bk fcfa\b|milliers (de )?(f ?cfa|xof)"))
_MAX_PAGES = 10
_recent: OrderedDict[tuple[str, str], dict] = OrderedDict()  # last readings, so confirming does not read the file again


@dataclass
class Found:
    metric: str
    current: float | None
    previous: float | None
    where: str
    text: str
    doubt: bool
    rank: int


def _metric(label: str, code: str) -> tuple[str | None, int]:
    if code in _BY_CODE:
        return _BY_CODE[code], 0
    text = re.sub(r"\s+", " ", fold(label)).strip(" .:-*")
    for key, rx in _LABEL.items():
        if m := rx.match(text):
            return key, 1 if m.end() == len(text) else 2
    return None, 9


def _amounts(run: str) -> tuple[list[float | None], bool]:
    """Splits a run of printed amounts. Columns are two spaces apart; groups of thousands, one."""
    out: list[float | None] = []
    doubt = False
    for column in re.split(r"\s{2,}", run.strip()):
        if re.fullmatch(r"[-–—−]", column):
            out.append(None)
            continue
        pieces: list[list[str]] = []
        for part in column.replace("−", "-").replace("–", "-").split(" "):
            grouped = re.fullmatch(r"\d{3}\)?(,\d+)?", part) and pieces and re.fullmatch(r"[(-]?\d{1,3}", pieces[-1][0])
            if grouped:
                pieces[-1].append(part)
            elif part in ("-", ""):
                continue
            else:
                pieces.append([part])
        if len(pieces) == 1 and len(pieces[0]) in (6, 8, 10):  # "123 456 789 120 456 789": two amounts printed too close
            half = len(pieces[0]) // 2
            pieces, doubt = [pieces[0][:half], pieces[0][half:]], True
        for p in pieces:
            try:
                out.append(parse_amount("".join(p)))
            except ValueError:
                doubt = True
    return out, doubt


def _pick(values: list[float | None], newest_first: bool) -> tuple[float | None, float | None]:
    """Last two columns: earlier ones are note numbers, gross amounts and depreciation."""
    while len(values) > 1 and values[0] is not None and 0 <= values[0] < 100 and float(values[0]).is_integer() and any(abs(v or 0) >= 100 for v in values[1:]):
        values = values[1:]
    pair = values[-2:] if len(values) > 1 else [*values, None]
    return (pair[0], pair[1]) if newest_first else (pair[1], pair[0])


def _header(text: str) -> tuple[date | None, float]:
    """Closing date and unit announced in the document."""
    low = fold(text)
    days = []
    for d, m, y in re.findall(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d\d)\b", low):
        days.append((int(y), int(m), int(d)))
    for d, m, y in re.findall(rf"\b(\d{{1,2}}) ({'|'.join(_MONTHS)}) (20\d\d)\b", low):
        days.append((int(y), _MONTHS.index(m) + 1, int(d)))
    closing = []
    for y, m, d in days:
        try:
            day = date(y, m, d)
        except ValueError:
            continue
        if day <= date.today() and (m, d) in ((12, 31), (6, 30), (9, 30), (3, 31)):
            closing.append(day)
    if not closing:
        years = [int(y) for y in re.findall(r"\b20\d\d\b", low) if int(y) < date.today().year]
        closing = [date(max(years), 12, 31)] if years else []
    unit = next((size for size, rx in _UNITS if re.search(rx, low)), 1.0)
    return max(closing, default=None), unit


# --- PDF ------------------------------------------------------------------


def _pages(db: Session, doc: Document) -> list[int]:
    """Pages most likely to hold the statements, so a long report is not laid out in full."""
    text: dict[int, str] = {}
    for c in db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == doc.id)):
        text[c.page] = text.get(c.page, "") + " " + c.text
    scores = {}
    for page, t in text.items():
        low = fold(t)
        hits = sum(1 for line in LINES.values() if re.search(rf"\b(?:{line.pattern})", low))
        if hits > 1 and len(re.findall(r"\d{1,3}(?: \d{3})+|\d{4,}", low)) > 3:
            scores[page] = hits
    return sorted(sorted(scores, key=lambda p: -scores[p])[:_MAX_PAGES])


def _from_pdf(db: Session, doc: Document, data: bytes) -> tuple[list[Found], str]:
    pages = _pages(db, doc)
    reader = PdfReader(io.BytesIO(data))
    found, texts = [], []
    for n in pages:
        text = (reader.pages[n - 1].extract_text(extraction_mode="layout") or "").replace("\u00a0", " ").replace("\u202f", " ")
        texts.append(text)
        years = next((ys for line in text.splitlines() if len(set(ys := re.findall(r"\b20\d\d\b", line))) == 2), None)
        newest_first = not years or years[0] >= years[-1]
        for raw in text.splitlines():
            # Assets and liabilities are sometimes printed side by side: read each half.
            for part in re.split(rf"(?<!\S)(?=(?:{_CODES})\s)", raw):
                m = re.match(r"\s*(?:([A-Z]{2})\s+)?(.*?[^\W\d_)*'’].*?)\s+((?:[(\-–−]?\d|[-–−](?=\s))[\d\s().,\-–−]*)(?:\s*[^\d\s].*)?$", part)
                if not m:
                    continue
                metric, rank = _metric(m[2], m[1] or "")
                if not metric:
                    continue
                values, doubt = _amounts(m[3])
                current, previous = _pick(values, newest_first)
                if current is not None or previous is not None:
                    found.append(Found(metric, current, previous, tr("page {0}", n), re.sub(r"\s+", " ", part).strip()[:200], doubt or len(values) == 1, rank))
    return found, "\n".join(texts)


# --- spreadsheets ---------------------------------------------------------


def _sheets(doc: Document, data: bytes) -> list[tuple[str, list[list]]]:
    if doc.kind == "csv":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
        try:
            dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        return [("", [r for _, r in zip(range(2000), csv.reader(io.StringIO(text), dialect))])]
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
        out = [(ws.title, [list(r) for r in ws.iter_rows(max_row=1000, max_col=40, values_only=True)]) for ws in wb.worksheets[:80]]
        wb.close()
        return out
    except Exception as exc:
        raise UploadError(tr("The workbook could not be read.")) from exc


def _number(cell) -> float | None:
    if cell is None or isinstance(cell, (bool, date)):
        return None
    if isinstance(cell, str) and not re.fullmatch(r"\s*[(\-−]?[\d\s\u00a0\u202f.,]*\d\)?\s*", cell):
        return None
    try:
        return parse_amount(cell.replace("−", "-") if isinstance(cell, str) else cell)
    except ValueError:
        return None


def _column_years(rows: list[list]) -> dict[int, int]:
    """Column to 0 (this year) or 1 (last year), read from the headings."""
    best: dict[int, int] = {}
    for row in rows[:40]:
        marks: dict[int, int] = {}
        for i, cell in enumerate(row):
            if isinstance(cell, (datetime, date)):
                marks[i] = cell.year
            elif isinstance(cell, (str, int)) and not isinstance(cell, bool):
                text = fold(str(cell))
                if years := re.findall(r"\b20\d\d\b", text):
                    marks[i] = int(years[-1]) if len(text) < 60 else 0
                elif re.search(r"\bn\s*-\s*1\b", text):
                    marks[i] = -1
                elif re.search(r"\bn\b", text) and len(text) < 40:
                    marks[i] = 0
        marks = {i: y for i, y in marks.items() if y or -1 in marks.values()}
        if len(set(marks.values())) == 2:
            top = max(marks.values())
            best = {i: int(y != top) for i, y in marks.items()}
    return best


def _from_sheets(doc: Document, data: bytes) -> tuple[list[Found], str]:
    found, texts = [], []
    for title, rows in _sheets(doc, data):
        texts.append("\n".join(" ".join(str(c.strftime("%d/%m/%Y") if isinstance(c, (datetime, date)) else c) for c in r if c is not None) for r in rows[:40]))
        years = _column_years(rows)
        for n, row in enumerate(rows, start=1):
            words = [(i, c.strip()) for i, c in enumerate(row) if isinstance(c, str) and re.search(r"[A-Za-z]", c)]
            starts = [k for k, (_, w) in enumerate(words) if w in _BY_CODE] or ([0] if words else [])
            for k in starts:
                i, word = words[k]
                code = word if word in _BY_CODE else ""
                label = words[k + 1][1] if code and k + 1 < len(words) else word
                stop = next((words[j][0] for j in starts if j > k), len(row))
                metric, rank = _metric(label, code)
                cells = {j: v for j in range(i + 1, stop) if (v := _number(row[j])) is not None}
                if not metric or not cells:
                    continue
                if years:
                    by_year: dict[int, float] = {}
                    for j, v in cells.items():  # a merged heading covers gross, depreciation, net: the last one counts
                        head = max((h for h in years if h <= j), default=None)
                        if head is not None:
                            by_year[years[head]] = v
                    current, previous, doubt = by_year.get(0), by_year.get(1), False
                else:
                    current, previous = _pick(list(cells.values()), True)
                    doubt = True
                if current is None and previous is None:
                    continue
                where = tr("sheet {0}, row {1}", title, n) if title else tr("row {0}", n)
                found.append(Found(metric, current, previous, where, " ".join(str(c) for c in row[i:stop] if c is not None)[:200], doubt, rank))
    return found, "\n".join(texts)


# --- proposal and validation ----------------------------------------------


def extract(db: Session, doc: Document) -> dict:
    key = (doc.id, language())
    if key not in _recent:
        _recent[key] = _extract(db, doc)
        while len(_recent) > 16:
            _recent.popitem(last=False)
    return deepcopy(_recent[key])


def _extract(db: Session, doc: Document) -> dict:
    data = read(doc)
    found, text = _from_pdf(db, doc, data) if doc.kind == "pdf" else _from_sheets(doc, data)
    closing, unit = _header(text)
    best: dict[str, Found] = {}
    for f in found:  # a SYSCOHADA reference wins over wording, and the first mention over later ones
        if f.metric not in best or f.rank < best[f.metric].rank:
            best[f.metric] = f
    if "liabilities_total" not in best:
        totals = [f for f in found if f.metric == "assets"]
        if len(totals) > 1:
            best["liabilities_total"] = totals[1]
    lines = []
    for key, line in LINES.items():
        f = best.get(key)
        sign = abs if line.cost else (lambda v: v)
        lines.append({"metric": key, "label": tr(line.label), "code": line.code, "group": line.group,
                      "current": sign(f.current) if f and f.current is not None else None,
                      "previous": sign(f.previous) if f and f.previous is not None else None,
                      "where": f.where if f else "", "text": f.text if f else "", "doubt": bool(f and f.doubt)})
    return {"period_end": closing.isoformat() if closing else None, "unit": unit, "found": len(best), "lines": lines,
            "syscohada": sum(1 for f in best.values() if f.rank == 0) >= 3}


def _scope(org_id: str, company_id: int | None):
    return AnnualFigure.org_id == org_id, AnnualFigure.company_id.is_(None) if company_id is None else AnnualFigure.company_id == company_id


def _previous_close(day: date) -> date:
    try:
        return day.replace(year=day.year - 1)
    except ValueError:  # 29 February
        return day.replace(year=day.year - 1, day=28)


def save(db: Session, doc: Document, user_id: str, company_id: int | None, period_end: date, currency: str, unit: float,
         lines: dict[str, tuple[float | None, float | None]]) -> dict:
    """Keeps the figures a person confirmed. Each remembers whether it was read or corrected."""
    if period_end > date.today():
        raise UploadError(tr("The closing date is in the future."))
    if company_id is not None:
        c = db.get(Company, company_id)
        if not c or c.coverage != "directory":
            raise UploadError(tr("Accounts can only be imported for listed companies whose statements are not connected."))
    if unknown := [k for k in lines if k not in LINES]:
        raise UploadError(tr("Unknown line: {0}.", unknown[0][:40]))
    if not any(cur is not None for cur, _ in lines.values()):
        raise UploadError(tr("Enter at least one figure for the latest year."))
    read_lines = {x["metric"]: x for x in extract(db, doc)["lines"]}
    kept = []
    for n, day in enumerate((period_end, _previous_close(period_end))):
        values = {k: v[n] for k, v in lines.items() if v[n] is not None}
        if not values:
            continue
        mine = (*_scope(doc.org_id, company_id), AnnualFigure.period_end == day)
        if n:  # last year's column never replaces figures taken from that year's own report
            have = set(db.scalars(select(AnnualFigure.metric).where(*mine, AnnualFigure.document_id != doc.id)))
            values = {k: v for k, v in values.items() if k not in have}
            db.execute(delete(AnnualFigure).where(*mine, AnnualFigure.document_id == doc.id))
        else:
            db.execute(delete(AnnualFigure).where(*mine))
        for k, v in values.items():
            source = read_lines[k]
            proposed = source["previous" if n else "current"]
            as_read = proposed is not None and abs(proposed - v) < 1e-6 * max(1, abs(v))
            db.add(AnnualFigure(org_id=doc.org_id, company_id=company_id, document_id=doc.id, period_end=day, metric=k, value=v * unit,
                                currency=currency, reference=source["where"][:120] if as_read else "", corrected=not as_read,
                                confirmed_by=user_id, confirmed_at=utcnow()))
        kept.append(day)
    if doc.kind != "pdf" and doc.status == "uploaded":
        doc.status = "imported"
        doc.detail = f"Annual accounts {period_end.year}"
    db.commit()
    return {"years": [d.isoformat() for d in kept]}


def _ratio(a, b, scale=1.0):
    return a / b * scale if a is not None and b and b > 0 else None


RATIOS = {
    "net_margin": ("Net margin", "%", "Net income as a share of revenue."),
    "operating_margin": ("Operating margin", "%", "Operating income as a share of revenue."),
    "roe": ("Return on equity", "%", "Net income relative to shareholders' equity."),
    "autonomy": ("Financial autonomy", "%", "Equity as a share of the balance sheet."),
    "debt_to_equity": ("Debt to equity", "x", "Financial debt and short-term bank debt over equity."),
    "liquidity": ("General liquidity", "x", "Current assets and cash over current liabilities and short-term bank debt."),
    "working_capital": ("Working capital", "money", "Equity and financial debt less fixed assets."),
    "working_capital_need": ("Working capital requirement", "money", "Current assets less current liabilities."),
    "net_treasury": ("Net cash position", "money", "Cash less short-term bank debt."),
}


def _analyse(v: dict[str, float], bank: bool) -> dict[str, float | None]:
    def less(a, b):
        return a - b if a is not None and b is not None else None

    def plus(a, b):
        return a + b if a is not None and b is not None else a

    g = v.get
    out = {"net_margin": _ratio(g("net_income"), g("revenue"), 100), "roe": _ratio(g("net_income"), g("equity"), 100),
           "autonomy": _ratio(g("equity"), g("assets"), 100)}
    if not bank:  # these measures have no meaning on a bank's balance sheet
        out |= {"operating_margin": _ratio(g("operating_income"), g("revenue"), 100),
                "debt_to_equity": _ratio(plus(g("financial_debt"), g("bank_overdrafts")), g("equity")),
                "liquidity": _ratio(plus(g("current_assets"), g("cash")), plus(g("current_liabilities"), g("bank_overdrafts"))),
                "working_capital": less(plus(g("equity"), g("financial_debt")), g("fixed_assets")) if g("financial_debt") is not None else None,
                "working_capital_need": less(g("current_assets"), g("current_liabilities")), "net_treasury": less(g("cash"), g("bank_overdrafts"))}
    return out


def accounts(db: Session, org_id: str, company_id: int | None) -> dict:
    rows = list(db.scalars(select(AnnualFigure).where(*_scope(org_id, company_id)).order_by(AnnualFigure.period_end)))
    company = db.get(Company, company_id) if company_id else None
    bank = bool(company and company.sector == "Banking")
    years = sorted({r.period_end for r in rows})[-6:]
    figures = {(r.metric, r.period_end): r for r in rows}
    docs = {d.id: d.filename for d in db.scalars(select(Document).where(Document.id.in_({r.document_id for r in rows})))}
    per_year = {y: {r.metric: r.value for r in rows if r.period_end == y} for y in years}
    currencies = {y: next(r.currency for r in rows if r.period_end == y) for y in years}
    ratios = {y: _analyse(per_year[y], bank) for y in years}
    notes = []
    for y in years:
        v = per_year[y]
        a, p = v.get("assets"), v.get("liabilities_total")
        if a and p and abs(a - p) > 0.005 * abs(a):
            notes.append({"year": y.isoformat(), "text": tr("Total assets and total liabilities differ. Check both totals against the report.")})
        if v.get("equity", 1) < 0:
            notes.append({"year": y.isoformat(), "text": tr("Equity is negative: losses exceed the capital contributed.")})
        need, fund = ratios[y].get("working_capital_need"), ratios[y].get("working_capital")
        if need is not None and fund is not None and need > max(fund, 0):
            notes.append({"year": y.isoformat(), "text": tr("Working capital does not cover the requirement; the gap is financed by short-term bank debt.")})
    if len(years) > 1 and len({currencies[y] for y in years[-2:]}) == 1:
        now, before = per_year[years[-1]], per_year[years[-2]]
        for key, up, down in (("revenue", "Revenue rose by {0:.1f}%.", "Revenue fell by {0:.1f}%."), ("net_income", "Net income rose by {0:.1f}%.", "Net income fell by {0:.1f}%.")):
            if before.get(key, 0) > 0 and key in now:
                change = (now[key] / before[key] - 1) * 100
                notes.append({"year": years[-1].isoformat(), "text": tr(up if change >= 0 else down, abs(change))})
    return {
        "years": [{"period_end": y.isoformat(), "currency": currencies[y]} for y in years],
        "lines": [{"metric": k, "label": tr("Net banking income") if bank and k == "revenue" else tr(line.label), "group": line.group,
                   "values": [{"value": f.value, "reference": f.reference, "corrected": f.corrected, "document": docs.get(f.document_id, ""),
                               "document_id": f.document_id} if (f := figures.get((k, y))) else None for y in years]}
                  for k, line in LINES.items() if any((k, y) in figures for y in years)],
        "ratios": [{"key": k, "label": tr(label), "unit": unit, "help": tr(text), "values": [ratios[y].get(k) for y in years]}
                   for k, (label, unit, text) in RATIOS.items() if any(ratios[y].get(k) is not None for y in years)],
        "notes": notes,
    }


def forget(db: Session, org_id: str, company_id: int | None, period_end: date) -> int:
    return db.execute(delete(AnnualFigure).where(*_scope(org_id, company_id), AnnualFigure.period_end == period_end)).rowcount
