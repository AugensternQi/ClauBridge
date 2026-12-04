from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta

from sqlalchemy import func, select

from app.core.db import SessionLocal
from app.models import Notification, Order, Payment, ReminderLog, ServiceAccount, Subscription
from app.models.base import utcnow
from app.providers.payments import mock_provider
from app.providers.provisioning import MockProvisioner
from app.services import subscriptions as subs
from app.services.jobs import run_cycle
from tests.conftest import Api, buy, plan_id


def _sub(sid: int) -> Subscription:
    with SessionLocal() as db:
        s = db.get(Subscription, sid)
        _ = (s.service, s.plan)
        return s


def test_full_purchase_activates_and_provisions(customer):
    order = buy(customer, "monthly")
    assert order["status"] == "paid" and order["amount_cents"] == 59900
    detail = customer.get(f"/api/me/subscriptions/{order['subscription_id']}").json()
    s = detail["subscription"]
    assert s["status"] == "active" and s["service"]["status"] == "active" and s["service"]["simulated"]
    assert 27 <= s["days_left"] <= 31
    cred = customer.post(f"/api/me/subscriptions/{s['id']}/credential/reveal").json()
    assert cred["credential"].startswith("SIMULATED-")
    with SessionLocal() as db:
        raw = db.scalar(select(ServiceAccount.credential_encrypted))
        assert "SIMULATED-" not in raw  # encrypted at rest
    rot = customer.post(f"/api/me/subscriptions/{s['id']}/credential/rotate")
    assert rot.status_code == 200
    assert customer.post(f"/api/me/subscriptions/{s['id']}/credential/reveal").json()["credential"] != cred["credential"]


def test_price_comes_from_server_not_client(customer):
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("annual"), "amount_cents": 1})
    assert r.json()["order"]["amount_cents"] == 700000


def test_public_plans_compute_annual_savings(api):
    items = api.get("/api/public/plans").json()["items"]
    annual = next(i for i in items if i["code"] == "annual")
    # Baseline is the regular (recurring) monthly price ¥699 × 12 = ¥8,388.
    assert annual["compare"]["vs_monthly_total_cents"] == 838800
    assert annual["compare"]["saving_cents"] == 138800
    assert annual["compare"]["zhe"] == 8.35
    assert annual["compare"]["discount_percent"] == 16.55
    # First year for a new monthly customer: ¥599 + 11 × ¥699 = ¥8,288.
    assert annual["compare"]["first_period_vs_monthly_total_cents"] == 828800
    assert annual["compare"]["first_period_saving_cents"] == 128800
    assert annual["monthly_equivalent_cents"] == 58333


def test_order_idempotency_key(customer):
    pid = plan_id("monthly")
    a = customer.post("/api/me/orders", json={"plan_id": pid}, headers={"Idempotency-Key": "k1"}).json()
    b = customer.post("/api/me/orders", json={"plan_id": pid}, headers={"Idempotency-Key": "k1"}).json()
    assert a["order"]["id"] == b["order"]["id"] and a["created"] and not b["created"]
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("annual")}, headers={"Idempotency-Key": "k1"})
    assert r.status_code == 409


def test_open_order_reused_without_key(customer):
    pid = plan_id("monthly")
    a = customer.post("/api/me/orders", json={"plan_id": pid}).json()["order"]
    b = customer.post("/api/me/orders", json={"plan_id": pid}).json()["order"]
    assert a["id"] == b["id"]


def test_concurrent_order_creation_creates_one(customer):
    pid = plan_id("monthly")
    with ThreadPoolExecutor(8) as ex:
        ids = list(ex.map(lambda _: customer.post("/api/me/orders", json={"plan_id": pid}).json()["order"]["id"], range(8)))
    assert len(set(ids)) == 1


def test_webhook_signature_and_idempotency(customer, api):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    body, headers = mock_provider.simulate(o["order_no"], o["amount_cents"], True)
    bad = api.post("/api/payments/webhook/mock", content=body, headers={"x-mock-signature": "0" * 64})
    assert bad.status_code == 400
    # deliver the same event 5 times concurrently — exactly one payment and one subscription
    with ThreadPoolExecutor(5) as ex:
        outs = list(ex.map(lambda _: Api().post("/api/payments/webhook/mock", content=body, headers=headers).json()["outcome"], range(5)))
    assert outs.count("applied") == 1 and set(outs) <= {"applied", "duplicate"}
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(Payment)) == 1
        assert db.scalar(select(func.count()).select_from(Subscription)) == 1


def test_amount_mismatch_does_not_activate(customer, api):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    body, headers = mock_provider.simulate(o["order_no"], 100, True)
    assert api.post("/api/payments/webhook/mock", content=body, headers=headers).json()["outcome"] == "mismatch"
    assert customer.get(f"/api/me/orders/{o['id']}").json()["order"]["status"] == "pending"


def test_double_payment_is_flagged_not_double_applied(customer, api):
    o = buy(customer)
    body, headers = mock_provider.simulate(o["order_no"], o["amount_cents"], True)
    assert api.post("/api/payments/webhook/mock", content=body, headers=headers).json()["outcome"] == "double_paid"
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(Subscription)) == 1


def test_failed_payment_keeps_order_pending(customer):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    r = customer.post(f"/api/me/orders/{o['id']}/mock-pay", json={"succeed": False}).json()
    assert r["outcome"] == "failed_recorded" and r["order"]["status"] == "pending"


def test_renewal_extends_from_period_end(customer):
    o = buy(customer, "monthly")
    sid = o["subscription_id"]
    end1 = _sub(sid).current_period_end
    buy(customer, "annual", subscription_id=sid)
    s = _sub(sid)
    assert s.current_period_end == subs.add_months(end1, 12)
    assert s.plan.code == "annual"


def test_expiry_retention_and_reactivation(customer):
    o = buy(customer)
    sid = o["subscription_id"]
    with SessionLocal() as db:
        s = db.get(Subscription, sid)
        s.current_period_end = utcnow() - timedelta(minutes=1)
        db.commit()
    run_cycle()
    s = _sub(sid)
    assert s.status == "expired" and s.service.status == "suspended"
    assert customer.post(f"/api/me/subscriptions/{sid}/credential/reveal").status_code == 409
    # past retention window → service terminated, credential wiped
    with SessionLocal() as db:
        db.get(Subscription, sid).current_period_end = utcnow() - timedelta(days=30)
        db.commit()
    run_cycle()
    s = _sub(sid)
    assert s.service.status == "terminated" and s.service.credential_encrypted is None
    # renewal re-provisions and the new term starts now (not from the old end date)
    buy(customer, "monthly", subscription_id=sid)
    s = _sub(sid)
    assert s.status == "active" and s.service.status == "active"
    assert s.current_period_end > utcnow() + timedelta(days=27)


def test_reminders_sent_once_per_window(customer):
    o = buy(customer)
    sid = o["subscription_id"]
    with SessionLocal() as db:
        db.get(Subscription, sid).current_period_end = utcnow() + timedelta(days=2)
        db.commit()
    run_cycle()
    run_cycle()
    with SessionLocal() as db:
        kinds = db.scalars(select(ReminderLog.kind).where(ReminderLog.subscription_id == sid)).all()
        assert kinds == ["d3"]
        n = db.scalar(select(func.count()).select_from(Notification).where(Notification.kind == "renewal_reminder"))
        assert n == 1


def test_reminders_respect_opt_out(customer):
    o = buy(customer)
    sid = o["subscription_id"]
    customer.put(f"/api/me/subscriptions/{sid}/reminders", json={"enabled": False})
    with SessionLocal() as db:
        db.get(Subscription, sid).current_period_end = utcnow() + timedelta(days=2)
        db.commit()
    run_cycle()
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(ReminderLog)) == 0


def test_pending_orders_expire(customer):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    with SessionLocal() as db:
        db.get(Order, o["id"]).expires_at = utcnow() - timedelta(seconds=1)
        db.commit()
    run_cycle()
    assert customer.get(f"/api/me/orders/{o['id']}").json()["order"]["status"] == "expired"
    assert customer.post(f"/api/me/orders/{o['id']}/mock-pay", json={"succeed": True}).status_code == 409


def test_cancel_order_and_invalid_transitions(customer):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    assert customer.post(f"/api/me/orders/{o['id']}/cancel").json()["order"]["status"] == "cancelled"
    assert customer.post(f"/api/me/orders/{o['id']}/cancel").status_code == 409


def test_manual_transfer_flow(customer, admin):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("annual")}).json()["order"]
    r = customer.post(f"/api/me/orders/{o['id']}/transfer-note", json={"note": "已转账，尾号 1234"})
    assert r.status_code == 200
    todo = admin.get("/api/admin/orders?awaiting_transfer=true").json()
    assert todo["total"] == 1
    r = admin.post(f"/api/admin/orders/{o['id']}/confirm-payment", json={"note": "已核对到账"})
    assert r.json()["outcome"] == "applied"
    # second confirm is rejected, not double-applied
    assert admin.post(f"/api/admin/orders/{o['id']}/confirm-payment", json={"note": "again"}).status_code == 409


def test_suspend_restore_extend_cancel(customer, admin):
    sid = buy(customer)["subscription_id"]
    end = _sub(sid).current_period_end
    assert admin.post(f"/api/admin/subscriptions/{sid}/suspend", json={"reason": "核查中"}).status_code == 200
    s = _sub(sid)
    assert s.status == "suspended" and s.service.status == "suspended"
    assert admin.post(f"/api/admin/subscriptions/{sid}/suspend", json={"reason": "again"}).status_code == 409
    # renewal while suspended extends time but does not lift suspension
    buy(customer, "monthly", subscription_id=sid)
    assert _sub(sid).status == "suspended"
    r = admin.post(f"/api/admin/subscriptions/{sid}/restore", json={"compensate_days": 2})
    assert r.json()["subscription"]["status"] == "active"
    s = _sub(sid)
    assert s.current_period_end == subs.add_months(end, 1) + timedelta(days=2)
    admin.post(f"/api/admin/subscriptions/{sid}/extend", json={"days": 3, "reason": "故障补偿"})
    assert _sub(sid).current_period_end == subs.add_months(end, 1) + timedelta(days=5)
    assert admin.post(f"/api/admin/subscriptions/{sid}/cancel", json={"reason": "客户要求"}).status_code == 200
    s = _sub(sid)
    assert s.status == "cancelled" and s.service.status == "terminated"
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly"), "subscription_id": sid})
    assert r.status_code == 409  # cannot renew a cancelled subscription


def test_refund_partial_then_full_with_bounds(customer, admin):
    o = buy(customer)
    oid = o["id"]
    assert admin.post(f"/api/admin/orders/{oid}/refund", json={"amount_cents": 60000, "reason": "超额"}).status_code == 400
    r = admin.post(f"/api/admin/orders/{oid}/refund", json={"amount_cents": 10000, "reason": "部分退款"},
                   headers={"Idempotency-Key": "rf1"})
    assert r.json()["order"]["status"] == "partially_refunded"
    # replay same key → same refund, no double refund
    r2 = admin.post(f"/api/admin/orders/{oid}/refund", json={"amount_cents": 10000, "reason": "部分退款"},
                    headers={"Idempotency-Key": "rf1"})
    assert r2.json()["refund"]["id"] == r.json()["refund"]["id"]
    r = admin.post(f"/api/admin/orders/{oid}/refund", json={"amount_cents": 49900, "reason": "全额", "terminate_subscription": True})
    assert r.json()["order"]["status"] == "refunded" and r.json()["order"]["refunded_cents"] == 59900
    assert _sub(o["subscription_id"]).status == "cancelled"
    assert admin.post(f"/api/admin/orders/{oid}/refund", json={"amount_cents": 1, "reason": "再退"}).status_code == 409


def test_provision_failure_does_not_lose_payment(customer, admin):
    MockProvisioner.fail_next = True
    o = buy(customer)
    s = customer.get(f"/api/me/subscriptions/{o['subscription_id']}").json()["subscription"]
    assert s["status"] == "active" and s["service"]["status"] == "failed"
    assert "上游" not in s["service"]["last_error"]  # internal error text not leaked to customer
    r = admin.post(f"/api/admin/subscriptions/{o['subscription_id']}/retry-provision")
    assert r.json()["subscription"]["service"]["status"] == "active"


def test_no_node_available_marks_failed(customer, admin):
    nid = admin.get("/api/admin/nodes").json()["items"][0]["id"]
    admin.patch(f"/api/admin/nodes/{nid}", json={"maintenance": True})
    o = buy(customer)
    s = customer.get(f"/api/me/subscriptions/{o['subscription_id']}").json()["subscription"]
    assert s["service"]["status"] == "failed"


def test_subscription_limit(customer, admin):
    admin.patch("/api/admin/settings", json={"max_subscriptions_per_user": 1})
    buy(customer)
    r = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")})
    assert r.status_code == 400 and r.json()["error"]["code"] == "subscription_limit"


def test_plan_price_change_does_not_affect_existing_orders(customer, admin):
    o = customer.post("/api/me/orders", json={"plan_id": plan_id("monthly")}).json()["order"]
    admin.patch(f"/api/admin/plans/{plan_id('monthly')}", json={"price_cents": 69900})
    r = customer.post(f"/api/me/orders/{o['id']}/mock-pay", json={"succeed": True}).json()
    assert r["outcome"] == "applied" and r["order"]["amount_cents"] == 59900


def test_dashboard_numbers_come_from_records(customer, admin):
    buy(customer, "annual")
    d = admin.get("/api/admin/dashboard").json()
    assert d["revenue"]["total_gross_cents"] == 700000
    assert d["mrr_cents"] == 58333
    assert d["subscriptions"]["active"] == 1
    assert d["customers"]["paying"] == 1


def test_audit_trail_written(customer, admin):
    sid = buy(customer)["subscription_id"]
    admin.post(f"/api/admin/subscriptions/{sid}/suspend", json={"reason": "测试"})
    actions = [a["action"] for a in admin.get("/api/admin/audit").json()["items"]]
    assert "subscription.suspend" in actions and "payment.confirmed" in actions and "order.create" in actions


def test_csv_export_neutralises_formulas(admin):
    from tests.conftest import make_user
    make_user("x@example.com", display_name="=HYPERLINK(1)")
    r = admin.get("/api/admin/export/customers.csv")
    assert r.status_code == 200 and r.text.startswith("\ufeff")
    assert "'=HYPERLINK(1)" in r.text
