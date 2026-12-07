"""Owner-created orders, cancellation of unpaid orders, and manually granted subscriptions."""

from datetime import timedelta

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, Order, Payment, Subscription, SubscriptionEvent, User
from app.models.base import utcnow
from app.services import site_settings
from tests.conftest import buy, plan_id


def _uid(email="alice@example.com") -> int:
    with SessionLocal() as db:
        return db.scalar(select(User.id).where(User.email == email))


def _sales(open_: bool):
    with SessionLocal() as db:
        site_settings.update(db, {"sales_open": open_}, None)
        db.commit()


def test_owner_order_stays_pending_until_verified_payment(admin, customer):
    r = admin.post("/api/admin/orders", json={"user_id": _uid(), "plan_id": plan_id("monthly"), "note": "电话下单"})
    assert r.status_code == 200, r.text
    o = r.json()["order"]
    assert o["status"] == "pending" and o["created_by_staff"] and o["payments"] == []
    # The customer sees it as their own order and can pay it the normal way.
    assert customer.get(f"/api/me/orders/{o['id']}").json()["order"]["status"] == "pending"
    with SessionLocal() as db:
        assert db.scalar(select(Payment).where(Payment.order_id == o["id"])) is None
        assert db.scalar(select(AuditLog).where(AuditLog.action == "order.create_for_customer")) is not None
    # Paid only through the verified confirmation path, which records a payment.
    r = admin.post(f"/api/admin/orders/{o['id']}/confirm-payment", json={"note": "已核对银行到账流水 #123"})
    assert r.json()["order"]["status"] == "paid" and len(r.json()["order"]["payments"]) == 1


def test_owner_order_manual_price_needs_reason_and_respects_sales_switch(admin, customer):
    uid, pid = _uid(), plan_id("monthly")
    r = admin.post("/api/admin/orders", json={"user_id": uid, "plan_id": pid, "amount_cents": 50000})
    assert r.json()["error"]["code"] == "price_reason_required"
    r = admin.post("/api/admin/orders", json={"user_id": uid, "plan_id": pid, "amount_cents": 99999999, "price_reason": "x协商"})
    assert r.json()["error"]["code"] == "invalid_amount"
    r = admin.post("/api/admin/orders", json={"user_id": uid, "plan_id": pid, "amount_cents": 50000, "price_reason": "老客户协商价"})
    o = r.json()["order"]
    assert o["amount_cents"] == 50000 and o["price_type"] == "manual" and o["manual_price_reason"] == "老客户协商价"
    again = admin.post("/api/admin/orders", json={"user_id": uid, "plan_id": pid})
    assert again.status_code == 409 and again.json()["error"]["code"] == "open_order_exists"
    _sales(False)
    try:
        r = admin.post("/api/admin/orders", json={"user_id": uid, "plan_id": plan_id("annual")})
        assert r.status_code == 403 and r.json()["error"]["code"] == "sales_closed"
    finally:
        _sales(True)


def test_owner_cancels_only_unpaid_orders(admin, customer):
    o = admin.post("/api/admin/orders", json={"user_id": _uid(), "plan_id": plan_id("monthly")}).json()["order"]
    assert admin.post(f"/api/admin/orders/{o['id']}/cancel", json={"reason": ""}).status_code == 422
    r = admin.post(f"/api/admin/orders/{o['id']}/cancel", json={"reason": "客户改为年付"})
    assert r.json()["order"]["status"] == "cancelled" and r.json()["order"]["cancel_reason"] == "客户改为年付"
    paid = buy(customer, "annual")
    r = admin.post(f"/api/admin/orders/{paid['id']}/cancel", json={"reason": "试图取消"})
    assert r.status_code == 409
    with SessionLocal() as db:
        assert db.get(Order, paid["id"]).status == "paid"  # financial record untouched
    assert customer.post("/api/admin/orders", json={"user_id": _uid(), "plan_id": plan_id("monthly")}).status_code == 403


def test_grant_creates_access_without_revenue(admin, customer):
    before = admin.get("/api/admin/dashboard").json()
    start = utcnow() - timedelta(days=10)
    r = admin.post("/api/admin/subscriptions/grant", json={
        "user_id": _uid(), "plan_id": plan_id("monthly"), "months": 1, "days": 5, "starts_at": start.isoformat(),
        "grant_type": "offline_purchase", "reason": "线下签约，合同号 A-001"})
    assert r.status_code == 200, r.text
    s = r.json()["subscription"]
    assert s["status"] == "active" and s["grant_type"] == "offline_purchase"
    assert customer.get(f"/api/me/subscriptions/{s['id']}").json()["subscription"]["status"] == "active"
    with SessionLocal() as db:
        assert db.scalar(select(Order).where(Order.subscription_id == s["id"])) is None
        ev = db.scalar(select(SubscriptionEvent).where(SubscriptionEvent.subscription_id == s["id"],
                                                       SubscriptionEvent.event == "granted"))
        assert ev.detail["reason"] == "线下签约，合同号 A-001"
        assert db.scalar(select(AuditLog).where(AuditLog.action == "subscription.grant")) is not None
        sub = db.get(Subscription, s["id"])
        assert abs((sub.started_at - start).total_seconds()) < 2
    after = admin.get("/api/admin/dashboard").json()
    assert after["revenue"] == before["revenue"] and after["mrr_cents"] == before["mrr_cents"]
    assert after["subscriptions"]["active"] == before["subscriptions"]["active"] + 1


def test_grant_validation(admin, customer):
    base = {"user_id": _uid(), "plan_id": plan_id("monthly"), "grant_type": "complimentary", "reason": "测试赠送"}
    assert admin.post("/api/admin/subscriptions/grant", json={**base, "months": 0, "days": 0}).json()["error"]["code"] == "invalid_duration"
    future = (utcnow() + timedelta(days=3)).isoformat()
    assert admin.post("/api/admin/subscriptions/grant", json={**base, "months": 1, "starts_at": future}).json()["error"]["code"] == "invalid_start"
    old = (utcnow() - timedelta(days=60)).isoformat()
    assert admin.post("/api/admin/subscriptions/grant", json={**base, "months": 1, "starts_at": old}).json()["error"]["code"] == "already_expired"
    assert admin.post("/api/admin/subscriptions/grant", json={**base, "months": 1, "grant_type": "free"}).status_code == 422
    assert customer.post("/api/admin/subscriptions/grant", json={**base, "months": 1}).status_code == 403
