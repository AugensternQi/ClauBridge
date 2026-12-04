from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import EmailOutbox, User
from tests.conftest import PASSWORD, Api, buy, login, make_user


def test_register_login_logout(api):
    r = api.post("/api/auth/register", json={"email": "New@Example.com", "password": PASSWORD, "display_name": "新用户",
                                             "account_type": "enterprise", "company_name": "测试公司", "agree_terms": True})
    assert r.status_code == 200, r.text
    u = r.json()["user"]
    assert u["email"] == "new@example.com" and u["organization"]["name"] == "测试公司"
    assert api.get("/api/auth/me").json()["user"]["email"] == "new@example.com"
    assert api.post("/api/auth/logout").status_code == 200
    assert api.get("/api/auth/me").json()["user"] is None


def test_register_validation_in_chinese(api):
    r = api.post("/api/auth/register", json={"email": "x@example.com", "password": "short", "display_name": "x",
                                             "agree_terms": True})
    assert r.status_code == 400 and "10" in r.json()["error"]["message"]
    r = api.post("/api/auth/register", json={"email": "bad", "password": PASSWORD, "display_name": "x", "agree_terms": True})
    assert r.status_code == 422 and r.json()["error"]["fields"]["email"]
    r = api.post("/api/auth/register", json={"email": "x@example.com", "password": PASSWORD, "display_name": "x",
                                             "agree_terms": False})
    assert r.status_code == 422 and "同意" in r.json()["error"]["message"]


def test_duplicate_email_case_insensitive(api):
    make_user("dup@example.com")
    r = api.post("/api/auth/register", json={"email": "DUP@example.com", "password": PASSWORD, "display_name": "x",
                                             "agree_terms": True})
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
    assert api.post("/api/auth/forgot-password", json={"email": "reset@example.com"}).status_code == 200
    # unknown email: same response, nothing sent (no enumeration)
    assert api.post("/api/auth/forgot-password", json={"email": "nobody@example.com"}).status_code == 200
    with SessionLocal() as db:
        mails = db.scalars(select(EmailOutbox).where(EmailOutbox.template == "password_reset")).all()
        assert len(mails) == 1
        token = mails[0].meta["reset_link"].split("token=")[1]
    r = api.post("/api/auth/reset-password", json={"token": token, "new_password": "An0ther-Pass!"})
    assert r.status_code == 200
    # single use
    assert api.post("/api/auth/reset-password", json={"token": token, "new_password": "Third-Pass-99"}).status_code == 400
    assert api.post("/api/auth/login", json={"email": "reset@example.com", "password": "An0ther-Pass!"}).status_code == 200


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
    assert admin.put(f"/api/admin/users/{boss.id}/role", json={"role": "admin"}).status_code == 403  # self


def test_no_secrets_in_serialized_user(customer):
    me = customer.get("/api/auth/me").json()["user"]
    assert "password_hash" not in me and "failed_login_count" not in me
