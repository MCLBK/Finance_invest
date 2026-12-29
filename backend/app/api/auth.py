from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from sqlalchemy import delete, func, select

from ..config import get_settings
from ..deps import COOKIE, DB, CurrentSession, CurrentUser
from ..i18n import tr
from ..models import Membership, User, UserSession, utcnow
from ..security import client_ip, hash_password, limiter, new_token, verify_password

router = APIRouter(prefix="/auth", tags=["auth"])
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Password = Annotated[str, Field(min_length=10, max_length=200)]


class Register(BaseModel):
    email: EmailStr
    name: Name
    password: Password


class Login(BaseModel):
    email: EmailStr
    password: str = Field(max_length=200)


class Profile(BaseModel):
    name: Name | None = None
    preferences: dict[str, list[str] | str] | None = None


class PasswordChange(BaseModel):
    current: str = Field(max_length=200)
    new: Password


def _start(db, response: Response, request: Request, user: User) -> None:
    token, digest = new_token()
    days = get_settings().session_days
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.expires_at < utcnow()))
    db.add(UserSession(token_hash=digest, user_id=user.id, user_agent=request.headers.get("user-agent", "")[:200],
                       expires_at=utcnow() + timedelta(days=days)))
    db.commit()
    response.set_cookie(COOKIE, token, max_age=days * 86400, httponly=True, samesite="lax",
                        secure=get_settings().is_production, path="/")


def me_payload(db, user: User) -> dict:
    rows = db.scalars(select(Membership).where(Membership.user_id == user.id).order_by(Membership.created_at))
    return {"id": user.id, "email": user.email, "name": user.name, "preferences": user.preferences,
            "workspaces": [{"id": m.org_id, "name": m.organization.name, "role": m.role, "currency": m.organization.currency} for m in rows]}


@router.post("/register", status_code=201)
def register(body: Register, db: DB, request: Request, response: Response):
    limiter.check(f"register:{client_ip(request)}", 10, 3600)
    email = body.email.lower()
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise HTTPException(409, tr("An account already exists for this email address."))
    user = User(email=email, name=body.name, password_hash=hash_password(body.password), preferences={})
    db.add(user)
    db.flush()
    _start(db, response, request, user)
    return me_payload(db, user)


@router.post("/login")
def login(body: Login, db: DB, request: Request, response: Response):
    email = body.email.lower()
    limiter.check(f"login:{client_ip(request)}", 30, 900)
    limiter.check(f"login:{email}", 8, 900)
    user = db.scalar(select(User).where(User.email == email))
    if not verify_password(body.password, user.password_hash if user else None):
        raise HTTPException(401, tr("Email or password is incorrect."))
    _start(db, response, request, user)
    return me_payload(db, user)


@router.post("/logout", status_code=204)
def logout(db: DB, session: CurrentSession, response: Response):
    db.delete(session)
    db.commit()
    response.delete_cookie(COOKIE, path="/")


@router.get("/me")
def me(db: DB, user: CurrentUser):
    return me_payload(db, user)


@router.patch("/me")
def update_me(body: Profile, db: DB, user: CurrentUser):
    if body.name:
        user.name = body.name
    if body.preferences is not None:
        allowed = {"countries", "sectors", "topics"}
        if set(body.preferences) - allowed or any(len(v) > 40 for v in body.preferences.values()):
            raise HTTPException(422, tr("Unknown preference."))
        user.preferences = {**user.preferences, **body.preferences}
    db.commit()
    return me_payload(db, user)


@router.post("/password", status_code=204)
def change_password(body: PasswordChange, db: DB, session: CurrentSession):
    limiter.check(f"password:{session.user_id}", 8, 900)
    user = session.user
    if not verify_password(body.current, user.password_hash):
        raise HTTPException(400, tr("The current password is incorrect."))
    user.password_hash = hash_password(body.new)
    db.execute(delete(UserSession).where(UserSession.user_id == user.id, UserSession.id != session.id))
    db.commit()


@router.get("/sessions")
def sessions(db: DB, session: CurrentSession):
    rows = db.scalars(select(UserSession).where(UserSession.user_id == session.user_id, UserSession.expires_at > utcnow())
                      .order_by(UserSession.created_at.desc()))
    return [{"id": s.id, "user_agent": s.user_agent, "created_at": s.created_at, "current": s.id == session.id} for s in rows]


@router.delete("/sessions/{session_id}", status_code=204)
def revoke(session_id: str, db: DB, session: CurrentSession):
    db.execute(delete(UserSession).where(UserSession.id == session_id, UserSession.user_id == session.user_id))
    db.commit()
