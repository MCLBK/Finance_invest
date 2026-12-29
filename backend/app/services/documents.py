"""Secure file intake: validation, storage, table import, PDF indexing and retrieval."""
import csv
import hashlib
import io
import math
import re
import uuid
import zipfile
from collections import Counter
from datetime import date, datetime
from pathlib import Path

from openpyxl import load_workbook
from pypdf import PdfReader
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, object_session

from ..config import get_settings
from ..i18n import tr
from ..models import AnnualFigure, Document, DocumentChunk, DocumentFile, LedgerEntry
from .corporate import CATEGORIES

MAX_ROWS = 50_000
MAX_PAGES = 400
FIELDS = {"period": True, "category": True, "account": True, "amount": True, "activity": False, "scenario": False}
_HEADERS = {
    "period": ("period", "date", "month", "mois", "période", "periode"),
    "category": ("category", "type", "nature", "catégorie", "categorie"),
    "account": ("account", "label", "description", "compte", "libellé", "libelle", "line"),
    "amount": ("amount", "value", "montant", "valeur", "total"),
    "activity": ("activity", "segment", "business unit", "product", "activité", "activite", "department"),
    "scenario": ("scenario", "version", "scénario", "actual/budget"),
}
_CATEGORY_WORDS = {
    "revenue": ("revenue", "sales", "income", "turnover", "produits", "chiffre d'affaires", "ventes", "ca"),
    "cost_of_sales": ("cost of sales", "cogs", "cost_of_sales", "cost of goods sold", "coût des ventes", "achats", "direct costs", "coûts directs", "coûts des ventes", "coût d'achat"),
    "operating_expense": ("charges opérationnelles", "operating expense", "operating expenses", "operating_expense", "opex", "expense", "expenses", "charges",
            "charges d'exploitation", "dépenses"),
    "financial_cost": ("financial cost", "financial costs", "financial_cost", "interest", "charges financières", "intérêts"),
    "tax": ("tax", "taxes", "impôts et taxes", "impôt sur les bénéfices", "impôts", "impots", "impôt"),
    "cash_balance": ("cash balance", "cash_balance", "cash", "closing cash", "trésorerie", "tresorerie", "solde", "solde de trésorerie"),
}
_CATEGORY = {w: k for k, words in _CATEGORY_WORDS.items() for w in words}


class UploadError(ValueError):
    pass


def validate(filename: str, data: bytes) -> str:
    """Returns the kind of file, based on content as well as extension."""
    limit = get_settings().max_upload_mb
    if not data:
        raise UploadError(tr("The file is empty."))
    if len(data) > limit * 1024 * 1024:
        raise UploadError(tr("Files are limited to {0} MB.", limit))
    ext = Path(filename).suffix.lower()
    if ext == ".pdf" and data[:1024].lstrip().startswith(b"%PDF-"):
        return "pdf"
    if ext == ".xlsx" and data.startswith(b"PK\x03\x04"):
        try:
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                if sum(i.file_size for i in z.infolist()) > 200 * 1024 * 1024:
                    raise UploadError(tr("The workbook is too large once decompressed."))
                if "xl/workbook.xml" not in z.namelist():
                    raise UploadError(tr("This is not a valid Excel workbook."))
        except zipfile.BadZipFile as exc:
            raise UploadError(tr("The workbook is damaged.")) from exc
        return "xlsx"
    if ext == ".csv" and b"\x00" not in data[:4096]:
        return "csv"
    raise UploadError(tr("Upload a CSV, an Excel workbook (.xlsx) or a PDF. The content must match the extension."))


def _in_database() -> bool:
    return get_settings().document_storage == "database"


def _path(doc: Document) -> Path:
    # Built from generated identifiers only; the user's filename never reaches the disk.
    return get_settings().upload_dir / doc.org_id / f"{doc.id}.{doc.kind}"


def store(db: Session, org_id: str, user_id: str, filename: str, data: bytes, is_sample: bool = False) -> Document:
    kind = validate(filename, data)
    digest = hashlib.sha256(data).hexdigest()
    if db.scalar(select(Document.id).where(Document.org_id == org_id, Document.sha256 == digest)):
        raise UploadError(tr("This exact file has already been uploaded to the workspace."))
    clean = re.sub(r"[\x00-\x1f<>:\"/\\|?*]", "_", Path(filename).name)[:255]
    doc = Document(id=uuid.uuid4().hex, org_id=org_id, uploaded_by=user_id, filename=clean, kind=kind,
                   size=len(data), sha256=digest, status="uploaded", is_sample=is_sample)
    db.add(doc)
    db.flush()
    if _in_database():
        db.add(DocumentFile(document_id=doc.id, data=data))
        db.flush()
    else:
        path = _path(doc)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    if kind == "pdf":
        index_pdf(db, doc, data)
    return doc


def read(doc: Document) -> bytes:
    if _in_database():
        return object_session(doc).scalars(select(DocumentFile.data).where(DocumentFile.document_id == doc.id)).one()
    return _path(doc).read_bytes()


def remove(db: Session, doc: Document) -> None:
    path = _path(doc)
    db.execute(delete(LedgerEntry).where(LedgerEntry.document_id == doc.id))
    db.execute(delete(AnnualFigure).where(AnnualFigure.document_id == doc.id))
    db.execute(delete(DocumentChunk).where(DocumentChunk.document_id == doc.id))
    db.execute(delete(DocumentFile).where(DocumentFile.document_id == doc.id))
    db.delete(doc)
    db.commit()
    path.unlink(missing_ok=True)


# --- tables ---------------------------------------------------------------


def table(doc: Document) -> tuple[list[str], list[list]]:
    data = read(doc)
    if doc.kind == "csv":
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
        try:
            dialect = csv.Sniffer().sniff(text[:8192], delimiters=",;\t|")
        except csv.Error:
            dialect = csv.excel
        rows = [r for _, r in zip(range(MAX_ROWS + 2), csv.reader(io.StringIO(text), dialect))]
    else:
        try:
            wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
            rows = [list(r) for r in wb.worksheets[0].iter_rows(max_row=MAX_ROWS + 2, values_only=True)]
            wb.close()
        except Exception as exc:
            raise UploadError(tr("The workbook could not be read.")) from exc
    rows = [r for r in rows if any(c not in (None, "") for c in r)]
    if len(rows) < 2:
        raise UploadError(tr("The file needs a header row and at least one data row."))
    if len(rows) > MAX_ROWS + 1:
        raise UploadError(tr("Imports are limited to {0:,} rows.", MAX_ROWS))
    headers = [str(c).strip() if c not in (None, "") else tr("Column {0}", i + 1) for i, c in enumerate(rows[0])]
    return headers, rows[1:]


def suggest_mapping(headers: list[str]) -> dict[str, int | None]:
    low = [h.lower() for h in headers]
    out: dict[str, int | None] = {}
    for field, names in _HEADERS.items():
        exact = next((i for i, h in enumerate(low) if h in names), None)
        loose = next((i for i, h in enumerate(low) if any(n in h for n in names)), None)
        pick = exact if exact is not None else loose
        out[field] = pick if pick not in out.values() else None
    return out


def parse_period(value) -> date:
    if isinstance(value, datetime):
        return value.date().replace(day=1)
    if isinstance(value, date):
        return value.replace(day=1)
    text = str(value or "").strip()
    for fmt in ("%Y-%m-%d", "%Y-%m", "%d/%m/%Y", "%m/%Y", "%Y/%m", "%Y/%m/%d", "%b %Y", "%B %Y", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(text, fmt).date().replace(day=1)
        except ValueError:
            pass
    raise ValueError(tr("unreadable period '{0}'", text[:30]))


def parse_amount(value) -> float:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        number = float(value)
    else:
        text = re.sub(r"[\s\u00a0\u202f']", "", str(value or ""))
        negative = text.startswith("(") and text.endswith(")")
        text = text.strip("()")
        if "," in text and "." in text:  # the last separator is the decimal one
            text = text.replace(",", "") if text.rfind(".") > text.rfind(",") else text.replace(".", "").replace(",", ".")
        elif "," in text:
            text = text.replace(",", "") if re.fullmatch(r"-?\d{1,3}(,\d{3})+", text) else text.replace(",", ".")
        try:
            number = float(text) * (-1 if negative else 1)
        except ValueError:
            raise ValueError(tr("unreadable amount '{0}'", str(value)[:30])) from None
    if not math.isfinite(number):
        raise ValueError(tr("amount is not a number"))
    return number


def import_table(db: Session, doc: Document, mapping: dict[str, int | None]) -> dict:
    """Replaces this document's ledger rows. Rejects the file if any row is invalid."""
    headers, rows = table(doc)
    for field, required in FIELDS.items():
        col = mapping.get(field)
        if required and col is None:
            raise UploadError(tr("Choose the column that contains the {0}.", tr(field)))
        if col is not None and not 0 <= col < len(headers):
            raise UploadError(tr("The column chosen for {0} does not exist.", tr(field)))

    def cell(row, field):
        col = mapping.get(field)
        return row[col] if col is not None and col < len(row) else None

    entries, errors = [], []
    for n, row in enumerate(rows, start=2):
        try:
            raw = str(cell(row, "category") or "").strip()
            category = _CATEGORY.get(raw.lower())
            if not category:
                raise ValueError(tr("unknown category '{0}'", raw[:30]))
            account = str(cell(row, "account") or "").strip()
            if not account:
                raise ValueError(tr("account is empty"))
            scenario = str(cell(row, "scenario") or "actual").strip().lower()
            entries.append(LedgerEntry(
                org_id=doc.org_id, document_id=doc.id, period=parse_period(cell(row, "period")), category=category,
                account=account[:160], activity=str(cell(row, "activity") or "").strip()[:160],
                scenario="budget" if scenario.startswith(("budget", "plan", "forecast", "prév", "prev")) else "actual",
                amount=parse_amount(cell(row, "amount"))))
        except ValueError as exc:
            errors.append(tr("Row {0}: {1}", n, exc))
    if errors:
        more = tr(" and {0} more", len(errors) - 5) if len(errors) > 5 else ""
        raise UploadError(tr("Nothing was imported. {0}{1}. Accepted categories: {2}.", "; ".join(errors[:5]), more, ", ".join((v.lower() for v in CATEGORIES.values()))))
    # Files that list costs as negatives are normalised to positive cost amounts.
    costs = [e for e in entries if e.category not in ("revenue", "cash_balance")]
    if costs and sum(e.amount for e in costs) < 0:
        for e in costs:
            e.amount = -e.amount
    def key(e):
        return e.period, e.category, e.account.lower(), e.activity.lower(), e.scenario

    existing = {key(e) for e in db.scalars(select(LedgerEntry).where(
        LedgerEntry.org_id == doc.org_id, LedgerEntry.document_id != doc.id))}
    clash = next((e for e in entries if key(e) in existing), None)
    if clash:
        raise UploadError(tr("Nothing was imported. {0} for {1:%b %Y} already exists from another file and would be counted twice. "
                             "Delete the earlier file first.", clash.account, clash.period))
    db.execute(delete(LedgerEntry).where(LedgerEntry.document_id == doc.id))
    db.add_all(entries)
    periods = [e.period for e in entries]
    doc.status = "imported"
    doc.detail = f"{len(entries):,} rows, {min(periods):%b %Y} to {max(periods):%b %Y}"
    db.commit()
    return {"rows": len(entries), "from": min(periods).isoformat(), "to": max(periods).isoformat()}


# --- PDF retrieval --------------------------------------------------------


def _chunks(text: str, size: int = 1100, overlap: int = 150):
    text = re.sub(r"[ \t]+", " ", text).strip()
    start = 0
    while start < len(text):
        end = min(len(text), start + size)
        if end < len(text):
            cut = max(text.rfind("\n", start + size // 2, end), text.rfind(". ", start + size // 2, end))
            end = cut + 1 if cut > 0 else end
        yield text[start:end].strip()
        if end >= len(text):
            break
        start = max(end - overlap, start + 1)


def index_pdf(db: Session, doc: Document, data: bytes) -> None:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise UploadError(tr("The PDF is password-protected. Upload an unlocked copy."))
        if len(reader.pages) > MAX_PAGES:
            raise UploadError(tr("PDFs are limited to {0} pages.", MAX_PAGES))
        pages = [p.extract_text() or "" for p in reader.pages]
    except UploadError:
        _path(doc).unlink(missing_ok=True)
        raise
    except Exception as exc:
        _path(doc).unlink(missing_ok=True)
        raise UploadError(tr("The PDF could not be read.")) from exc
    n = 0
    for i, text in enumerate(pages, start=1):
        for chunk in _chunks(text.replace("\x00", "")):
            if chunk:
                db.add(DocumentChunk(org_id=doc.org_id, document_id=doc.id, page=i, text=chunk))
                n += 1
    doc.status = "indexed" if n else "failed"
    doc.detail = f"{len(pages)} pages, searchable" if n else "No text found. Scanned PDFs need text recognition first."


_STOP = set("the a an of to in and or for on is are was were be by with as at from our we what which how did do does "
            "le la les un une des de du et ou en dans pour sur est sont au aux que qui nos notre".split())


def _tokens(text: str) -> list[str]:
    return [t for t in re.findall(r"[\w%]+", text.lower()) if t not in _STOP and len(t) > 1]


def search(db: Session, org_id: str, query: str, limit: int = 5) -> list[dict]:
    """BM25 ranking over the organization's own passages."""
    terms = set(_tokens(query))
    chunks = list(db.scalars(select(DocumentChunk).where(DocumentChunk.org_id == org_id)))
    if not terms or not chunks:
        return []
    docs = [Counter(_tokens(c.text)) for c in chunks]
    lengths = [sum(d.values()) or 1 for d in docs]
    avg, n = sum(lengths) / len(lengths), len(docs)
    df = {t: sum(1 for d in docs if t in d) for t in terms}
    scored = []
    for c, d, length in zip(chunks, docs, lengths):
        score = sum(math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5)) * d[t] * 2.5 / (d[t] + 1.5 * (0.25 + 0.75 * length / avg))
                    for t in terms if d[t])
        if score > 0:
            scored.append((score, c))
    scored.sort(key=lambda s: -s[0])
    return [{"document_id": c.document_id, "document": c.document.filename, "page": c.page, "text": c.text,
             "score": round(s, 2)} for s, c in scored[:limit]]
