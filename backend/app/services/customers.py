"""Owner-side customer account management: create, edit profile, disable / restore, anonymise.

Anonymisation removes personal data from the account while keeping every legally relevant record
(orders, payments, refunds, invoices' organisation name / tax id, subscriptions and the audit trail).
The account is disabled and can never be signed in to again.
"""

import secrets

from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError, Conflict, NotFound
from app.core.security import hash_password
from app.models import (
    EmailCode, EmailOutbox, Order, Organization, PasswordResetToken, Subscription, User,
)
from app.models.base import utcnow
from app.services import audit
from app.services.auth import normalize_email, revoke_all

ANON_NAME = "已注销用户"


def get_customer(db: Session, user_id: int) -> User:
    u = db.get(User, user_id)
    if not u or u.role != "customer":
        raise NotFound("客户不存在")
    return u


def _unusable_password() -> str:
    # A random secret nobody is told: the customer sets their own password through the emailed code.
    return hash_password(secrets.token_urlsafe(48))


def create(db: Session, actor: User, email: str, display_name: str, account_type: str, company_name: str | None,
           wechat_id: str | None, admin_note: str | None, ip: str | None) -> User:
    email = normalize_email(email)
    if account_type == "enterprise" and not (company_name or "").strip():
        raise AppError("企业账号请填写公司名称", "company_required")
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise Conflict("该邮箱已有账号", "email_taken")
    u = User(email=email, password_hash=_unusable_password(), display_name=display_name.strip(), role="customer",
             status="active", account_type=account_type, wechat_id=(wechat_id or "").strip() or None,
             admin_note=(admin_note or "").strip() or None)
    db.add(u)
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("该邮箱已有账号", "email_taken") from e
    if account_type == "enterprise":
        org = Organization(name=company_name.strip(), owner_id=u.id, billing_email=email)
        db.add(org)
        db.flush()
        u.organization_id = org.id
    audit.record(db, actor, "customer.create", "user", u.id, {"email": email, "account_type": account_type}, ip)
    return u


PROFILE_FIELDS = ("email", "display_name", "wechat_id", "use_case", "account_type", "company_name")


def update_profile(db: Session, actor: User, u: User, changes: dict, ip: str | None) -> dict:
    if u.anonymized_at is not None:
        raise AppError("该账号已注销，资料不能再修改", "account_anonymized")
    diff: dict = {}
    if "email" in changes and changes["email"]:
        new = normalize_email(changes["email"])
        if new != u.email:
            if db.scalar(select(User.id).where(func.lower(User.email) == new, User.id != u.id)):
                raise Conflict("该邮箱已被其他账号使用", "email_taken")
            diff["email"] = {"from": u.email, "to": new}
            u.email, u.email_verified_at = new, None
            # Codes sent to the old address must not keep working.
            db.execute(update(EmailCode).where(EmailCode.email == diff["email"]["from"], EmailCode.consumed_at.is_(None))
                       .values(consumed_at=utcnow()))
    for k in ("display_name", "wechat_id", "use_case"):
        if k in changes:
            v = (changes[k] or "").strip() or None
            if k == "display_name" and not v:
                raise AppError("名称不能为空", "invalid_name")
            if v != getattr(u, k):
                diff[k] = {"from": getattr(u, k), "to": v}
                setattr(u, k, v)
    acct = changes.get("account_type")
    company = (changes.get("company_name") or "").strip() if "company_name" in changes else None
    if acct and acct != u.account_type:
        if acct == "enterprise" and not (company or (u.organization.name if u.organization else "")):
            raise AppError("企业账号请填写公司名称", "company_required")
        diff["account_type"] = {"from": u.account_type, "to": acct}
        u.account_type = acct
    if company:
        if u.organization is None:
            org = Organization(name=company, owner_id=u.id, billing_email=u.email)
            db.add(org)
            db.flush()
            u.organization_id = org.id
            diff["company_name"] = {"from": None, "to": company}
        elif u.organization.name != company:
            diff["company_name"] = {"from": u.organization.name, "to": company}
            u.organization.name = company
    if diff:
        audit.record(db, actor, "customer.profile", "user", u.id, diff, ip)
    return diff


def set_status(db: Session, actor: User, u: User, status: str, reason: str | None, ip: str | None) -> None:
    if u.anonymized_at is not None:
        raise AppError("该账号已注销，不能恢复", "account_anonymized")
    if status == u.status:
        return
    u.status = status
    if status == "disabled":
        revoke_all(db, u.id)
    audit.record(db, actor, "customer.disable" if status == "disabled" else "customer.restore", "user", u.id,
                 {"reason": reason}, ip)


def anonymize_blockers(db: Session, u: User) -> dict:
    live = db.scalar(select(func.count()).select_from(Subscription).where(
        Subscription.user_id == u.id, Subscription.status.in_(("active", "suspended")))) or 0
    pending = db.scalar(select(func.count()).select_from(Order).where(
        Order.user_id == u.id, Order.status == "pending")) or 0
    return {"live_subscriptions": int(live), "pending_orders": int(pending)}


def anonymize(db: Session, actor: User, u: User, reason: str, ip: str | None) -> None:
    if u.anonymized_at is not None:
        raise AppError("该账号已注销", "already_anonymized")
    b = anonymize_blockers(db, u)
    if b["live_subscriptions"] or b["pending_orders"]:
        raise Conflict(f"该客户还有 {b['live_subscriptions']} 个生效 / 暂停中的订阅、{b['pending_orders']} 个待支付订单。"
                       "请先终止订阅并取消订单（已付款订单按需退款）后再注销。", "anonymize_blocked", **b)
    old_email = u.email
    anon_email = f"deleted-{u.id}@anonymized.invalid"
    u.email, u.display_name = anon_email, ANON_NAME
    u.wechat_id = u.use_case = u.admin_note = None
    u.password_hash = _unusable_password()
    u.status, u.locked_until, u.email_verified_at = "disabled", None, None
    u.anonymized_at = utcnow()
    revoke_all(db, u.id)
    db.execute(delete(EmailCode).where(EmailCode.email == old_email))
    db.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == u.id))
    # Delivery log: keep the record that an email was sent, drop the address and its contents.
    db.execute(update(EmailOutbox).where(EmailOutbox.to_email == old_email, EmailOutbox.status.in_(("queued", "failed")))
               .values(attempts=99))  # never retry delivery to an erased address
    db.execute(update(EmailOutbox).where(EmailOutbox.to_email == old_email)
               .values(to_email=anon_email, body="（已随账号注销删除）"))
    if u.organization is not None and u.organization.owner_id == u.id:
        # Organisation name and tax id stay: they appear on issued invoices and financial records.
        u.organization.billing_email, u.organization.billing_address = None, None
    # The audit entry deliberately does not repeat the old email address.
    audit.record(db, actor, "customer.anonymize", "user", u.id, {"reason": reason}, ip)
