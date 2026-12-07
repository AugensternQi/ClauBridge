"""Announcement visibility, scheduling and customer broadcast.

An announcement is visible to customers when it is published, its start time has passed (or none
is set) and its end time has not (or none is set). Owners can schedule both ends in advance; when
`notify_on_publish` is set, the job cycle notifies customers once the start time arrives.
"""

from datetime import datetime

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from app.models import Announcement, Subscription, User
from app.models.base import utcnow
from app.services.notify import notify


def visible(now: datetime):
    """SQL condition: what customers may see right now."""
    return and_(Announcement.is_published.is_(True),
                or_(Announcement.starts_at.is_(None), Announcement.starts_at <= now),
                or_(Announcement.ends_at.is_(None), Announcement.ends_at > now))


def state(a: Announcement, now: datetime | None = None) -> str:
    now = now or utcnow()
    if not a.is_published:
        return "draft"
    if a.ends_at and a.ends_at <= now:
        return "expired"
    if a.starts_at and a.starts_at > now:
        return "scheduled"
    return "live"


def broadcast(db: Session, a: Announcement) -> int:
    """Notify every customer with a live subscription. Runs at most once per announcement."""
    if a.notified_at:
        return 0
    users = db.scalars(select(User).join(Subscription, Subscription.user_id == User.id)
                       .where(Subscription.status.in_(("active", "suspended")), User.status == "active").distinct()).all()
    for u in users:
        notify(db, u, f"announcement_{a.level}", a.title, a.body[:500], "/status",
               email=a.level in ("maintenance", "incident"))
    a.notified_at = utcnow()
    return len(users)


def notify_due(db: Session, now: datetime | None = None) -> int:
    """Job: broadcast scheduled announcements whose start time has arrived."""
    now = now or utcnow()
    due = db.scalars(select(Announcement).where(visible(now), Announcement.notify_on_publish.is_(True),
                                                Announcement.notified_at.is_(None))).all()
    sent = 0
    for a in due:
        sent += broadcast(db, a)
    db.commit()
    return sent
