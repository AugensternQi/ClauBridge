"""In-app notifications + email.

Every email is recorded in `email_outbox`. How it is delivered depends on PC_EMAIL_MODE:
- "outbox" (development): recorded as `simulated`; nothing leaves the machine. In production this mode
  records `unsent`, and account emails (codes) are refused outright, so nobody is told an email went out.
- "smtp": recorded as `queued` and handed to a background worker *after the transaction commits*; the
  worker sends it through SMTP and records `sent` or `failed` (with the error). Account-security emails
  (verification and reset codes) are stored redacted, so staff reading the outbox never see a usable code.
"""

import logging
import queue
import smtplib
import ssl
import threading
from datetime import timedelta
from email.message import EmailMessage
from email.utils import formataddr, make_msgid, parseaddr

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import SessionLocal
from app.models import EmailOutbox, Notification, User
from app.models.base import utcnow

log = logging.getLogger("claubridge.mail")


class EmailUnavailable(Exception):
    """No email service is configured, so an email that must reach the user cannot be sent."""


def smtp_send(to: str, subject: str, body: str) -> None:
    s = get_settings()
    name, addr = parseaddr(s.smtp_from)
    msg = EmailMessage()
    msg["From"] = formataddr((name, addr)) if name else addr
    msg["To"] = to
    msg["Subject"] = subject
    msg["Message-ID"] = make_msgid(domain=addr.split("@")[-1] if "@" in addr else None)
    msg.set_content(body)
    ctx = ssl.create_default_context()
    if s.smtp_security == "ssl":
        server: smtplib.SMTP = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout_seconds, context=ctx)
    else:
        server = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout_seconds)
    with server:
        if s.smtp_security == "starttls":
            server.starttls(context=ctx)
        if s.smtp_username:
            server.login(s.smtp_username, s.smtp_password)
        server.send_message(msg)


class _Worker:
    """Sends queued emails off the request path, one at a time."""

    def __init__(self) -> None:
        self.q: queue.Queue[tuple[int, str]] = queue.Queue()
        self._started = False
        self._lock = threading.Lock()

    def submit(self, outbox_id: int, body: str) -> None:
        with self._lock:
            if not self._started:
                threading.Thread(target=self._run, name="mail-worker", daemon=True).start()
                self._started = True
        self.q.put((outbox_id, body))

    def _run(self) -> None:
        while True:
            oid, body = self.q.get()
            try:
                deliver(oid, body)
            except Exception:  # never let the worker die
                log.exception("mail worker error for outbox %s", oid)


def deliver(outbox_id: int, body: str | None = None) -> bool:
    """Send one queued email and record the outcome. `body` overrides the stored (possibly redacted) body."""
    with SessionLocal() as db:
        row = db.get(EmailOutbox, outbox_id, with_for_update=True)
        if row is None or row.status not in ("queued", "failed"):
            return False
        row.attempts += 1
        try:
            smtp_send(row.to_email, row.subject, body if body is not None else row.body)
        except Exception as e:  # smtplib raises many kinds; record and move on
            row.status, row.last_error = "failed", f"{type(e).__name__}: {e}"[:300]
            log.warning("email %s to %s failed: %s", row.id, row.to_email, row.last_error)
            db.commit()
            return False
        row.status, row.sent_at, row.last_error = "sent", utcnow(), None
        db.commit()
        return True


worker = _Worker()


class Mailer:
    def send(self, db: Session, to: str, subject: str, body: str, template: str | None = None,
             meta: dict | None = None, redacted_body: str | None = None, required: bool = False) -> None:
        """Record an email and deliver it if an email service is configured.

        `redacted_body`: what to store instead of `body` (for emails carrying codes) when real delivery is
        on. `required`: the user cannot proceed without this email, so raise EmailUnavailable rather than
        recording an email that will never arrive.
        """
        s = get_settings()
        if not s.email_delivery_ready:
            if s.env == "production":
                if required:
                    raise EmailUnavailable()
                db.add(EmailOutbox(to_email=to, subject=subject, body=redacted_body or body, template=template,
                                   meta=meta, status="unsent", last_error="邮件服务未配置"))
                return
            db.add(EmailOutbox(to_email=to, subject=subject, body=body, template=template, meta=meta, status="simulated"))
            return
        stored = redacted_body if redacted_body is not None else body
        row = EmailOutbox(to_email=to, subject=subject, body=stored, template=template,
                          meta={**(meta or {}), **({"redacted": True} if redacted_body is not None else {})}, status="queued")
        db.add(row)
        db.flush()
        db.info.setdefault("pending_mail", []).append((row.id, body))


mailer = Mailer()


@event.listens_for(Session, "after_commit")
def _send_after_commit(session: Session) -> None:
    for oid, body in session.info.pop("pending_mail", []):
        worker.submit(oid, body)


@event.listens_for(Session, "after_rollback")
def _drop_after_rollback(session: Session) -> None:
    session.info.pop("pending_mail", None)


def retry_failed(db: Session) -> int:
    """Scheduled job: retry ordinary emails that failed or were never picked up (e.g. after a restart).
    Redacted (code) emails are not retried: the stored body is not the real one and the code is short-lived."""
    if not get_settings().email_delivery_ready:
        return 0
    cutoff = utcnow() - timedelta(minutes=2)
    rows = db.scalars(select(EmailOutbox.id).where(
        EmailOutbox.status.in_(("queued", "failed")), EmailOutbox.attempts < 5, EmailOutbox.created_at <= cutoff,
    ).order_by(EmailOutbox.id).limit(50)).all()
    ids = [i for i in rows if not ((db.get(EmailOutbox, i).meta or {}).get("redacted"))]
    db.commit()
    return sum(1 for i in ids if deliver(i))


def notify(db: Session, user: User, kind: str, title: str, body: str, link: str | None = None,
           email: bool = False) -> None:
    db.add(Notification(user_id=user.id, kind=kind, title=title, body=body, link=link))
    if email:
        from app.services.content import render_email  # owner-editable wrapper (content manager)
        url = f"{get_settings().public_base_url}{link}" if link else get_settings().public_base_url
        subject, text = render_email(db, "email.notification",
                                     {"title": title, "content": body, "name": user.display_name, "link": url}, kind=kind)
        mailer.send(db, user.email, subject, text, template=kind, meta={"user_id": user.id})


def notify_staff(db: Session, permission: str, kind: str, title: str, body: str, link: str | None = None) -> None:
    """In-app notification to every active staff member holding `permission`."""
    from sqlalchemy import select

    from app.core.permissions import ROLE_PERMISSIONS

    roles = [r for r, perms in ROLE_PERMISSIONS.items() if permission in perms]
    for staff in db.scalars(select(User).where(User.role.in_(roles), User.status == "active")):
        db.add(Notification(user_id=staff.id, kind=kind, title=title, body=body, link=link))
