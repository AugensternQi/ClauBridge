import re
from datetime import timedelta

from sqlalchemy import select, update

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import EmailCode, EmailOutbox, User
from app.models.base import utcnow
from tests.conftest import PASSWORD, Api, buy, login, make_user


def mail_code(email: str, template: str = "register_code") -> str:
    """Latest code emailed to `email` (development outbox keeps the full body)."""
    with SessionLocal() as db:
        m = db.scalars(select(EmailOutbox).where(EmailOutbox.to_email == email, EmailOutbox.template == template)
                       .order_by(EmailOutbox.id.desc())).first()
        return re.search(r"验证码：(\d{6})", m.body).group(1)


def test_register_login_logout(api):
    assert api.post("/api/auth/register/send-code", json={"email": "New@Example.com"}).status_code == 200
    r = api.post("/api/auth/register", json={"email": "New@Example.com", "password": PASSWORD, "display_name": "新用户",
                                             "account_type": "enterprise", "company_name": "测试公司", "agree_terms": True,
                                             "email_code": mail_code("new@example.com")})
    assert r.status_code == 200, r.text
    u = r.json()["user"]
    assert u["email"] == "new@example.com" and u["organization"]["name"] == "测试公司"
    with SessionLocal() as db:
        assert db.scalar(select(User).where(User.email == "new@example.com")).email_verified_at is not None
    assert api.get("/api/auth/me").json()["user"]["email"] == "new@example.com"
    assert api.post("/api/auth/logout").status_code == 200
    assert api.get("/api/auth/me").json()["user"] is None


def test_register_validation_in_chinese(api):
    base = {"email": "x@example.com", "display_name": "x", "agree_terms": True, "email_code": "123456"}
    r = api.post("/api/auth/register", json={**base, "password": "short"})
    assert r.status_code == 400 and "10" in r.json()["error"]["message"]
    r = api.post("/api/auth/register", json={**base, "email": "bad", "password": PASSWORD})
    assert r.status_code == 422 and r.json()["error"]["fields"]["email"]
    r = api.post("/api/auth/register", json={**base, "password": PASSWORD, "agree_terms": False})
    assert r.status_code == 422 and "同意" in r.json()["error"]["message"]


def test_register_requires_valid_code(api):
    body = {"email": "v@example.com", "password": PASSWORD, "display_name": "v", "agree_terms": True}
    # No code requested yet.
    assert api.post("/api/auth/register", json={**body, "email_code": "000000"}).json()["error"]["code"] == "invalid_code"
    api.post("/api/auth/register/send-code", json={"email": "v@example.com"})
    first = mail_code("v@example.com")
    # Wrong guesses are limited: after 5 the code is void even if the right one is then entered.
    wrong = "000000" if first != "000000" else "111111"
    for _ in range(5):
        assert api.post("/api/auth/register", json={**body, "email_code": wrong}).status_code == 400
    assert api.post("/api/auth/register", json={**body, "email_code": first}).json()["error"]["code"] == "invalid_code"


def test_resend_replaces_code_and_codes_expire(api):
    from app.core.ratelimit import limiter
    api.post("/api/auth/register/send-code", json={"email": "r@example.com"})
    old = mail_code("r@example.com")
    # Resending within 60 s is refused.
    assert api.post("/api/auth/register/send-code", json={"email": "r@example.com"}).status_code == 429
    limiter.reset()
    api.post("/api/auth/register/send-code", json={"email": "r@example.com"})
    new = mail_code("r@example.com")
    body = {"email": "r@example.com", "password": PASSWORD, "display_name": "r", "agree_terms": True}
    if old != new:
        assert api.post("/api/auth/register", json={**body, "email_code": old}).status_code == 400
    with SessionLocal() as db:  # expire the live code
        db.execute(update(EmailCode).where(EmailCode.email == "r@example.com", EmailCode.consumed_at.is_(None))
                   .values(expires_at=utcnow() - timedelta(seconds=1)))
        db.commit()
    assert api.post("/api/auth/register", json={**body, "email_code": new}).json()["error"]["code"] == "invalid_code"


def test_send_code_does_not_reveal_registered_emails(api):
    make_user("dup@example.com")
    a = api.post("/api/auth/register/send-code", json={"email": "DUP@example.com"})
    b = api.post("/api/auth/register/send-code", json={"email": "fresh@example.com"})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()
    with SessionLocal() as db:
        notice = db.scalars(select(EmailOutbox).where(EmailOutbox.to_email == "dup@example.com")).all()
        assert [m.template for m in notice] == ["register_existing"]  # a notice, never a code


def test_duplicate_email_case_insensitive(api):
    make_user("dup@example.com")
    # Even with a (hypothetically) valid code the account cannot be created twice.
    with SessionLocal() as db:
        from app.services import auth as auth_svc
        code = auth_svc._issue_code(db, "dup@example.com", "register", None)
        db.commit()
    r = api.post("/api/auth/register", json={"email": "DUP@example.com", "password": PASSWORD, "display_name": "x",
                                             "agree_terms": True, "email_code": code})
    assert r.status_code == 409


def test_wrong_password_and_lockout(api):
    make_user("lock@example.com")
    for _ in range(8):
        assert api.post("/api/auth/login", json={"email": "lock@example.com", "password": "wrong-pass"}).status_code == 401
    r = api.post("/api/auth/login", json={"email": "lock@example.com", "password": PASSWORD})
    assert r.status_code == 423


def test_login_rate_limited(api):
    make_user("rl@example.com")
    codes = [api.post("/api/auth/login", json={"email": "rl@example.com", "password": "nope"}).status_code for _ in range(11)]
    assert 429 in codes


def test_spoofed_real_ip_does_not_bypass_ip_limit(api):
    # Without PC_TRUST_PROXY_HEADERS, a client-supplied X-Real-IP must be ignored.
    codes = []
    for i in range(22):
        r = api.post("/api/auth/login", json={"email": f"nobody{i}@example.com", "password": "nope"},
                     headers={"X-Real-IP": f"10.0.0.{i}"})
        codes.append(r.status_code)
    assert codes[-1] == 429


def test_csrf_header_required():
    make_user("c@example.com")
    raw = Api()
    raw.c.headers.pop("X-Requested-With")
    r = raw.post("/api/auth/login", json={"email": "c@example.com", "password": PASSWORD})
    assert r.status_code == 403 and r.json()["error"]["code"] == "csrf"


def test_foreign_origin_rejected(api):
    make_user("o@example.com")
    r = api.post("/api/auth/login", json={"email": "o@example.com", "password": PASSWORD},
                 headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_password_reset_flow(api):
    make_user("reset@example.com")
    a = api.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
    # unknown email: same response, nothing sent (no enumeration)
    b = api.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()
    with SessionLocal() as db:
        assert db.scalars(select(EmailOutbox).where(EmailOutbox.to_email == "nobody@example.com")).all() == []
    code = mail_code("reset@example.com", "reset_code")
    other = login(Api(), "reset@example.com")
    r = api.post("/api/auth/reset-password", json={"email": "reset@example.com", "code": code, "new_password": "An0ther-Pass!"})
    assert r.status_code == 200, r.text
    # single use, and existing sessions are signed out
    assert api.post("/api/auth/reset-password", json={"email": "reset@example.com", "code": code,
                                                      "new_password": "Third-Pass-99"}).status_code == 400
    assert other.get("/api/auth/me").json()["user"] is None
    assert api.post("/api/auth/login", json={"email": "reset@example.com", "password": "An0ther-Pass!"}).status_code == 200


def test_production_without_email_service_refuses_honestly(api, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "env", "production")
    make_user("p@example.com")
    for path, email in (("/api/auth/register/send-code", "new@example.com"), ("/api/auth/forgot-password", "p@example.com"),
                        ("/api/auth/forgot-password", "nobody@example.com")):
        r = api.post(path, json={"email": email})
        assert r.status_code == 503 and r.json()["error"]["code"] == "email_unavailable"
    with SessionLocal() as db:
        assert db.scalars(select(EmailOutbox)).all() == []


def test_smtp_delivery_records_outcome_and_redacts_codes(api, monkeypatch):
    from app.services import notify
    s = get_settings()
    monkeypatch.setattr(s, "email_mode", "smtp")
    monkeypatch.setattr(s, "smtp_host", "smtp.test")
    monkeypatch.setattr(s, "smtp_from", "ClauBridge <noreply@test.example>")
    sent = []
    monkeypatch.setattr(notify, "smtp_send", lambda to, subject, body: sent.append((to, body)))
    monkeypatch.setattr(notify.worker, "submit", lambda oid, body: notify.deliver(oid, body))
    assert api.post("/api/auth/register/send-code", json={"email": "s@example.com"}).status_code == 200
    assert len(sent) == 1 and sent[0][0] == "s@example.com"
    code = re.search(r"验证码：(\d{6})", sent[0][1]).group(1)
    with SessionLocal() as db:
        row = db.scalar(select(EmailOutbox).where(EmailOutbox.to_email == "s@example.com"))
        assert row.status == "sent" and row.sent_at and code not in row.body and "******" in row.body
    # A failing SMTP server is recorded as failed, never as sent.
    def boom(*a):
        raise OSError("connection refused")
    monkeypatch.setattr(notify, "smtp_send", boom)
    from app.core.ratelimit import limiter
    limiter.reset()
    api.post("/api/auth/forgot-password", json={"email": "s@example.com"})  # unknown: nothing to send
    make_user("t@example.com")
    api.post("/api/auth/forgot-password", json={"email": "t@example.com"})
    with SessionLocal() as db:
        row = db.scalar(select(EmailOutbox).where(EmailOutbox.to_email == "t@example.com"))
        assert row.status == "failed" and "connection refused" in row.last_error


def test_change_password_revokes_other_sessions(customer):
    other = login(Api(), "alice@example.com")
    r = customer.post("/api/me/password", json={"current_password": PASSWORD, "new_password": "Brand-New-Pass1"})
    assert r.status_code == 200
    assert customer.get("/api/me/overview").status_code == 200
    assert other.get("/api/me/overview").status_code == 401


def test_session_listing_and_revocation(customer):
    other = login(Api(), "alice@example.com")
    items = customer.get("/api/me/sessions").json()["items"]
    assert len(items) == 2 and sum(i["current"] for i in items) == 1
    assert customer.post("/api/me/sessions/revoke-others").json()["revoked"] == 1
    assert other.get("/api/me/overview").status_code == 401


def test_disabled_user_cannot_use_session(customer, admin):
    with SessionLocal() as db:
        uid = db.scalar(select(User.id).where(User.email == "alice@example.com"))
    assert admin.patch(f"/api/admin/customers/{uid}", json={"status": "disabled"}).status_code == 200
    assert customer.get("/api/me/overview").status_code == 401


def test_customer_cannot_access_admin(customer):
    assert customer.get("/api/admin/dashboard").status_code == 403
    assert customer.get("/api/admin/customers").status_code == 403
    assert customer.patch("/api/admin/settings", json={"site_name": "x"}).status_code == 403


def test_support_role_is_limited():
    make_user("sup@example.com", role="support")
    sup = login(Api(), "sup@example.com")
    d = sup.get("/api/admin/dashboard")
    assert d.status_code == 200 and d.json()["revenue"] is None  # no financials for support
    assert sup.get("/api/admin/tickets").status_code == 200
    assert sup.patch("/api/admin/settings", json={"site_name": "x"}).status_code == 403
    assert sup.post("/api/admin/plans", json={"code": "x1", "name": "x", "period_months": 1, "price_cents": 1}).status_code == 403
    assert sup.get("/api/admin/audit").status_code == 403


def test_cross_user_isolation(customer):
    order = buy(customer)
    make_user("eve@example.com")
    eve = login(Api(), "eve@example.com")
    assert eve.get(f"/api/me/orders/{order['id']}").status_code == 404
    assert eve.get(f"/api/me/subscriptions/{order['subscription_id']}").status_code == 404
    assert eve.post(f"/api/me/subscriptions/{order['subscription_id']}/credential/reveal").status_code == 404
    assert eve.post("/api/me/orders", json={"plan_id": order["plan_id"], "subscription_id": order["subscription_id"]}).status_code == 404
    t = customer.post("/api/me/tickets", json={"subject": "你好", "category": "other", "body": "测试一下工单"}).json()["ticket"]
    assert eve.get(f"/api/me/tickets/{t['id']}").status_code == 404
    assert eve.post(f"/api/me/tickets/{t['id']}/reply", json={"body": "hi"}).status_code == 404


def test_internal_ticket_notes_hidden_from_customer(customer, admin):
    t = customer.post("/api/me/tickets", json={"subject": "账单问题", "category": "billing", "body": "请帮我看看订单"}).json()["ticket"]
    admin.post(f"/api/admin/tickets/{t['id']}/reply", json={"body": "内部：疑似重复下单", "internal": True})
    admin.post(f"/api/admin/tickets/{t['id']}/reply", json={"body": "你好，已经帮你核对。"})
    msgs = customer.get(f"/api/me/tickets/{t['id']}").json()["ticket"]["messages"]
    bodies = [m["body"] for m in msgs]
    assert "内部：疑似重复下单" not in bodies and "你好，已经帮你核对。" in bodies
    assert all(m["author_name"] in ("alice", "客服团队") for m in msgs)


def test_last_owner_cannot_be_demoted(admin):
    make_user("owner2@example.com", role="admin")
    with SessionLocal() as db:
        boss = db.scalar(select(User).where(User.email == "boss@example.com"))
    assert admin.put(f"/api/admin/users/{boss.id}/role", json={"role": "customer"}).status_code == 403  # self


def test_no_secrets_in_serialized_user(customer):
    me = customer.get("/api/auth/me").json()["user"]
    assert "password_hash" not in me and "failed_login_count" not in me


def test_only_owner_and_customer_roles_are_assignable(admin):
    r = admin.post("/api/admin/staff", json={"email": "s1@example.com", "display_name": "s", "role": "support", "password": "Owner-Pass-2026"})
    assert r.status_code == 422
    r = admin.post("/api/admin/staff", json={"email": "o2@example.com", "display_name": "o", "password": "Owner-Pass-2026"})
    assert r.status_code == 200, r.text
    with SessionLocal() as db:
        o2 = db.scalar(select(User).where(User.email == "o2@example.com"))
        assert o2.role == "owner"
    assert admin.put(f"/api/admin/users/{o2.id}/role", json={"role": "admin"}).status_code == 422
    assert admin.put(f"/api/admin/users/{o2.id}/role", json={"role": "customer"}).status_code == 200
    c = Api()
    assert c.post("/api/auth/login", json={"email": "o2@example.com", "password": "Owner-Pass-2026"}).status_code == 200
    me = c.get("/api/auth/me").json()["user"]
    assert me["role"] == "customer" and me["is_staff"] is False
