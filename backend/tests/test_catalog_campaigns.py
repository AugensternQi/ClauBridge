"""Product categories, drafts, fulfillment methods and reusable promotion campaigns."""

from datetime import timedelta

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, Order, Plan, Subscription
from app.models.base import utcnow
from tests.conftest import Api, buy, make_user, plan_id


def _public_codes(api) -> set[str]:
    return {p["code"] for p in api.get("/api/public/plans").json()["items"]}


def _max_draft(admin) -> dict:
    cat = admin.post("/api/admin/categories", json={"code": "mac-mini", "name": "独享 Mac mini"}).json()["category"]
    r = admin.post("/api/admin/plans", json={
        "code": "max", "name": "Max", "period_months": 1, "price_cents": 199800, "features": [],
        "is_active": False, "is_draft": True, "category_id": cat["id"], "fulfillment": "manual",
        "description": "内部草稿"})
    assert r.status_code == 200, r.text
    return r.json()["plan"]


def _campaign(admin, **kw) -> dict:
    body = {"name": "测试活动", "items": [{"plan_id": plan_id("monthly"), "price_cents": 50000}], **kw}
    r = admin.post("/api/admin/campaigns", json=body)
    assert r.status_code == 200, r.text
    return r.json()["campaign"]


def _quote(api, code="monthly") -> dict:
    """This customer's own quote (the public list always quotes a prospective first-time customer)."""
    return next(p for p in api.get("/api/me/plans?renewal=false").json()["items"] if p["code"] == code)["quote"]


# ---------------------------------------------------------------- products

def test_drafts_are_internal_and_not_purchasable(admin, customer):
    p = _max_draft(admin)
    assert p["is_draft"] and not p["is_active"] and p["category"]["code"] == "mac-mini"
    assert "max" not in _public_codes(customer)
    r = customer.post("/api/me/orders", json={"plan_id": p["id"], "subscription_id": None})
    assert r.status_code == 400 and r.json()["error"]["code"] == "plan_unavailable"
    # A draft can't be put on sale without leaving draft state first.
    r = admin.patch(f"/api/admin/plans/{p['id']}", json={"is_active": True})
    assert r.status_code == 400 and r.json()["error"]["code"] == "draft_not_sellable"
    assert "max" in {x["code"] for x in admin.get("/api/admin/plans").json()["items"]}


def test_hidden_category_takes_its_products_off_sale(admin, customer):
    cat = admin.post("/api/admin/categories", json={"code": "net", "name": "网络"}).json()["category"]
    admin.patch(f"/api/admin/plans/{plan_id('monthly')}", json={"category_id": cat["id"]})
    payload = customer.get("/api/public/plans").json()
    assert {c["code"] for c in payload["categories"]} == {"net"}
    admin.patch(f"/api/admin/categories/{cat['id']}", json={"is_visible": False})
    assert "monthly" not in _public_codes(customer)
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly"), "subscription_id": None})
    assert r.status_code == 400
    assert admin.delete(f"/api/admin/categories/{cat['id']}").status_code == 409  # not empty


def test_manual_fulfillment_waits_for_staff_even_with_automatic_provisioning(admin, customer):
    admin.patch(f"/api/admin/plans/{plan_id('monthly')}", json={"fulfillment": "manual"})
    sid = buy(customer)["subscription_id"]
    sub = customer.get(f"/api/me/subscriptions/{sid}").json()["subscription"]
    assert sub["service"]["status"] == "provisioning"
    assert admin.post(f"/api/admin/subscriptions/{sid}/credential", json={"credential": "host: mac-01"}).status_code == 200


# ---------------------------------------------------------------- campaigns

def test_campaign_lifecycle_prices_and_order_protection(admin):
    make_user("old@example.com")
    c = Api(); c.post("/api/auth/login", json={"email": "old@example.com", "password": "Str0ng-Pass!"})
    buy(c)  # now an existing customer: regular price unless a campaign applies
    assert _quote(c)["price_type"] == "regular"

    camp = _campaign(admin, hold_minutes=15)
    assert camp["status"] == "disabled" and _quote(c)["amount_cents"] == 69900

    r = admin.patch(f"/api/admin/campaigns/{camp['id']}", json={"enabled": True})
    assert r.json()["campaign"]["status"] == "active"
    q = _quote(c)
    assert q["price_type"] == "campaign" and q["amount_cents"] == 50000 and q["promotion_name"] == "测试活动"

    order = c.post("/api/me/orders", json={"plan_id": plan_id("monthly"), "subscription_id": None}).json()["order"]
    assert order["amount_cents"] == 50000 and order["price_type"] == "campaign"
    with SessionLocal() as db:
        o = db.get(Order, order["id"])
        assert o.promotion_id == camp["id"] and o.plan_snapshot["promotion_name"] == "测试活动"
        assert o.expires_at <= utcnow() + timedelta(minutes=15, seconds=5)

    # Price edits and switching off affect new quotes only; the open order keeps its locked price.
    admin.patch(f"/api/admin/campaigns/{camp['id']}", json={"items": [{"plan_id": plan_id("monthly"), "price_cents": 40000}]})
    admin.patch(f"/api/admin/campaigns/{camp['id']}", json={"enabled": False})
    assert _quote(c)["price_type"] == "regular"
    r = c.post(f"/api/me/orders/{order['id']}/mock-pay", json={"succeed": True})
    assert r.status_code == 200 and r.json()["order"]["amount_cents"] == 50000

    assert admin.delete(f"/api/admin/campaigns/{camp['id']}").status_code == 409  # used by an order
    with SessionLocal() as db:
        actions = {a.action for a in db.scalars(select(AuditLog)).all()}
    assert {"campaign.create", "campaign.update"} <= actions


def test_campaign_window_restores_regular_prices_automatically(admin, customer):
    now = utcnow()
    camp = _campaign(admin, enabled=True, starts_at=(now + timedelta(hours=1)).isoformat(),
                     ends_at=(now + timedelta(hours=2)).isoformat(), show_countdown=True)
    assert camp["status"] == "scheduled" and _quote(customer)["price_type"] == "intro"
    r = admin.patch(f"/api/admin/campaigns/{camp['id']}", json={
        "starts_at": (now - timedelta(hours=2)).isoformat(), "ends_at": (now + timedelta(hours=1)).isoformat()})
    assert r.json()["campaign"]["status"] == "active"
    payload = customer.get("/api/public/plans").json()
    assert payload["campaigns"][0]["show_countdown"] is True
    assert _quote(customer)["amount_cents"] == 50000  # lower than the 599 intro price
    admin.patch(f"/api/admin/campaigns/{camp['id']}", json={"ends_at": (now - timedelta(minutes=1)).isoformat()})
    assert _quote(customer)["price_type"] == "intro"
    assert customer.get("/api/public/plans").json()["campaigns"] == []


def test_campaign_eligibility_rules(admin, customer):
    _campaign(admin, enabled=True, new_customers_only=True)
    assert _quote(customer)["amount_cents"] == 50000
    sid = buy(customer)["subscription_id"]
    assert _quote(customer)["price_type"] == "regular"  # no longer a first-time customer
    renewal = customer.get("/api/me/plans?renewal=true").json()["items"][0]["quote"]
    assert renewal["price_type"] == "regular"  # renewals are excluded unless include_renewals
    assert sid


def test_campaign_validation_is_server_side(admin, customer):
    monthly = plan_id("monthly")
    bad = admin.post("/api/admin/campaigns", json={"name": "x", "items": [{"plan_id": monthly, "price_cents": 69900}]})
    assert bad.status_code == 400 and bad.json()["error"]["code"] == "invalid_campaign_price"
    assert admin.post("/api/admin/campaigns", json={"name": "x", "enabled": True}).json()["error"]["code"] == "campaign_without_items"
    now = utcnow()
    r = admin.post("/api/admin/campaigns", json={"name": "x", "starts_at": now.isoformat(),
                                                 "ends_at": (now - timedelta(hours=1)).isoformat()})
    assert r.json()["error"]["code"] == "invalid_campaign_window"
    r = admin.post("/api/admin/campaigns", json={"name": "x", "show_countdown": True})
    assert r.json()["error"]["code"] == "countdown_without_end"
    # Lowering the regular price below a campaign price is refused instead of silently inverting the discount.
    _campaign(admin)
    r = admin.patch(f"/api/admin/plans/{monthly}", json={"price_cents": 45000, "intro_price_cents": None})
    assert r.status_code == 400 and r.json()["error"]["code"] == "campaign_price_conflict"
    # Customers can neither read nor change campaigns.
    assert customer.get("/api/admin/campaigns").status_code == 403
    assert customer.post("/api/admin/campaigns", json={"name": "x"}).status_code == 403


def test_launch_promotion_stays_separate(admin, customer):
    _campaign(admin, enabled=True)
    r = admin.get("/api/admin/promotion")
    assert r.status_code == 200 and r.json()["state"]["status"] == "not_scheduled"
    with SessionLocal() as db:
        assert db.scalar(select(Subscription)) is None
        assert db.scalar(select(Plan).where(Plan.code == "monthly")).intro_price_cents == 59900
