"""Owner lifecycle controls: products, campaigns and nodes (publish, unpublish, archive, restore, delete)."""

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import AuditLog, Node, Order, Plan
from tests.conftest import buy, plan_id


def _new_plan(admin, code="pro", **kw) -> dict:
    r = admin.post("/api/admin/plans", json={"code": code, "name": code.upper(), "period_months": 1,
                                             "price_cents": 100000, "features": [], "is_active": False,
                                             "is_draft": True, **kw})
    assert r.status_code == 200, r.text
    return r.json()["plan"]


def _life(admin, pid, action, confirm=False):
    return admin.post(f"/api/admin/plans/{pid}/lifecycle", json={"action": action, "confirm": confirm})


def _codes(api) -> set[str]:
    return {p["code"] for p in api.get("/api/public/plans").json()["items"]}


def test_product_publish_unpublish_republish_and_delete_unused(admin, customer):
    p = _new_plan(admin)
    assert "pro" not in _codes(customer)
    assert _life(admin, p["id"], "publish").json()["plan"]["state"] == "published"
    assert "pro" in _codes(customer)
    assert _life(admin, p["id"], "unpublish").json()["plan"]["state"] == "unpublished"
    assert "pro" not in _codes(customer)
    assert _life(admin, p["id"], "publish").json()["plan"]["state"] == "published"  # republish
    assert _life(admin, p["id"], "to_draft").json()["plan"]["state"] == "draft"     # never used
    assert admin.delete(f"/api/admin/plans/{p['id']}").status_code == 200
    with SessionLocal() as db:
        assert db.scalar(select(Plan).where(Plan.code == "pro")) is None
        assert {"plan.publish", "plan.unpublish", "plan.to_draft", "plan.delete"} <= {a.action for a in db.scalars(select(AuditLog))}


def test_used_product_is_archived_not_deleted_and_history_is_kept(admin, customer):
    order = buy(customer)
    mid = plan_id("monthly")
    r = admin.delete(f"/api/admin/plans/{mid}")
    assert r.status_code == 409 and r.json()["error"]["code"] == "plan_in_use"
    assert _life(admin, mid, "to_draft").json()["error"]["code"] == "plan_in_use"
    # Unpublishing with an active subscription needs an explicit confirmation.
    r = _life(admin, mid, "unpublish")
    assert r.status_code == 409 and r.json()["error"]["code"] == "confirm_required"
    assert r.json()["error"]["active_subscriptions"] == 1
    assert _life(admin, mid, "archive", confirm=True).json()["plan"]["state"] == "archived"
    assert _life(admin, mid, "publish").json()["error"]["code"] == "plan_archived"
    # The customer's order and subscription are untouched.
    assert customer.get(f"/api/me/orders/{order['id']}").json()["order"]["status"] == "paid"
    sub = customer.get(f"/api/me/subscriptions/{order['subscription_id']}").json()["subscription"]
    assert sub["status"] == "active"
    assert _life(admin, mid, "restore").json()["plan"]["state"] == "unpublished"
    assert _life(admin, mid, "publish").json()["plan"]["state"] == "published"


def test_campaign_duplicate_archive_restore(admin, customer):
    c = admin.post("/api/admin/campaigns", json={"name": "春季", "enabled": True, "new_customers_only": True,
                                                 "items": [{"plan_id": plan_id("monthly"), "price_cents": 40000}]}).json()["campaign"]
    buy(customer)  # uses the campaign price
    with SessionLocal() as db:
        assert db.scalar(select(Order)).promotion_id == c["id"]
    assert admin.delete(f"/api/admin/campaigns/{c['id']}").status_code == 409
    copy = admin.post(f"/api/admin/campaigns/{c['id']}/duplicate").json()["campaign"]
    assert copy["name"] == "春季（副本）" and copy["enabled"] is False and copy["items"][0]["price_cents"] == 40000
    assert copy["new_customers_only"] is True and copy["can_delete"] is True
    arch = admin.post(f"/api/admin/campaigns/{c['id']}/archive").json()["campaign"]
    assert arch["status"] == "archived" and arch["enabled"] is False
    r = admin.patch(f"/api/admin/campaigns/{c['id']}", json={"enabled": True})
    assert r.json()["error"]["code"] == "campaign_archived"
    assert admin.post(f"/api/admin/campaigns/{c['id']}/restore").json()["campaign"]["status"] == "disabled"
    assert admin.delete(f"/api/admin/campaigns/{copy['id']}").status_code == 200


def test_node_retire_restore_archive_delete(admin, customer):
    nid = admin.get("/api/admin/nodes").json()["items"][0]["id"]
    blank = admin.post("/api/admin/nodes", json={"code": "us-01", "name": "美国 01", "region": "美国",
                                                 "check_method": "simulated", "capacity": 10}).json()["node"]
    buy(customer)  # a service lands on the first node
    r = admin.post(f"/api/admin/nodes/{nid}/lifecycle", json={"action": "unpublish"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "confirm_required"
    n = admin.post(f"/api/admin/nodes/{nid}/lifecycle", json={"action": "unpublish", "confirm": True}).json()["node"]
    assert n["retired_at"] and not n["accepting_new"]
    assert nid not in {x["id"] for x in customer.get("/api/public/status").json()["nodes"]}
    assert admin.post(f"/api/admin/nodes/{nid}/lifecycle", json={"action": "archive"}).json()["node"]["archived_at"]
    assert admin.delete(f"/api/admin/nodes/{nid}").json()["error"]["code"] == "node_in_use"
    n = admin.post(f"/api/admin/nodes/{nid}/lifecycle", json={"action": "restore"}).json()["node"]
    assert n["retired_at"] is None and n["archived_at"] is None
    assert admin.delete(f"/api/admin/nodes/{blank['id']}").status_code == 200
    with SessionLocal() as db:
        assert db.get(Node, blank["id"]) is None
