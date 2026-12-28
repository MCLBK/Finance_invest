"""Authentication, tenant isolation, roles and upload safety."""
import io
import zipfile

import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.db import SessionLocal
from app.main import app
from app.models import DocumentFile
from app.security import limiter
from app.services.documents import UploadError, validate

CSV = b"Period,Category,Account,Amount\n2026-01,Revenue,Sales,100\n"


def test_every_data_route_requires_a_session():
    anonymous = TestClient(app)
    public = {"/api/health", "/api/auth/login", "/api/auth/register"}
    checked = 0
    for path, methods in app.openapi()["paths"].items():
        for method in methods:
            if path in public:
                continue
            url = path
            for name in ("org_id", "doc_id", "user_id", "invitation_id", "report_id", "alert_id", "pid", "position_id", "session_id"):
                url = url.replace("{" + name + "}", "x")
            url = url.replace("{company_id}", "1").replace("{item_id}", "1")
            r = anonymous.request(method.upper(), url)
            assert r.status_code == 401, f"{method} {path} returned {r.status_code}"
            checked += 1
    assert checked > 45


def test_login_rejects_bad_password_and_limits_attempts(ada):
    codes = [ada.post("/api/auth/login", json={"email": "ada@example.com", "password": "wrong"}).status_code for _ in range(9)]
    assert codes[:8] == [401] * 8 and codes[8] == 429


def test_logout_and_password_change_end_sessions(ada):
    other = TestClient(app)
    other.post("/api/auth/login", json={"email": "ada@example.com", "password": "correct horse battery"})
    assert other.get("/api/auth/me").status_code == 200
    assert ada.post("/api/auth/password", json={"current": "correct horse battery", "new": "a different long one"}).status_code == 204
    assert other.get("/api/auth/me").status_code == 401
    token = ada.cookies["cadran_session"]
    ada.post("/api/auth/logout")
    ada.cookies.set("cadran_session", token)
    assert ada.get("/api/auth/me").status_code == 401


def test_foreign_origin_cannot_write(ada):
    r = ada.post("/api/workspaces", json={"name": "Evil"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_organizations_are_isolated(ada, org_data, make_user):
    doc = ada.get(f"/api/workspaces/{org_data}/documents").json()[0]["id"]
    report = ada.post("/api/reports", json={"kind": "corporate", "org_id": org_data}).json()["id"]
    eve = make_user("eve@example.com", "Eve")
    base = f"/api/workspaces/{org_data}"
    for url in (base, f"{base}/analysis", f"{base}/documents", f"{base}/team", f"{base}/audit", f"{base}/scenario",
                f"{base}/documents/{doc}/download", f"{base}/documents/{doc}/preview", f"/api/reports/{report}", f"/api/reports/{report}/pdf"):
        assert eve.get(url).status_code == 404, url
    assert eve.delete(f"{base}/documents/{doc}").status_code == 404
    assert eve.post("/api/copilot", json={"question": "Compare our revenue", "org_id": org_data}).status_code == 404
    # A document cannot be reached through another workspace the user does belong to.
    mine = eve.post("/api/workspaces", json={"name": "Eve Ltd"}).json()["id"]
    assert eve.get(f"/api/workspaces/{mine}/documents/{doc}/download").status_code == 404
    assert eve.get("/api/reports").json()["total"] == 0


def test_roles_and_invitations(ada, org_data, make_user):
    base = f"/api/workspaces/{org_data}"
    path = ada.post(f"{base}/invitations", json={"email": "bob@example.com", "role": "viewer"}).json()["path"]
    token = path.split("token=")[1]
    eve = make_user("eve@example.com", "Eve")
    assert eve.post(f"/api/workspaces/join?token={token}").status_code == 404  # addressed to someone else
    bob = make_user("bob@example.com", "Bob")
    assert bob.post(f"/api/workspaces/join?token={token}").status_code == 200
    assert bob.get(f"{base}/analysis").status_code == 200
    assert bob.post(f"{base}/documents", files={"file": ("a.csv", CSV)}).status_code == 403
    assert bob.get(f"{base}/audit").status_code == 403
    assert bob.post("/api/reports", json={"kind": "corporate", "org_id": org_data}).status_code == 403
    me = bob.get("/api/auth/me").json()["id"]
    assert bob.patch(f"{base}/team/{me}", json={"role": "admin"}).status_code == 403
    assert ada.delete(f"{base}/team/{me}").status_code == 204
    assert bob.get(f"{base}/analysis").status_code == 404
    actions = [x["action"] for x in ada.get(f"{base}/audit").json()["items"]]
    assert {"member.invited", "member.joined", "member.removed"} <= set(actions)


def test_owner_cannot_be_removed(ada, org):
    me = ada.get("/api/auth/me").json()["id"]
    assert ada.delete(f"/api/workspaces/{org}/team/{me}").status_code == 403


@pytest.mark.parametrize("name,data", [("a.exe", b"MZ"), ("a.pdf", b"<html>"), ("a.xlsx", CSV), ("a.csv", b"\x00\x01"), ("a.csv", b"")])
def test_uploads_must_match_their_type(name, data):
    with pytest.raises(UploadError):
        validate(name, data)


def test_zip_bomb_and_oversize_are_refused():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("xl/workbook.xml", b"0" * (201 * 1024 * 1024))
    with pytest.raises(UploadError, match="decompressed"):
        validate("a.xlsx", buf.getvalue())
    with pytest.raises(UploadError, match="limited"):
        validate("a.csv", b"a" * (get_settings().max_upload_mb * 1024 * 1024 + 1))


def test_uploaded_filename_cannot_choose_its_path(ada, org):
    r = ada.post(f"/api/workspaces/{org}/documents", files={"file": ("../../evil.csv", CSV)})
    assert r.status_code == 201
    files = [p for p in get_settings().upload_dir.rglob("*") if p.is_file()]
    assert any(p.name == f"{r.json()['id']}.csv" and p.parent.name == org for p in files)


def test_documents_can_live_in_the_database(ada, org, make_user, monkeypatch):
    monkeypatch.setattr(get_settings(), "document_storage", "database")
    url = f"/api/workspaces/{org}/documents"
    doc = ada.post(url, files={"file": ("ledger.csv", CSV)}).json()["id"]
    assert not list(get_settings().upload_dir.rglob(f"{doc}*"))
    assert ada.get(f"{url}/{doc}/download").content == CSV
    assert ada.get(f"{url}/{doc}/preview").status_code == 200
    assert make_user("eve@example.com", "Eve").get(f"{url}/{doc}/download").status_code == 404
    assert ada.delete(f"{url}/{doc}").status_code < 300
    with SessionLocal() as db:
        assert db.get(DocumentFile, doc) is None


def test_visitors_behind_the_proxy_have_separate_limits(monkeypatch):
    client = TestClient(app)

    def attempt(address):
        return client.post("/api/auth/login", json={"email": f"{address}@example.com", "password": "wrong password"},
                           headers={"X-Visitor": address}).status_code

    assert attempt("a") == 401
    monkeypatch.setattr(get_settings(), "client_ip_header", "x-visitor")
    for _ in range(30):
        limiter.check("login:b", 30, 900)
    assert attempt("b") == 429
    assert attempt("c") == 401


def test_hosting_settings():
    s = Settings(_env_file=None, database_url="postgresql://u:p@db/x", public_url="https://app.example.com/")
    assert s.database_url == "postgresql+psycopg://u:p@db/x"
    assert "https://app.example.com" in s.origins
