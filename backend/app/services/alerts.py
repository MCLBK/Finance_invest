"""Evaluates alert rules against stored data and creates each notification once."""
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models import AlertRule, Company, Filing, NewsItem, Notification, Observation, PriceBar, utcnow
from ..providers.macro import AREAS, FRED_BY_KEY, FX_LABELS, WB_BY_KEY
from .lookup import fold


def notify(db: Session, user_id: str, key: str, title: str, body: str, href: str) -> bool:
    if db.scalar(select(Notification.id).where(Notification.user_id == user_id, Notification.dedupe_key == key)):
        return False
    db.add(Notification(user_id=user_id, dedupe_key=key, title=title[:300], body=body, href=href))
    db.flush()
    return True


def _crossed(value: float, op: str, threshold: float) -> bool:
    return value > threshold if op == "above" else value < threshold


def evaluate(db: Session, rule: AlertRule) -> int:
    p, n = rule.params, 0
    if rule.kind == "price":
        bar = db.scalar(select(PriceBar).where(PriceBar.company_id == p["company_id"]).order_by(PriceBar.day.desc()).limit(1))
        c = db.get(Company, p["company_id"])
        if bar and c and _crossed(bar.close, p["op"], p["value"]):
            note = " (simulated price)" if bar.quality == "simulated" else ""
            n += notify(db, rule.user_id, f"{rule.id}:{bar.day}", f"{c.ticker} closed {p['op']} {p['value']:g} {bar.currency}{note}",
                        f"Close of {bar.close:,.2f} on {bar.day:%d %b %Y}. Source: {bar.source}.", f"/companies/{c.id}")
    elif rule.kind == "filing":
        c = db.get(Company, p["company_id"])
        since = (rule.created_at - timedelta(days=1)).date()
        for f in db.scalars(select(Filing).where(Filing.company_id == p["company_id"], Filing.filed_at >= since)):
            n += notify(db, rule.user_id, f"{rule.id}:{f.accession}", f"{c.ticker}: {f.title}",
                        f"Form {f.form} filed on {f.filed_at:%d %b %Y}.", f"/companies/{c.id}?tab=filings")
    elif rule.kind == "indicator":
        o = db.scalar(select(Observation).where(Observation.area == p["area"], Observation.indicator == p["indicator"])
                      .order_by(Observation.period.desc()).limit(1))
        if o and _crossed(o.value, p["op"], p["value"]):
            meta = WB_BY_KEY.get(o.indicator) or FRED_BY_KEY.get(o.indicator)
            name = meta.label if meta else FX_LABELS.get(o.indicator, o.indicator)
            place = f"{AREAS[o.area]}: " if o.area in AREAS else ""
            n += notify(db, rule.user_id, f"{rule.id}:{o.period}", f"{place}{name} is {p['op']} {p['value']:g}",
                        f"Latest value {o.value:,.2f} {o.unit} for {o.period:%d %b %Y}. Source: {o.source}.", "/economy")
    elif rule.kind == "news":
        for item in db.scalars(select(NewsItem).where(NewsItem.retrieved_at >= rule.created_at).order_by(NewsItem.published_at.desc()).limit(100)):
            if p.get("topic") and p["topic"] not in item.topics or p.get("region") and p["region"] != item.region:
                continue
            if p.get("keyword") and fold(p["keyword"]) not in fold(f"{item.title} {item.summary}"):
                continue
            n += notify(db, rule.user_id, f"{rule.id}:{item.id}", item.title, f"{item.source}, {item.published_at:%d %b %Y}.", f"/economy?item={item.id}")
    return n


def run(db: Session) -> int:
    created = 0
    for rule in db.scalars(select(AlertRule).where(AlertRule.active)):
        created += evaluate(db, rule)
    db.commit()
    return created


def purge_expired_documents(db: Session) -> int:
    """Applies each workspace's document retention period."""
    from ..models import AuditLog, Document, Organization
    from .documents import remove

    n = 0
    for org in db.scalars(select(Organization).where(Organization.retention_days.is_not(None))):
        limit = utcnow() - timedelta(days=org.retention_days)
        for doc in db.scalars(select(Document).where(Document.org_id == org.id, Document.created_at < limit)):
            db.add(AuditLog(org_id=org.id, action="document.expired", detail=doc.filename))
            remove(db, doc)
            n += 1
    return n
