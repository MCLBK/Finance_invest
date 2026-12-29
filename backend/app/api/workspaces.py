from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from sqlalchemy import func, select

from ..config import get_settings
from ..deps import DB, ROLES, Admin, Analyst, CurrentUser, Viewer
from ..i18n import language, shown, tr
from ..models import AuditLog, Document, Invitation, LedgerEntry, Membership, Organization, utcnow
from ..security import limiter, new_token, token_digest
from ..services import corporate, documents, statements
from ..services.docformat import slug
from ..services.sample import sample_ledger_csv

router = APIRouter(prefix="/workspaces", tags=["workspaces"])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=160)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)]
Role = Literal["admin", "analyst", "viewer"]


class OrgInput(BaseModel):
    name: Name
    industry: Short = ""
    country: Short = ""
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")] = "XOF"
    fiscal_year_start: int = Field(1, ge=1, le=12)
    retention_days: int | None = Field(None, ge=30, le=3650)


class InviteInput(BaseModel):
    email: EmailStr
    role: Role


class RoleInput(BaseModel):
    role: Role


class StatementLine(BaseModel):
    current: float | None = Field(None, allow_inf_nan=False)
    previous: float | None = Field(None, allow_inf_nan=False)


class StatementInput(BaseModel):
    company_id: int | None = None
    period_end: date
    currency: Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")] = "XOF"
    unit: Literal[1, 1000, 1000000, 1000000000] = 1
    lines: dict[str, StatementLine] = Field(max_length=40)


class MappingInput(BaseModel):
    mapping: dict[str, int | None]


def payload(o: Organization, role: str) -> dict:
    return {"id": o.id, "name": o.name, "industry": o.industry, "country": o.country, "currency": o.currency,
            "fiscal_year_start": o.fiscal_year_start, "retention_days": o.retention_days, "role": role}


@router.post("", status_code=201)
def create(body: OrgInput, db: DB, user: CurrentUser):
    limiter.check(f"org:{user.id}", 10, 3600)
    org = Organization(**body.model_dump())
    db.add(org)
    db.flush()
    db.add(Membership(org_id=org.id, user_id=user.id, role="owner"))
    db.add(AuditLog(org_id=org.id, user_id=user.id, action="workspace.created", detail=org.name))
    db.commit()
    return payload(org, "owner")


@router.post("/join")
def join(token: Annotated[str, Query(max_length=100)], db: DB, user: CurrentUser):
    limiter.check(f"join:{user.id}", 20, 3600)
    inv = db.scalar(select(Invitation).where(Invitation.token_hash == token_digest(token)))
    if not inv or inv.accepted_at or inv.expires_at < utcnow() or inv.email != user.email:
        raise HTTPException(404, tr("This invitation is invalid, expired or addressed to another email address."))
    if not db.scalar(select(Membership.id).where(Membership.org_id == inv.org_id, Membership.user_id == user.id)):
        db.add(Membership(org_id=inv.org_id, user_id=user.id, role=inv.role))
    inv.accepted_at = utcnow()
    db.add(AuditLog(org_id=inv.org_id, user_id=user.id, action="member.joined", detail=f"{user.email} as {inv.role}"))
    db.commit()
    return payload(inv.organization, inv.role)


@router.get("/{org_id}")
def get(a: Viewer):
    return payload(a.org, a.role)


@router.put("/{org_id}")
def update(body: OrgInput, a: Admin, db: DB):
    for k, v in body.model_dump().items():
        setattr(a.org, k, v)
    a.audit(db, "workspace.updated", body.name)
    db.commit()
    return payload(a.org, a.role)


# --- team -----------------------------------------------------------------


@router.get("/{org_id}/team")
def team(a: Viewer, db: DB):
    members = db.scalars(select(Membership).where(Membership.org_id == a.org.id).order_by(Membership.created_at))
    pending = db.scalars(select(Invitation).where(Invitation.org_id == a.org.id, Invitation.accepted_at.is_(None), Invitation.expires_at > utcnow()))
    return {"members": [{"user_id": m.user_id, "name": m.user.name, "email": m.user.email, "role": m.role, "since": m.created_at} for m in members],
            "invitations": [{"id": i.id, "email": i.email, "role": i.role, "expires_at": i.expires_at} for i in pending] if ROLES[a.role] >= 2 else []}


@router.post("/{org_id}/invitations", status_code=201)
def invite(body: InviteInput, a: Admin, db: DB):
    if body.role == "admin" and a.role != "owner":
        raise HTTPException(403, tr("Only the owner can appoint administrators."))
    token, digest = new_token()
    db.add(Invitation(org_id=a.org.id, email=body.email.lower(), role=body.role, token_hash=digest, expires_at=utcnow() + timedelta(days=7)))
    a.audit(db, "member.invited", f"{body.email} as {body.role}")
    db.commit()
    return {"path": f"/join?token={token}"}  # shown once; only the hash is stored


@router.delete("/{org_id}/invitations/{invitation_id}", status_code=204)
def cancel_invite(invitation_id: str, a: Admin, db: DB):
    inv = db.scalar(select(Invitation).where(Invitation.id == invitation_id, Invitation.org_id == a.org.id))
    if inv:
        a.audit(db, "invitation.cancelled", inv.email)
        db.delete(inv)
        db.commit()


def _member(db, a, user_id: str) -> Membership:
    m = db.scalar(select(Membership).where(Membership.org_id == a.org.id, Membership.user_id == user_id))
    if not m:
        raise HTTPException(404, tr("Member not found."))
    if m.role == "owner":
        raise HTTPException(403, tr("The owner's access cannot be changed."))
    if m.role == "admin" and a.role != "owner" and m.user_id != a.user.id:
        raise HTTPException(403, tr("Only the owner can change an administrator's access."))
    return m


@router.patch("/{org_id}/team/{user_id}")
def set_role(user_id: str, body: RoleInput, a: Admin, db: DB):
    m = _member(db, a, user_id)
    if body.role == "admin" and a.role != "owner":
        raise HTTPException(403, tr("Only the owner can appoint administrators."))
    a.audit(db, "member.role_changed", f"{m.user.email}: {m.role} to {body.role}")
    m.role = body.role
    db.commit()
    return {"role": m.role}


@router.delete("/{org_id}/team/{user_id}", status_code=204)
def remove_member(user_id: str, a: Viewer, db: DB):
    if user_id != a.user.id and ROLES[a.role] < ROLES["admin"]:
        raise HTTPException(403, tr("This action requires the admin role."))
    m = _member(db, a, user_id)
    a.audit(db, "member.removed", m.user.email)
    db.delete(m)
    db.commit()


@router.get("/{org_id}/audit")
def audit(a: Admin, db: DB, page: Annotated[int, Query(ge=1)] = 1):
    total = db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.org_id == a.org.id))
    rows = db.scalars(select(AuditLog).where(AuditLog.org_id == a.org.id).order_by(AuditLog.id.desc()).offset((page - 1) * 25).limit(25))
    return {"total": total, "size": 25, "items": [{"id": r.id, "action": r.action, "detail": r.detail, "user": r.user.name if r.user else tr("System"),
                                                   "created_at": r.created_at} for r in rows]}


# --- documents ------------------------------------------------------------


def doc_payload(d: Document) -> dict:
    return {"id": d.id, "filename": d.filename, "kind": d.kind, "size": d.size, "status": d.status, "detail": shown(d.detail),
            "is_sample": d.is_sample, "created_at": d.created_at}


def _doc(db, a, doc_id: str) -> Document:
    d = db.scalar(select(Document).where(Document.id == doc_id, Document.org_id == a.org.id))
    if not d:
        raise HTTPException(404, tr("Document not found."))
    return d


@router.get("/{org_id}/documents")
def list_documents(a: Viewer, db: DB):
    return [doc_payload(d) for d in db.scalars(select(Document).where(Document.org_id == a.org.id).order_by(Document.created_at.desc()))]


@router.post("/{org_id}/documents", status_code=201)
def upload(a: Analyst, db: DB, file: Annotated[UploadFile, File()]):
    limiter.check(f"upload:{a.org.id}", 60, 3600)
    data = file.file.read(get_settings().max_upload_mb * 1024 * 1024 + 1)
    try:
        d = documents.store(db, a.org.id, a.user.id, file.filename or "file", data)
    except documents.UploadError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    a.audit(db, "document.uploaded", d.filename)
    db.commit()
    return doc_payload(d)


@router.post("/{org_id}/sample", status_code=201)
def load_sample(a: Analyst, db: DB):
    if db.scalar(select(LedgerEntry.id).where(LedgerEntry.org_id == a.org.id).limit(1)):
        raise HTTPException(409, tr("This workspace already contains data. Sample data can only be added to an empty workspace."))
    try:
        d = documents.store(db, a.org.id, a.user.id, tr("Sample ledger (fictional).csv"), sample_ledger_csv(), is_sample=True)
        headers, _ = documents.table(d)
        documents.import_table(db, d, documents.suggest_mapping(headers))
    except documents.UploadError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    a.audit(db, "document.sample_loaded")
    db.commit()
    return doc_payload(d)


@router.get("/{org_id}/template")
def template(a: Viewer):
    text = ("Period,Category,Account,Activity,Scenario,Amount\n2026-01,Revenue,Product sales,Distribution,actual,1000000\n"
            "2026-01,Cost of sales,Purchases,Distribution,actual,620000\n2026-01,Operating expenses,Salaries,,actual,180000\n"
            "2026-01,Operating expenses,Salaries,,budget,175000\n2026-01,Cash balance,Bank accounts,,actual,450000\n")
    if language() == "fr":  # semicolons, because French Excel reads commas as decimals
        text = ("Période;Catégorie;Compte;Activité;Scénario;Montant\n2026-01;Chiffre d'affaires;Ventes de produits;Distribution;réel;1000000\n"
                "2026-01;Coût des ventes;Achats;Distribution;réel;620000\n2026-01;Charges d'exploitation;Salaires;;réel;180000\n"
                "2026-01;Charges d'exploitation;Salaires;;budget;175000\n2026-01;Solde de trésorerie;Comptes bancaires;;réel;450000\n")
    return Response(text.encode("utf-8-sig"), media_type="text/csv", headers={"Content-Disposition": 'attachment; filename="ledger-template.csv"'})


@router.get("/{org_id}/documents/{doc_id}/preview")
def preview(doc_id: str, a: Analyst, db: DB):
    d = _doc(db, a, doc_id)
    if d.kind == "pdf":
        raise HTTPException(422, tr("PDF documents are searched, not imported as tables."))
    try:
        headers, rows = documents.table(d)
    except documents.UploadError as exc:
        raise HTTPException(422, str(exc)) from exc
    return {"headers": headers, "rows": [["" if c is None else str(c)[:80] for c in r[:len(headers)]] for r in rows[:6]], "total": len(rows),
            "mapping": documents.suggest_mapping(headers), "fields": documents.FIELDS}


@router.post("/{org_id}/documents/{doc_id}/import")
def import_document(doc_id: str, body: MappingInput, a: Analyst, db: DB):
    d = _doc(db, a, doc_id)
    if d.kind == "pdf":
        raise HTTPException(422, tr("PDF documents cannot be imported as tables."))
    try:
        result = documents.import_table(db, d, body.mapping)
    except documents.UploadError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    a.audit(db, "document.imported", f"{d.filename}: {result['rows']} rows")
    db.commit()
    return result


@router.get("/{org_id}/documents/{doc_id}/download")
def download(doc_id: str, a: Viewer, db: DB):
    d = _doc(db, a, doc_id)
    a.audit(db, "document.downloaded", d.filename)
    db.commit()
    return Response(documents.read(d), media_type="application/octet-stream", headers={
        "Content-Disposition": f'attachment; filename="{slug(d.filename.rsplit(".", 1)[0])}.{d.kind}"',
        "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


@router.delete("/{org_id}/documents/{doc_id}", status_code=204)
def delete_document(doc_id: str, a: Analyst, db: DB):
    d = _doc(db, a, doc_id)
    a.audit(db, "document.deleted", d.filename)
    documents.remove(db, d)


# --- annual accounts ------------------------------------------------------


@router.get("/{org_id}/documents/{doc_id}/statement")
def read_statement(doc_id: str, a: Analyst, db: DB):
    limiter.check(f"statement:{a.org.id}", 60, 3600)
    try:
        return statements.extract(db, _doc(db, a, doc_id))
    except documents.UploadError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.put("/{org_id}/documents/{doc_id}/statement")
def confirm_statement(doc_id: str, body: StatementInput, a: Analyst, db: DB):
    d = _doc(db, a, doc_id)
    try:
        result = statements.save(db, d, a.user.id, body.company_id, body.period_end, body.currency, body.unit,
                                 {k: (v.current, v.previous) for k, v in body.lines.items()})
    except documents.UploadError as exc:
        db.rollback()
        raise HTTPException(422, str(exc)) from exc
    a.audit(db, "accounts.confirmed", f"{d.filename}: {body.period_end}")
    db.commit()
    return result


@router.get("/{org_id}/accounts")
def annual_accounts(a: Viewer, db: DB, company_id: int | None = None):
    return statements.accounts(db, a.org.id, company_id)


@router.delete("/{org_id}/accounts/{period_end}", status_code=204)
def delete_accounts(period_end: date, a: Analyst, db: DB, company_id: int | None = None):
    if statements.forget(db, a.org.id, company_id, period_end):
        a.audit(db, "accounts.deleted", str(period_end))
        db.commit()


# --- analysis -------------------------------------------------------------


@router.get("/{org_id}/analysis")
def analysis(a: Viewer, db: DB):
    l = corporate.Ledger(db, a.org)
    o = corporate.overview(l)
    if not o["has_data"]:
        return o
    sample = bool(db.scalar(select(Document.id).where(Document.org_id == a.org.id, Document.is_sample).limit(1)))
    return {**o, "sample": sample, "activities": corporate.activities(l), "budget": corporate.budget_execution(l),
            "anomalies": corporate.anomalies(l), "forecast": corporate.forecast(l),
            "variance": {c: corporate.variance(l, c) for c in ("revenue", "cost_of_sales", "operating_expense")}}


@router.get("/{org_id}/scenario")
def scenario(a: Viewer, db: DB, revenue: Annotated[float, Query(ge=-100, le=500)] = 0, opex: Annotated[float, Query(ge=-100, le=500)] = 0,
             months: Annotated[int, Query(ge=1, le=24)] = 6):
    s = corporate.scenario(corporate.Ledger(db, a.org), revenue, opex, months)
    if not s:
        raise HTTPException(422, tr("At least three months of data are needed."))
    return s
