import csv
import io
from datetime import timedelta

from fastapi import APIRouter, Depends, Header
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.db import get_db
from app.core.deps import Ctx, require
from app.core.errors import AppError, NotFound
from app.models import AuditLog, Order, Organization, Refund, Subscription, SubscriptionEvent, Ticket, User
from app.models.base import utcnow
from app.schemas.inputs import (
    AnonymizeIn, ConfirmPaymentIn, CustomerCreateIn, CustomerUpdateIn, ExtendIn, GrantIn, OwnerOrderIn, ReasonIn,
    RefundIn, RestoreIn,
)
from app.services import analytics, audit, billing, customers as cust
from app.services.auth import send_password_setup
from app.services import subscriptions as subs
from app.services.numbering import CN

router = APIRouter(prefix="/api/admin", tags=["admin"])


@router.get("/dashboard")
def dashboard(include_demo: bool = False, ctx: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    data = analytics.dashboard(db, include_demo)
    if ctx.user.role not in ("admin", "owner"):
        # support staff see operational numbers but not revenue
        data["revenue"] = None
        data["mrr_cents"] = None
    return data


# ---------------------------------------------------------------- customers

def _like(q: str) -> str:
    return "%" + q.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"


@router.get("/customers")
def customers(q: str | None = None, status: str | None = None, account_type: str | None = None,
              include_demo: bool = True, page: int = 1, page_size: int = 20,
              _: Ctx = Depends(require("customers.view")), db: Session = Depends(get_db)) -> dict:
    query = select(User).outerjoin(Organization, Organization.id == User.organization_id).where(User.role == "customer")
    if q:
        like = _like(q.strip())
        query = query.where(or_(User.email.ilike(like), User.display_name.ilike(like), Organization.name.ilike(like),
                                User.wechat_id.ilike(like)))
    if status:
        query = query.where(User.status == status)
    if account_type:
        query = query.where(User.account_type == account_type)
    if not include_demo:
        query = query.where(User.is_demo.is_(False))
    out = S.paginate(db, query.order_by(User.id.desc()), page, page_size, S.user_admin)
    ids = [c["id"] for c in out["items"]]
    if ids:
        active = dict(db.execute(select(Subscription.user_id, func.count()).where(
            Subscription.user_id.in_(ids), Subscription.status == "active").group_by(Subscription.user_id)).all())
        spent = dict(db.execute(select(Order.user_id, func.sum(Order.amount_cents - Order.refunded_cents)).where(
            Order.user_id.in_(ids), Order.paid_at.is_not(None)).group_by(Order.user_id)).all())
        for c in out["items"]:
            c["active_subscriptions"] = int(active.get(c["id"], 0))
            c["lifetime_value_cents"] = int(spent.get(c["id"]) or 0)
    return out


@router.get("/customers/{user_id}")
def customer(user_id: int, _: Ctx = Depends(require("customers.view")), db: Session = Depends(get_db)) -> dict:
    u = db.get(User, user_id)
    if not u or u.role != "customer":
        raise NotFound("客户不存在")
    sub_rows = db.scalars(select(Subscription).where(Subscription.user_id == u.id).order_by(Subscription.id.desc())).all()
    order_rows = db.scalars(select(Order).where(Order.user_id == u.id).order_by(Order.id.desc()).limit(50)).all()
    ticket_rows = db.scalars(select(Ticket).where(Ticket.user_id == u.id).order_by(Ticket.id.desc()).limit(50)).all()
    logs = db.scalars(select(AuditLog).where(or_(AuditLog.actor_id == u.id,
                                                 (AuditLog.target_type == "user") & (AuditLog.target_id == str(u.id))))
                      .order_by(AuditLog.id.desc()).limit(30)).all()
    return {"customer": {**S.user_admin(u), "organization": S.user_self(u)["organization"]},
            "subscriptions": [S.subscription(s, staff=True) for s in sub_rows],
            "orders": [S.order(o, staff=True) for o in order_rows],
            "tickets": [S.ticket(t, staff=True) for t in ticket_rows],
            "activity": [_audit(a) for a in logs]}


@router.post("/customers")
def create_customer(body: CustomerCreateIn, ctx: Ctx = Depends(require("customers.manage")), db: Session = Depends(get_db)) -> dict:
    u = cust.create(db, ctx.user, body.email, body.display_name, body.account_type, body.company_name,
                    body.wechat_id, body.admin_note, ctx.ip)
    db.commit()
    sent = False
    if body.send_setup_email:
        try:
            send_password_setup(db, u, ctx.user, ctx.ip, new_account=True)
            db.commit()
            sent = True
        except AppError:
            db.rollback()  # the account exists; the owner can resend from the customer page
    db.refresh(u)
    return {"customer": S.user_admin(u), "setup_email_sent": sent}


@router.patch("/customers/{user_id}")
def update_customer(user_id: int, body: CustomerUpdateIn, ctx: Ctx = Depends(require("customers.manage")),
                    db: Session = Depends(get_db)) -> dict:
    u = cust.get_customer(db, user_id)
    profile = body.model_dump(exclude_unset=True, include=set(cust.PROFILE_FIELDS))
    if profile:
        cust.update_profile(db, ctx.user, u, profile, ctx.ip)
    if body.status:
        cust.set_status(db, ctx.user, u, body.status, body.status_reason, ctx.ip)
    changes = {}
    if body.admin_note is not None and body.admin_note != u.admin_note:
        changes["admin_note"] = True
        u.admin_note = body.admin_note
    if body.unlock:
        u.locked_until, u.failed_login_count = None, 0
        changes["unlock"] = True
    if changes:
        audit.record(db, ctx.user, "customer.update", "user", u.id, changes, ctx.ip)
    db.commit()
    db.refresh(u)
    return {"customer": S.user_admin(u)}


@router.post("/customers/{user_id}/password-setup")
def customer_password_setup(user_id: int, ctx: Ctx = Depends(require("customers.manage")), db: Session = Depends(get_db)) -> dict:
    u = cust.get_customer(db, user_id)
    send_password_setup(db, u, ctx.user, ctx.ip, new_account=u.last_login_at is None)
    db.commit()
    return {"ok": True}


@router.get("/customers/{user_id}/anonymize-check")
def anonymize_check(user_id: int, _: Ctx = Depends(require("customers.manage")), db: Session = Depends(get_db)) -> dict:
    return cust.anonymize_blockers(db, cust.get_customer(db, user_id))


@router.post("/customers/{user_id}/anonymize")
def anonymize_customer(user_id: int, body: AnonymizeIn, ctx: Ctx = Depends(require("customers.manage")),
                       db: Session = Depends(get_db)) -> dict:
    u = cust.get_customer(db, user_id)
    if body.confirm_email.strip().lower() != u.email:
        raise AppError("确认邮箱与该客户的邮箱不一致", "confirm_mismatch")
    cust.anonymize(db, ctx.user, u, body.reason.strip(), ctx.ip)
    db.commit()
    db.refresh(u)
    return {"customer": S.user_admin(u)}


# ---------------------------------------------------------------- subscriptions

@router.get("/subscriptions")
def subscriptions(q: str | None = None, status: str | None = None, expiring_days: int | None = None,
                  service_status: str | None = None, include_demo: bool = True, page: int = 1, page_size: int = 20,
                  _: Ctx = Depends(require("subscriptions.view")), db: Session = Depends(get_db)) -> dict:
    from app.models import ServiceAccount

    query = select(Subscription).join(User, User.id == Subscription.user_id)
    if q:
        like = _like(q.strip())
        query = query.where(or_(Subscription.sub_no.ilike(like), User.email.ilike(like), Subscription.label.ilike(like)))
    if status:
        query = query.where(Subscription.status == status)
    if expiring_days:
        query = query.where(Subscription.status == "active",
                            Subscription.current_period_end <= utcnow() + timedelta(days=expiring_days))
    if service_status:
        query = query.join(ServiceAccount, ServiceAccount.subscription_id == Subscription.id).where(
            ServiceAccount.status == service_status)
    if not include_demo:
        query = query.where(Subscription.is_demo.is_(False))
    order = Subscription.current_period_end.asc() if expiring_days else Subscription.id.desc()
    return S.paginate(db, query.order_by(order), page, page_size, lambda s: S.subscription(s, staff=True))


@router.get("/subscriptions/{sub_id}")
def subscription(sub_id: int, _: Ctx = Depends(require("subscriptions.view")), db: Session = Depends(get_db)) -> dict:
    s = db.get(Subscription, sub_id)
    if not s:
        raise NotFound("订阅不存在")
    events = db.scalars(select(SubscriptionEvent).where(SubscriptionEvent.subscription_id == s.id)
                        .order_by(SubscriptionEvent.id.desc())).all()
    orders = db.scalars(select(Order).where(Order.subscription_id == s.id).order_by(Order.id.desc())).all()
    actors = {u.id: u.display_name for u in db.scalars(select(User).where(
        User.id.in_({e.actor_id for e in events if e.actor_id})))} if events else {}
    return {"subscription": S.subscription(s, staff=True),
            "events": [{**S.sub_event(e), "actor": actors.get(e.actor_id)} for e in events],
            "orders": [S.order(o, staff=True) for o in orders]}


def _sub_out(db: Session, s: Subscription) -> dict:
    db.commit()
    db.refresh(s)
    return {"subscription": S.subscription(s, staff=True)}


@router.post("/subscriptions/{sub_id}/suspend")
def suspend(sub_id: int, body: ReasonIn, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.suspend(db, sub_id, body.reason, ctx.user, ctx.ip))


@router.post("/subscriptions/{sub_id}/restore")
def restore(sub_id: int, body: RestoreIn, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.restore(db, sub_id, ctx.user, ctx.ip, body.compensate_days))


@router.post("/subscriptions/{sub_id}/extend")
def extend(sub_id: int, body: ExtendIn, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.extend(db, sub_id, body.days, body.reason, ctx.user, ctx.ip))


@router.post("/subscriptions/{sub_id}/cancel")
def cancel(sub_id: int, body: ReasonIn, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.cancel(db, sub_id, body.reason, ctx.user, ctx.ip))


@router.post("/subscriptions/{sub_id}/retry-provision")
def retry(sub_id: int, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.retry_provision(db, sub_id, ctx.user, ctx.ip))


class CredentialIn(BaseModel):
    credential: str = Field(min_length=4, max_length=2000)


@router.post("/subscriptions/{sub_id}/credential")
def set_credential(sub_id: int, body: CredentialIn, ctx: Ctx = Depends(require("subscriptions.manage")),
                   db: Session = Depends(get_db)) -> dict:
    return _sub_out(db, subs.set_credential(db, sub_id, body.credential.strip(), ctx.user, ctx.ip))


class BulkExtendIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=500)
    days: int = Field(ge=1, le=366)
    reason: str = Field(min_length=2, max_length=300)


@router.post("/subscriptions/grant")
def grant_subscription(body: GrantIn, ctx: Ctx = Depends(require("subscriptions.grant")), db: Session = Depends(get_db)) -> dict:
    s = subs.grant(db, ctx.user, body.user_id, body.plan_id, body.months, body.days, body.starts_at,
                   body.grant_type, body.reason.strip(), ctx.ip)
    return _sub_out(db, s)


@router.post("/subscriptions/bulk-extend")
def bulk_extend(body: BulkExtendIn, ctx: Ctx = Depends(require("subscriptions.manage")), db: Session = Depends(get_db)) -> dict:
    """Incident compensation: extend many subscriptions at once. Each is processed in its own
    transaction so one invalid row does not block the rest."""
    done, skipped = [], []
    for sid in sorted(set(body.ids)):
        try:
            subs.extend(db, sid, body.days, body.reason, ctx.user, ctx.ip)
            db.commit()
            done.append(sid)
        except AppError as e:
            db.rollback()
            skipped.append({"id": sid, "reason": e.message})
    return {"extended": done, "skipped": skipped}


# ---------------------------------------------------------------- orders & refunds

@router.get("/orders")
def orders(q: str | None = None, status: str | None = None, kind: str | None = None, awaiting_transfer: bool = False,
           include_demo: bool = True, page: int = 1, page_size: int = 20,
           _: Ctx = Depends(require("orders.view")), db: Session = Depends(get_db)) -> dict:
    query = select(Order).join(User, User.id == Order.user_id)
    if q:
        like = _like(q.strip())
        query = query.where(or_(Order.order_no.ilike(like), User.email.ilike(like)))
    if status:
        query = query.where(Order.status == status)
    if kind:
        query = query.where(Order.kind == kind)
    if awaiting_transfer:
        query = query.where(Order.status == "pending", Order.customer_note.is_not(None))
    if not include_demo:
        query = query.where(Order.is_demo.is_(False))
    return S.paginate(db, query.order_by(Order.id.desc()), page, page_size, lambda o: S.order(o, staff=True))


@router.get("/orders/{order_id}")
def order(order_id: int, _: Ctx = Depends(require("orders.view")), db: Session = Depends(get_db)) -> dict:
    o = db.get(Order, order_id)
    if not o:
        raise NotFound("订单不存在")
    return {"order": S.order(o, staff=True, detail=True)}


@router.post("/orders")
def create_order_for_customer(body: OwnerOrderIn, idempotency_key: str | None = Header(None, max_length=80),
                              ctx: Ctx = Depends(require("orders.manage")), db: Session = Depends(get_db)) -> dict:
    o = billing.owner_create_order(db, ctx.user, body.user_id, body.plan_id, body.subscription_id, body.amount_cents,
                                   body.price_reason, (body.note or "").strip() or None, idempotency_key, ctx.ip)
    db.commit()
    db.refresh(o)
    return {"order": S.order(o, staff=True, detail=True)}


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: int, body: ReasonIn, ctx: Ctx = Depends(require("orders.manage")), db: Session = Depends(get_db)) -> dict:
    o = billing.owner_cancel_order(db, ctx.user, order_id, body.reason, ctx.ip)
    db.commit()
    db.refresh(o)
    return {"order": S.order(o, staff=True, detail=True)}


@router.post("/orders/{order_id}/confirm-payment")
def confirm_payment(order_id: int, body: ConfirmPaymentIn, ctx: Ctx = Depends(require("orders.confirm_payment")),
                    db: Session = Depends(get_db)) -> dict:
    o, outcome = billing.manual_confirm(db, order_id, ctx.user, body.note, ctx.ip)
    db.commit()
    db.refresh(o)
    return {"order": S.order(o, staff=True, detail=True), "outcome": outcome}


@router.post("/orders/{order_id}/refund")
def refund(order_id: int, body: RefundIn, idempotency_key: str | None = Header(None, max_length=80),
           ctx: Ctx = Depends(require("refunds.manage")), db: Session = Depends(get_db)) -> dict:
    rf = billing.refund(db, order_id, body.amount_cents, body.reason, body.terminate_subscription, ctx.user,
                        idempotency_key, ctx.ip)
    db.commit()
    o = db.get(Order, order_id)
    db.refresh(o)
    return {"refund": S.refund(rf), "order": S.order(o, staff=True, detail=True)}


@router.get("/refunds")
def refunds(page: int = 1, page_size: int = 20, _: Ctx = Depends(require("orders.view")), db: Session = Depends(get_db)) -> dict:
    def m(r: Refund) -> dict:
        return {**S.refund(r), "order_no": r.order.order_no, "user_email": r.order.user.email}
    return S.paginate(db, select(Refund).order_by(Refund.id.desc()), page, page_size, m)


# ---------------------------------------------------------------- exports

def _csv(filename: str, header: list[str], rows) -> StreamingResponse:
    buf = io.StringIO()
    buf.write("﻿")  # BOM so Excel opens UTF-8 Chinese correctly
    w = csv.writer(buf)
    w.writerow(header)
    for r in rows:
        w.writerow([_safe_cell(c) for c in r])
    buf.seek(0)
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv; charset=utf-8",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def _safe_cell(v):
    """Neutralise spreadsheet formula injection."""
    if isinstance(v, str) and v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + v
    return v


def _local(dt):
    return dt.astimezone(CN).strftime("%Y-%m-%d %H:%M") if dt else ""


@router.get("/export/{kind}.csv")
def export(kind: str, include_demo: bool = False, ctx: Ctx = Depends(require("data.export")), db: Session = Depends(get_db)):
    audit.record(db, ctx.user, "data.export", kind, None, {"include_demo": include_demo}, ctx.ip)
    db.commit()
    stamp = utcnow().astimezone(CN).strftime("%Y%m%d")
    if kind == "orders":
        q = select(Order).order_by(Order.id)
        if not include_demo:
            q = q.where(Order.is_demo.is_(False))
        rows = ((o.order_no, o.user.email, o.kind, o.plan_snapshot.get("name"), o.amount_cents / 100,
                 o.refunded_cents / 100, o.status, o.payment_method or "", _local(o.created_at), _local(o.paid_at),
                 "是" if o.is_demo else "否") for o in db.scalars(q))
        return _csv(f"orders-{stamp}.csv", ["订单号", "客户邮箱", "类型", "套餐", "金额(元)", "已退款(元)", "状态",
                                            "支付方式", "创建时间", "支付时间", "演示数据"], rows)
    if kind == "customers":
        q = select(User).where(User.role == "customer").order_by(User.id)
        if not include_demo:
            q = q.where(User.is_demo.is_(False))
        rows = ((u.id, u.email, u.display_name, u.account_type, u.organization.name if u.organization else "",
                 u.wechat_id or "", u.status, _local(u.created_at), _local(u.last_login_at), "是" if u.is_demo else "否")
                for u in db.scalars(q))
        return _csv(f"customers-{stamp}.csv", ["ID", "邮箱", "称呼", "类型", "公司", "微信", "状态", "注册时间",
                                               "最近登录", "演示数据"], rows)
    if kind == "subscriptions":
        q = select(Subscription).order_by(Subscription.id)
        if not include_demo:
            q = q.where(Subscription.is_demo.is_(False))
        rows = ((s.sub_no, s.user.email, s.plan.name, s.status, _local(s.started_at), _local(s.current_period_end),
                 s.service.status if s.service else "", "是" if s.is_demo else "否") for s in db.scalars(q))
        return _csv(f"subscriptions-{stamp}.csv", ["订阅号", "客户邮箱", "套餐", "状态", "开始时间", "到期时间",
                                                   "服务状态", "演示数据"], rows)
    raise NotFound("不支持的导出类型")


def _audit(a: AuditLog) -> dict:
    return {"id": a.id, "actor": a.actor_label, "action": a.action, "target_type": a.target_type,
            "target_id": a.target_id, "detail": a.detail, "ip": a.ip, "created_at": S.iso(a.created_at)}
