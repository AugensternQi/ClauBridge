"""Announcements: edit, withdraw, delete, scheduled publication and expiry."""

from datetime import timedelta

from sqlalchemy import select

from app.core.db import SessionLocal
from app.models import Announcement, AuditLog, Notification
from app.models.base import utcnow
from app.services import announcements
from tests.conftest import buy


def _titles(api) -> set[str]:
    return {a["title"] for a in api.get("/api/public/status").json()["announcements"]}


def _new(admin, **kw):
    r = admin.post("/api/admin/announcements", json={"title": "维护通知", "body": "今晚维护", "level": "maintenance", **kw})
    assert r.status_code == 200, r.text
    return r.json()


def test_edit_withdraw_republish_and_delete(admin, api):
    a = _new(admin, is_published=True)["announcement"]
    assert "维护通知" in _titles(api)
    r = admin.patch(f"/api/admin/announcements/{a['id']}", json={"title": "维护通知（更新）", "body": "改到明晚"})
    assert r.json()["announcement"]["title"] == "维护通知（更新）"
    assert "维护通知（更新）" in _titles(api)
    assert admin.patch(f"/api/admin/announcements/{a['id']}", json={"is_published": False}).json()["announcement"]["state"] == "draft"
    assert _titles(api) == set()
    assert admin.patch(f"/api/admin/announcements/{a['id']}", json={"is_published": True}).json()["announcement"]["state"] == "live"
    assert admin.delete(f"/api/admin/announcements/{a['id']}").status_code == 200
    assert _titles(api) == set()
    with SessionLocal() as db:
        assert db.get(Announcement, a["id"]) is None
        actions = [x.action for x in db.scalars(select(AuditLog).where(AuditLog.target_type == "announcement"))]
        deleted = db.scalar(select(AuditLog).where(AuditLog.action == "announcement.delete"))
    assert {"announcement.create", "announcement.update", "announcement.withdraw", "announcement.publish",
            "announcement.delete"} <= set(actions)
    assert deleted.detail["body"] == "改到明晚"  # full text kept in the audit trail


def test_scheduled_publication_expiry_and_deferred_notification(admin, customer, api):
    buy(customer)
    start, end = utcnow() + timedelta(hours=2), utcnow() + timedelta(hours=5)
    out = _new(admin, is_published=True, notify_customers=True, starts_at=start.isoformat(), ends_at=end.isoformat())
    a = out["announcement"]
    assert out["notified"] == 0 and a["state"] == "scheduled" and a["notify_on_publish"] is True
    assert _titles(api) == set()
    assert customer.get("/api/me/overview").json()["announcements"] == []
    with SessionLocal() as db:
        assert announcements.notify_due(db, utcnow()) == 0                         # not yet
        assert announcements.notify_due(db, start + timedelta(minutes=1)) == 1     # goes live: one customer
        assert announcements.notify_due(db, start + timedelta(minutes=2)) == 0     # only once
        assert db.scalar(select(Notification).where(Notification.kind == "announcement_maintenance")) is not None
        ann = db.get(Announcement, a["id"])
        assert announcements.state(ann, start + timedelta(minutes=1)) == "live"
        assert announcements.state(ann, end + timedelta(minutes=1)) == "expired"


def test_withdrawn_scheduled_announcement_never_notifies(admin, customer):
    buy(customer)
    start = utcnow() + timedelta(hours=1)
    a = _new(admin, is_published=True, notify_customers=True, starts_at=start.isoformat())["announcement"]
    admin.patch(f"/api/admin/announcements/{a['id']}", json={"is_published": False})
    with SessionLocal() as db:
        assert announcements.notify_due(db, start + timedelta(minutes=5)) == 0


def test_schedule_validation_and_permissions(admin, customer):
    now = utcnow()
    r = admin.post("/api/admin/announcements", json={"title": "x公告", "body": "内容", "starts_at": now.isoformat(),
                                                     "ends_at": (now - timedelta(hours=1)).isoformat()})
    assert r.status_code == 400 and r.json()["error"]["code"] == "invalid_schedule"
    assert customer.delete("/api/admin/announcements/1").status_code == 403
