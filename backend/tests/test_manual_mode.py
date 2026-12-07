"""Production modes: staff-delivered provisioning and the production configuration guard."""

import pytest
from sqlalchemy import select

from app.core.config import Settings
from app.core.db import SessionLocal
from app.models import Notification
from app.providers.provisioning import ManualProvisioner
from app.services import subscriptions
from tests.conftest import buy


@pytest.fixture
def manual(monkeypatch):
    monkeypatch.setattr(subscriptions, "provisioner", ManualProvisioner())


def staff_kinds() -> list[str]:
    with SessionLocal() as db:
        return [n.kind for n in db.scalars(select(Notification)).all()]


def test_paid_order_waits_for_staff_then_customer_sees_details(manual, customer, admin):
    order = buy(customer)
    sid = order["subscription_id"]
    sub = customer.get(f"/api/me/subscriptions/{sid}").json()["subscription"]
    assert sub["status"] == "active" and sub["service"]["status"] == "provisioning"
    assert not sub["service"]["simulated"]
    assert "service_pending" in staff_kinds()
    # Nothing to reveal until staff deliver it.
    assert customer.post(f"/api/me/subscriptions/{sid}/credential/reveal").status_code == 409

    r = admin.post(f"/api/admin/subscriptions/{sid}/credential", json={"credential": "server: a.example\nkey: abc123"})
    assert r.status_code == 200, r.text
    assert r.json()["subscription"]["service"]["status"] == "active"
    r = customer.post(f"/api/me/subscriptions/{sid}/credential/reveal")
    assert r.status_code == 200 and r.json()["credential"].startswith("server: a.example")
    assert r.json()["simulated"] is False
    assert "service_ready" in staff_kinds()


def test_customer_reset_becomes_a_staff_request(manual, customer, admin):
    sid = buy(customer)["subscription_id"]
    admin.post(f"/api/admin/subscriptions/{sid}/credential", json={"credential": "old-details"})
    r = customer.post(f"/api/me/subscriptions/{sid}/credential/rotate")
    assert r.status_code == 200 and r.json()["requested"] is True
    # The current details keep working until staff issue new ones.
    assert customer.post(f"/api/me/subscriptions/{sid}/credential/reveal").json()["credential"] == "old-details"
    assert "credential_reset_requested" in staff_kinds()


def test_only_plan_staff_can_enter_details(manual, customer):
    sid = buy(customer)["subscription_id"]
    assert customer.post(f"/api/admin/subscriptions/{sid}/credential", json={"credential": "x" * 8}).status_code in (401, 403)


def test_production_refuses_simulated_modes():
    base = dict(env="production", secret_key="k" * 40, payment_webhook_secret="w" * 20, cookie_secure=True)
    with pytest.raises(RuntimeError) as e:
        Settings(**base, payment_mode="mock", provisioner="mock").assert_production_ready()
    assert "PC_PAYMENT_MODE=manual" in str(e.value) and "PC_PROVISIONER=manual" in str(e.value)
    Settings(**base, payment_mode="manual", provisioner="manual").assert_production_ready()


def test_sales_closed_refuses_orders_until_opened(customer, admin):
    r = admin.patch("/api/admin/settings", json={"sales_open": False})
    assert r.status_code == 200, r.text
    assert customer.get("/api/public/config").json()["sales_open"] is False
    plan_id = customer.get("/api/me/plans?renewal=false").json()["items"][0]["id"]
    r = customer.post("/api/me/orders", json={"plan_id": plan_id, "subscription_id": None})
    assert r.status_code == 403 and r.json()["error"]["code"] == "sales_closed"

    assert admin.patch("/api/admin/settings", json={"sales_open": True}).status_code == 200
    assert customer.post("/api/me/orders", json={"plan_id": plan_id, "subscription_id": None}).status_code in (200, 201)
