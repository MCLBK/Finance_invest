from dataclasses import dataclass
from typing import Annotated

from fastapi import Cookie, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .i18n import tr
from .models import AuditLog, Membership, Organization, User, UserSession, utcnow
from .security import token_digest

COOKIE = "cadran_session"
ROLES = {"viewer": 0, "analyst": 1, "admin": 2, "owner": 3}

DB = Annotated[Session, Depends(get_db)]


def current_session(db: DB, cadran_session: Annotated[str | None, Cookie()] = None) -> UserSession:
    if cadran_session:
        s = db.scalar(select(UserSession).where(UserSession.token_hash == token_digest(cadran_session)))
        if s and s.expires_at > utcnow():
            return s
    raise HTTPException(401, tr("Sign in to continue."))


CurrentSession = Annotated[UserSession, Depends(current_session)]


def current_user(s: CurrentSession) -> User:
    return s.user


CurrentUser = Annotated[User, Depends(current_user)]


@dataclass
class OrgAccess:
    org: Organization
    user: User
    role: str

    def audit(self, db: Session, action: str, detail: str = "") -> None:
        db.add(AuditLog(org_id=self.org.id, user_id=self.user.id, action=action, detail=detail[:400]))


def resolve_org(db: Session, user: User, org_id: str, minimum: str = "viewer") -> OrgAccess:
    """The single gate to organization data. Unknown and forbidden look the same."""
    m = db.scalar(select(Membership).where(Membership.org_id == org_id, Membership.user_id == user.id))
    if not m:
        raise HTTPException(404, tr("Workspace not found."))
    if ROLES[m.role] < ROLES[minimum]:
        raise HTTPException(403, tr("This action requires the {0} role.", tr(minimum)))
    return OrgAccess(m.organization, user, m.role)


def org_access(minimum: str = "viewer"):
    def dependency(org_id: str, db: DB, user: CurrentUser) -> OrgAccess:
        return resolve_org(db, user, org_id, minimum)

    return dependency


Viewer = Annotated[OrgAccess, Depends(org_access("viewer"))]
Analyst = Annotated[OrgAccess, Depends(org_access("analyst"))]
Admin = Annotated[OrgAccess, Depends(org_access("admin"))]
