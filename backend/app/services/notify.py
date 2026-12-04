"""In-app notifications + email. Email goes through a Mailer interface; the default
implementation writes to `email_outbox` so nothing is ever sent by accident in development."""

from typing import Protocol

from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import EmailOutbox, Notification, User


class Mailer(Protocol):
    def send(self, db: Session, to: str, subject: str, body: str, template: str | None, meta: dict | None) -> None: ...


class OutboxMailer:
    def send(self, db: Session, to: str, subject: str, body: str, template: str | None = None, meta: dict | None = None) -> None:
        db.add(EmailOutbox(to_email=to, subject=subject, body=body, template=template, meta=meta, status="simulated"))


mailer: Mailer = OutboxMailer()


def notify(db: Session, user: User, kind: str, title: str, body: str, link: str | None = None,
           email: bool = False) -> None:
    db.add(Notification(user_id=user.id, kind=kind, title=title, body=body, link=link))
    if email:
        url = f"{get_settings().public_base_url}{link}" if link else get_settings().public_base_url
        text = f"{user.display_name}，你好：\n\n{body}\n\n查看详情：{url}\n\n—— 此邮件由系统自动发送，请勿直接回复。"
        mailer.send(db, user.email, title, text, template=kind, meta={"user_id": user.id})


def notify_staff(db: Session, permission: str, kind: str, title: str, body: str, link: str | None = None) -> None:
    """In-app notification to every active staff member holding `permission`."""
    from sqlalchemy import select

    from app.core.permissions import ROLE_PERMISSIONS

    roles = [r for r, perms in ROLE_PERMISSIONS.items() if permission in perms]
    for staff in db.scalars(select(User).where(User.role.in_(roles), User.status == "active")):
        db.add(Notification(user_id=staff.id, kind=kind, title=title, body=body, link=link))
