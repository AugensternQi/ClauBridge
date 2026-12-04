"""Introductory pricing, the one-time launch promotion, eligibility, price locking and renewals."""

from datetime import timedelta

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Notification, Order, Plan, User
from app.models.base import utcnow
from app.services import pricing
from app.services.site_settings import SiteConfig
from tests.conftest import Api, buy, login, make_user, plan_id

MONTHLY_REGULAR, MONTHLY_INTRO, PROMO, ANNUAL = 69900, 59900, 49900, 700000


def set_launch(admin, minutes_ago: float | None) -> dict:
    at = None if minutes_ago is None else (utcnow() - timedelta(minutes=minutes_ago)).isoformat()
    r = admin.patch("/api/admin/promotion", json={"launch_at": at})
    assert r.status_code == 200, r.text
    return r.json()


def order(api, code="monthly", subscription_id=None, key=None):
    headers = {"Idempotency-Key": key} if key else {}
    r = api.post("/api/me/orders", json={"plan_id": plan_id(code), "subscription_id": subscription_id}, headers=headers)
    assert r.status_code == 200, r.text
    return r.json()["order"]


def pay(api, order_id):
    r = api.post(f"/api/me/orders/{order_id}/mock-pay", json={"succeed": True})
    assert r.status_code == 200, r.text
    return r.json()


def quotes(api, renewal=False) -> dict:
    data = api.get(f"/api/me/plans?renewal={'true' if renewal else 'false'}").json()
    return {i["code"]: i["quote"] for i in data["items"]}


# ------------------------------------------------------------------ promo window (pure)

def test_promo_window_boundaries_are_exact():
    start = utcnow().replace(microsecond=0)
    cfg = SiteConfig(launch_at=start, launch_promo_minutes=60)
    assert pricing.promo_state(cfg, start - timedelta(seconds=1)).status == "scheduled"
    assert pricing.promo_state(cfg, start).status == "active"
    active = pricing.promo_state(cfg, start + timedelta(minutes=59, seconds=59))
    assert active.status == "active" and active.seconds_left == 1
    assert pricing.promo_state(cfg, start + timedelta(minutes=60)).status == "ended"
    assert pricing.promo_state(cfg, start + timedelta(days=30)).status == "ended"


def test_promo_never_starts_by_itself():
    cfg = SiteConfig()
    assert cfg.launch_at is None
    assert pricing.promo_state(cfg, utcnow()).status == "not_scheduled"
    assert pricing.promo_state(SiteConfig(launch_at=utcnow(), launch_promo_enabled=False), utcnow()).status == "disabled"


# ------------------------------------------------------------------ public prices

def test_public_prices_before_launch(api):
    data = api.get("/api/public/plans").json()
    assert data["promo"]["status"] == "not_scheduled" and data["promo"]["ends_at"] is None
    m = next(i for i in data["items"] if i["code"] == "monthly")
    a = next(i for i in data["items"] if i["code"] == "annual")
    assert m["price_cents"] == MONTHLY_REGULAR and m["intro_price_cents"] == MONTHLY_INTRO
    assert m["quote"] == {**m["quote"], "amount_cents": MONTHLY_INTRO, "price_type": "intro",
                          "regular_price_cents": MONTHLY_REGULAR}
    assert a["quote"]["amount_cents"] == ANNUAL and a["quote"]["price_type"] == "regular"


def test_public_prices_during_promo_show_offer_and_countdown(api, admin):
    set_launch(admin, minutes_ago=10)
    data = api.get("/api/public/plans").json()
    assert data["promo"]["status"] == "active"
    assert 49 * 60 <= data["promo"]["seconds_left"] <= 50 * 60
    m = next(i for i in data["items"] if i["code"] == "monthly")
    assert m["quote"]["amount_cents"] == PROMO and m["quote"]["price_type"] == "launch_promo"
    assert m["quote"]["intro_price_cents"] == MONTHLY_INTRO  # the "was" price shown next to the offer
    assert m["quote"]["regular_price_cents"] == MONTHLY_REGULAR  # renewals stay transparent
    a = next(i for i in data["items"] if i["code"] == "annual")
    assert a["quote"]["amount_cents"] == ANNUAL  # annual is never discounted by the launch offer
    # The annual saving is always against the regular monthly price; the "first year" figure uses the
    # price this visitor would really pay for month one, so it never overstates the saving.
    assert a["compare"]["saving_cents"] == MONTHLY_REGULAR * 12 - ANNUAL
    assert a["compare"]["first_period_saving_cents"] == PROMO + MONTHLY_REGULAR * 11 - ANNUAL


def test_annual_first_year_comparison_follows_viewer_quote(customer, api):
    pub = next(i for i in api.get("/api/public/plans").json()["items"] if i["code"] == "annual")
    assert pub["compare"]["first_period_saving_cents"] == MONTHLY_INTRO + MONTHLY_REGULAR * 11 - ANNUAL
    buy(customer)  # pays too
    me = customer.get("/api/me/plans").json()
    a = next(i for i in me["items"] if i["code"] == "annual")
    # An existing customer gets no introductory month, so both figures equal the regular comparison.
    assert a["compare"]["first_period_saving_cents"] == a["compare"]["saving_cents"]


# ------------------------------------------------------------------ orders & eligibility

def test_first_order_is_intro_and_renewal_is_regular(customer):
    first = buy(customer)
    assert first["amount_cents"] == MONTHLY_INTRO and first["price_type"] == "intro"
    assert first["regular_price_cents"] == MONTHLY_REGULAR
    assert quotes(customer, renewal=True)["monthly"]["amount_cents"] == MONTHLY_REGULAR
    renewal = buy(customer, subscription_id=first["subscription_id"])
    assert renewal["amount_cents"] == MONTHLY_REGULAR and renewal["price_type"] == "regular"
    again = buy(customer, subscription_id=first["subscription_id"])
    assert again["amount_cents"] == MONTHLY_REGULAR


def test_existing_customer_gets_no_second_intro(customer):
    buy(customer, "annual")
    assert quotes(customer)["monthly"] == {**quotes(customer)["monthly"], "amount_cents": MONTHLY_REGULAR,
                                           "price_type": "regular", "first_time_customer": False}
    second = buy(customer, "monthly")
    assert second["amount_cents"] == MONTHLY_REGULAR


def test_refund_and_rebuy_does_not_restore_intro(customer, admin):
    first = buy(customer)
    r = admin.post(f"/api/admin/orders/{first['id']}/refund",
                   json={"amount_cents": MONTHLY_INTRO, "reason": "测试", "terminate_subscription": True})
    assert r.status_code == 200, r.text
    assert buy(customer)["amount_cents"] == MONTHLY_REGULAR


def test_unpaid_or_failed_orders_keep_eligibility(customer):
    o = order(customer)
    r = customer.post(f"/api/me/orders/{o['id']}/mock-pay", json={"succeed": False})
    assert r.json()["outcome"] == "failed_recorded"
    customer.post(f"/api/me/orders/{o['id']}/cancel")
    assert order(customer)["amount_cents"] == MONTHLY_INTRO


def test_launch_promo_order_locks_price_with_short_hold(customer, admin):
    set_launch(admin, minutes_ago=1)
    o = order(customer)
    assert o["amount_cents"] == PROMO and o["price_type"] == "launch_promo"
    assert 14 * 60 <= o["seconds_to_expiry"] <= 15 * 60  # promo hold, shorter than the normal 30 minutes
    # The window closes before payment: the locked price is still honoured.
    set_launch(admin, minutes_ago=61)
    assert order(customer)["id"] == o["id"]  # still-valid locked order is reused, not repriced upward
    paid = pay(customer, o["id"])["order"]
    assert paid["status"] == "paid" and paid["amount_cents"] == PROMO
    # Renewal after the promotional first month is at the regular price.
    assert buy(customer, subscription_id=paid["subscription_id"])["amount_cents"] == MONTHLY_REGULAR


def test_after_promo_new_customers_get_intro_price(customer, admin):
    set_launch(admin, minutes_ago=60)  # exactly one hour ago: window is over
    o = order(customer)
    assert o["amount_cents"] == MONTHLY_INTRO and o["price_type"] == "intro"
    assert 29 * 60 <= o["seconds_to_expiry"] <= 30 * 60


def test_scheduled_launch_does_not_discount_yet(customer, admin):
    set_launch(admin, minutes_ago=-30)  # 30 minutes in the future
    state = admin.get("/api/admin/promotion").json()["state"]
    assert state["status"] == "scheduled"
    assert order(customer)["amount_cents"] == MONTHLY_INTRO


def test_stale_intro_order_is_superseded_when_promo_starts(customer, admin):
    old = order(customer)
    assert old["amount_cents"] == MONTHLY_INTRO
    set_launch(admin, minutes_ago=0)
    new = order(customer)
    assert new["id"] != old["id"] and new["amount_cents"] == PROMO
    assert customer.get(f"/api/me/orders/{old['id']}").json()["order"]["status"] == "cancelled"


def test_promo_does_not_apply_to_renewals_or_existing_customers(customer, admin):
    first = buy(customer)
    set_launch(admin, minutes_ago=5)
    assert quotes(customer)["monthly"]["amount_cents"] == MONTHLY_REGULAR
    assert buy(customer, subscription_id=first["subscription_id"])["amount_cents"] == MONTHLY_REGULAR


def test_disabled_promo_charges_intro(customer, admin):
    set_launch(admin, minutes_ago=5)
    assert admin.patch("/api/admin/promotion", json={"launch_promo_enabled": False}).status_code == 200
    assert order(customer)["amount_cents"] == MONTHLY_INTRO


def test_only_one_discounted_order_open_at_a_time(customer, admin):
    annual = plan_id("annual")
    assert admin.patch(f"/api/admin/plans/{annual}", json={"intro_price_cents": 650000}).status_code == 200
    m = order(customer, "monthly")
    a = order(customer, "annual")
    assert a["price_type"] == "intro" and a["amount_cents"] == 650000
    assert customer.get(f"/api/me/orders/{m['id']}").json()["order"]["status"] == "cancelled"


def test_late_discounted_payment_after_other_purchase_alerts_staff(customer, admin):
    intro = order(customer, "monthly")
    buy(customer, "annual")  # now an existing customer
    r = admin.post(f"/api/admin/orders/{intro['id']}/confirm-payment", json={"note": "补登"})
    assert r.status_code == 200 and r.json()["outcome"] == "applied"
    with SessionLocal() as db:
        assert db.scalar(select(Notification).where(Notification.kind == "discount_review"))


def test_price_lock_survives_admin_price_change(customer, admin):
    o = order(customer)
    monthly = plan_id("monthly")
    assert admin.patch(f"/api/admin/plans/{monthly}", json={"intro_price_cents": 55900}).status_code == 200
    assert pay(customer, o["id"])["order"]["amount_cents"] == MONTHLY_INTRO
    with SessionLocal() as db:
        snap = db.get(Order, o["id"]).plan_snapshot
        assert snap["charged_cents"] == MONTHLY_INTRO and snap["regular_price_cents"] == MONTHLY_REGULAR


def test_client_cannot_choose_price(customer):
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly"), "amount_cents": 1,
                                              "price_type": "launch_promo"})
    assert r.status_code == 200 and r.json()["order"]["amount_cents"] == MONTHLY_INTRO


# ------------------------------------------------------------------ admin controls

def test_launch_now_runs_once(admin):
    r = admin.post("/api/admin/promotion/launch")
    assert r.status_code == 200 and r.json()["state"]["status"] == "active"
    assert 59 * 60 <= r.json()["state"]["seconds_left"] <= 3600
    again = admin.post("/api/admin/promotion/launch")
    assert again.status_code == 409 and again.json()["error"]["code"] == "already_launched"


def test_promotion_validation(admin):
    assert admin.patch("/api/admin/promotion", json={"launch_promo_price_cents": MONTHLY_INTRO}).status_code == 400
    assert admin.patch("/api/admin/promotion", json={"launch_promo_plan_code": "nope"}).status_code == 400
    assert admin.patch("/api/admin/promotion", json={"launch_at": "2026-12-04T10:00:00"}).status_code in (400, 422)
    monthly = plan_id("monthly")
    assert admin.patch(f"/api/admin/plans/{monthly}", json={"intro_price_cents": MONTHLY_REGULAR}).status_code == 400
    # clearing the intro price is allowed: first month then costs the regular price
    r = admin.patch(f"/api/admin/plans/{monthly}", json={"intro_price_cents": None})
    assert r.status_code == 200 and r.json()["plan"]["intro_price_cents"] is None
    # promotion keys can't be changed through the generic settings page
    r = admin.patch("/api/admin/settings", json={"launch_at": utcnow().isoformat()})
    assert r.status_code == 400 and r.json()["error"]["code"] == "promo_settings_elsewhere"
    audit = admin.get("/api/admin/audit").json()["items"]
    assert any(a["action"] == "plan.update" for a in audit)


def test_only_plan_managers_control_the_promotion(customer):
    assert customer.patch("/api/admin/promotion", json={"launch_at": None}).status_code == 403
    assert customer.post("/api/admin/promotion/launch").status_code == 403
    make_user("helper@example.com", role="support")
    support = login(Api(), "helper@example.com")
    assert support.post("/api/admin/promotion/launch").status_code == 403
    with SessionLocal() as db:
        assert db.scalar(select(Plan).where(Plan.code == "monthly")).intro_price_cents == MONTHLY_INTRO
        assert db.scalar(select(User).where(User.email == "helper@example.com")).role == "support"
