"""Owner customer management: create, profile edit, password-setup email, disable / restore, anonymise."""

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, EmailOutbox, Order, User
from tests.conftest import PASSWORD, buy, make_user


def _create(admin, **kw):
    r = admin.post("/api/admin/customers", json={"email": "New.Client@Example.com", "display_name": "新客户", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_create_customer_sends_setup_email_without_exposing_a_password(admin, api):
    out = _create(admin, account_type="enterprise", company_name="示例科技")
    c = out["customer"]
    assert c["email"] == "new.client@example.com" and c["company_name"] == "示例科技" and "password" not in str(out)
    assert out["setup_email_sent"] is True
    with SessionLocal() as db:
        mail = db.scalar(select(EmailOutbox).where(EmailOutbox.to_email == "new.client@example.com"))
        assert mail.template == "password_setup_code"  # development outbox (real delivery stores it redacted)
        assert db.scalar(select(AuditLog).where(AuditLog.action == "customer.create")) is not None
    # Nobody knows the initial password, so it cannot be used to sign in.
    r = api.post("/api/auth/login", json={"email": "new.client@example.com", "password": PASSWORD})
    assert r.status_code == 401
    assert admin.post("/api/admin/customers", json={"email": "new.client@example.com", "display_name": "x"}).status_code == 409


def test_edit_profile_and_resend_password_email(admin):
    cid = _create(admin, send_setup_email=False)["customer"]["id"]
    r = admin.patch(f"/api/admin/customers/{cid}", json={"display_name": "改名后", "wechat_id": "wx_1", "email": "moved@example.com"})
    c = r.json()["customer"]
    assert c["display_name"] == "改名后" and c["wechat_id"] == "wx_1" and c["email"] == "moved@example.com"
    make_user("taken@example.com")
    assert admin.patch(f"/api/admin/customers/{cid}", json={"email": "taken@example.com"}).status_code == 409
    assert admin.post(f"/api/admin/customers/{cid}/password-setup").status_code == 200
    with SessionLocal() as db:
        prof = db.scalar(select(AuditLog).where(AuditLog.action == "customer.profile"))
        assert prof.detail["email"] == {"from": "new.client@example.com", "to": "moved@example.com"}
        assert db.scalar(select(EmailOutbox).where(EmailOutbox.to_email == "moved@example.com")) is not None


def test_disable_restore_revokes_sessions(admin, customer):
    uid = customer.get("/api/auth/me").json()["user"]["id"]
    admin.patch(f"/api/admin/customers/{uid}", json={"status": "disabled", "status_reason": "账号异常"})
    assert customer.get("/api/auth/me").json()["user"] is None
    admin.patch(f"/api/admin/customers/{uid}", json={"status": "active"})
    with SessionLocal() as db:
        acts = {a.action for a in db.scalars(select(AuditLog).where(AuditLog.target_id == str(uid)))}
    assert {"customer.disable", "customer.restore"} <= acts


def test_anonymize_keeps_financial_records_and_is_blocked_by_live_service(admin, customer):
    uid = customer.get("/api/auth/me").json()["user"]["id"]
    order = buy(customer)
    r = admin.post(f"/api/admin/customers/{uid}/anonymize", json={"reason": "客户申请注销", "confirm_email": "alice@example.com"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "anonymize_blocked"
    admin.post(f"/api/admin/subscriptions/{order['subscription_id']}/cancel", json={"reason": "客户申请注销"})
    r = admin.post(f"/api/admin/customers/{uid}/anonymize", json={"reason": "客户申请注销", "confirm_email": "wrong@example.com"})
    assert r.json()["error"]["code"] == "confirm_mismatch"
    r = admin.post(f"/api/admin/customers/{uid}/anonymize", json={"reason": "客户申请注销", "confirm_email": "alice@example.com"})
    c = r.json()["customer"]
    assert c["email"] == f"deleted-{uid}@anonymized.invalid" and c["display_name"] == "已注销用户"
    assert c["status"] == "disabled" and c["anonymized_at"]
    with SessionLocal() as db:
        o = db.get(Order, order["id"])
        assert o.status == "paid" and o.amount_cents == order["amount_cents"]  # financial record kept
        assert db.scalar(select(EmailOutbox).where(EmailOutbox.to_email == "alice@example.com")) is None
        log = db.scalar(select(AuditLog).where(AuditLog.action == "customer.anonymize"))
        assert "alice@example.com" not in str(log.detail)
        assert db.get(User, uid).wechat_id is None
    assert admin.patch(f"/api/admin/customers/{uid}", json={"status": "active"}).json()["error"]["code"] == "account_anonymized"
    r = customer.post("/api/auth/login", json={"email": "alice@example.com", "password": PASSWORD})
    assert r.status_code == 401
