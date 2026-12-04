"""Customer-facing API. Every query here is scoped to ctx.user — never trust IDs from the client."""

from fastapi import APIRouter, Depends, Header
from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import Ctx, current_ctx
from app.core.errors import AppError, Forbidden, NotFound
from app.core.ratelimit import limiter
from app.models import (
    Announcement, Notification, Order, Organization, Payment, Refund, Subscription, SubscriptionEvent, Ticket, UserSession,
)
from app.models.base import utcnow
from app.providers.payments import mock_provider
from app.schemas.inputs import (
    ChangePasswordIn, MockPayIn, OrderIn, OrganizationIn, ProfileIn, RemindersIn, ReplyIn, SubLabelIn, TicketIn,
    TransferNoteIn,
)
from app.services import auth, billing, site_settings, tickets
from app.services import subscriptions as subs

router = APIRouter(prefix="/api/me", tags=["portal"])


# ---------------------------------------------------------------- account

@router.patch("/profile")
def update_profile(body: ProfileIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    u = ctx.user
    for field in ("display_name", "wechat_id", "use_case"):
        v = getattr(body, field)
        if v is not None:
            setattr(u, field, v.strip() or (None if field != "display_name" else u.display_name))
    db.commit()
    return {"user": S.user_self(u)}


@router.post("/onboarding/complete")
def complete_onboarding(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    if not ctx.user.onboarded_at:
        ctx.user.onboarded_at = utcnow()
        db.commit()
    return {"user": S.user_self(ctx.user)}


@router.put("/organization")
def upsert_org(body: OrganizationIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    u = ctx.user
    org = u.organization
    if org and org.owner_id != u.id:
        raise Forbidden("只有企业账号所有者可以修改企业信息")
    if not org:
        org = Organization(name=body.name, owner_id=u.id)
        db.add(org)
        db.flush()
        u.organization_id, u.account_type = org.id, "enterprise"
    org.name, org.billing_email, org.tax_id, org.billing_address = body.name, body.billing_email, body.tax_id, body.billing_address
    db.commit()
    db.refresh(u)
    return {"user": S.user_self(u)}


@router.post("/password")
def change_password(body: ChangePasswordIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"pwchange:{ctx.user.id}", 5, 900)
    auth.change_password(db, ctx.user, body.current_password, body.new_password, ctx.session.id, ctx.ip)
    db.commit()
    return {"ok": True}


@router.get("/sessions")
def list_sessions(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(UserSession).where(
        UserSession.user_id == ctx.user.id, UserSession.revoked_at.is_(None), UserSession.expires_at > utcnow(),
    ).order_by(UserSession.last_seen_at.desc())).all()
    return {"items": [{"id": s.id, "ip": s.ip, "user_agent": s.user_agent, "created_at": S.iso(s.created_at),
                       "last_seen_at": S.iso(s.last_seen_at), "current": s.id == ctx.session.id} for s in rows]}


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    s = db.get(UserSession, session_id)
    if not s or s.user_id != ctx.user.id:
        raise NotFound("会话不存在")
    auth.revoke_session(db, s)
    db.commit()
    return {"ok": True}


@router.post("/sessions/revoke-others")
def revoke_others(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    n = auth.revoke_all(db, ctx.user.id, except_session_id=ctx.session.id)
    db.commit()
    return {"revoked": n}


# ---------------------------------------------------------------- overview

@router.get("/overview")
def overview(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    uid = ctx.user.id
    subs_rows = db.scalars(select(Subscription).where(Subscription.user_id == uid)
                          .order_by(Subscription.status != "active", Subscription.current_period_end)).all()
    pending = db.scalars(select(Order).where(Order.user_id == uid, Order.status == "pending", Order.expires_at > utcnow())
                         .order_by(Order.created_at.desc())).all()
    open_tickets = db.scalar(select(func.count()).select_from(Ticket).where(
        Ticket.user_id == uid, Ticket.status.in_(("open", "pending_customer"))))
    awaiting_me = db.scalar(select(func.count()).select_from(Ticket).where(
        Ticket.user_id == uid, Ticket.status == "pending_customer"))
    unread = db.scalar(select(func.count()).select_from(Notification).where(
        Notification.user_id == uid, Notification.read_at.is_(None)))
    now = utcnow()
    anns = db.scalars(select(Announcement).where(
        Announcement.is_published.is_(True), Announcement.resolved_at.is_(None),
        or_(Announcement.ends_at.is_(None), Announcement.ends_at > now)).order_by(Announcement.created_at.desc()).limit(3)).all()

    # "Next actions" are derived server-side so the dashboard always tells the customer what to do.
    actions = []
    if not ctx.user.onboarded_at:
        actions.append({"kind": "onboarding", "title": "完成账号引导", "detail": "补充联系方式与使用场景，方便客服更快为你服务。", "link": "/app/welcome"})
    for o in pending:
        actions.append({"kind": "pay", "title": f"订单 {o.order_no} 待支付",
                        "detail": "已提交付款备注，等待客服确认到账" if o.customer_note else "请在支付窗口内完成支付，超时订单将自动关闭。",
                        "link": f"/app/orders/{o.id}"})
    for s in subs_rows:
        if s.status == "active" and (s.current_period_end - now).days < 7:
            actions.append({"kind": "renew", "title": f"订阅 {s.label or s.sub_no} 即将到期",
                            "detail": f"剩余 {max(0, (s.current_period_end - now).days)} 天，续费后有效期自动顺延。",
                            "link": f"/app/subscriptions/{s.id}"})
        elif s.status == "expired":
            actions.append({"kind": "renew", "title": f"订阅 {s.label or s.sub_no} 已到期",
                            "detail": "服务已暂停，续费后立即恢复。", "link": f"/app/subscriptions/{s.id}"})
        elif s.status == "suspended":
            actions.append({"kind": "support", "title": f"订阅 {s.label or s.sub_no} 已被暂停",
                            "detail": s.suspended_reason or "请联系客服了解详情。", "link": "/app/tickets/new"})
        if s.status == "active" and s.service and s.service.status == "failed":
            actions.append({"kind": "info", "title": "服务开通处理中", "detail": "我们已收到通知，正在为你处理。", "link": f"/app/subscriptions/{s.id}"})
    if awaiting_me:
        actions.append({"kind": "support", "title": f"{awaiting_me} 个工单等待你回复", "detail": "客服已回复，请查看。", "link": "/app/tickets"})
    if not subs_rows and not pending:
        actions.append({"kind": "buy", "title": "选择套餐，开通服务", "detail": "月付或年付，付款确认后开通。", "link": "/app/purchase"})

    return {"subscriptions": [S.subscription(s) for s in subs_rows], "pending_orders": [S.order(o) for o in pending],
            "open_tickets": open_tickets, "unread_notifications": unread, "actions": actions,
            "announcements": [S.announcement(a) for a in anns]}


# ---------------------------------------------------------------- subscriptions

@router.get("/subscriptions")
def my_subscriptions(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Subscription).where(Subscription.user_id == ctx.user.id).order_by(Subscription.id.desc())).all()
    return {"items": [S.subscription(s) for s in rows]}


@router.get("/subscriptions/{sub_id}")
def my_subscription(sub_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    s = subs.get_owned(db, ctx.user, sub_id)
    events = db.scalars(select(SubscriptionEvent).where(SubscriptionEvent.subscription_id == s.id)
                        .order_by(SubscriptionEvent.id.desc()).limit(50)).all()
    orders = db.scalars(select(Order).where(Order.subscription_id == s.id).order_by(Order.id.desc())).all()
    return {"subscription": S.subscription(s), "events": [S.sub_event(e) for e in events],
            "orders": [S.order(o) for o in orders]}


@router.patch("/subscriptions/{sub_id}/label")
def set_label(sub_id: int, body: SubLabelIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    s = subs.set_label(db, ctx.user, sub_id, body.label)
    db.commit()
    return {"subscription": S.subscription(s)}


@router.put("/subscriptions/{sub_id}/reminders")
def set_reminders(sub_id: int, body: RemindersIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    s = subs.set_reminders(db, ctx.user, sub_id, body.enabled)
    db.commit()
    return {"subscription": S.subscription(s)}


@router.post("/subscriptions/{sub_id}/credential/reveal")
def reveal(sub_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"reveal:{ctx.user.id}", 20, 3600)
    value = subs.reveal_credential(db, ctx.user, sub_id, ctx.ip)
    db.commit()
    return {"credential": value, "simulated": subs.provisioner.name == "mock"}


@router.post("/subscriptions/{sub_id}/credential/rotate")
def rotate(sub_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"rotate:{ctx.user.id}", 5, 3600)
    subs.rotate_credential(db, ctx.user, sub_id, ctx.ip)
    db.commit()
    return {"ok": True, "requested": subs.provisioner.name == "manual"}


# ---------------------------------------------------------------- orders & checkout

@router.get("/plans")
def plans_for_purchase(renewal: bool = False, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    """Prices for this customer: first-time eligibility and renewal vs new purchase decided server-side."""
    from app.api.public import plans_payload

    return plans_payload(db, ctx.user, "renewal" if renewal else "new")


@router.post("/orders")
def create_order(body: OrderIn, idempotency_key: str | None = Header(None, max_length=80),
                 ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"order:{ctx.user.id}", 20, 3600)
    order, created = billing.create_order(db, ctx.user, body.plan_id, body.subscription_id, idempotency_key, ctx.ip)
    db.commit()
    return {"order": S.order(order, detail=True), "created": created}


@router.get("/orders")
def my_orders(page: int = 1, page_size: int = 20, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    q = select(Order).where(Order.user_id == ctx.user.id).order_by(Order.id.desc())
    return S.paginate(db, q, page, page_size, S.order)


@router.get("/orders/{order_id}")
def my_order(order_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    o = billing.get_owned_order(db, ctx.user, order_id)
    cfg = site_settings.load(db)
    return {"order": S.order(o, detail=True), "payment_mode": get_settings().payment_mode,
            "manual_instructions": cfg.manual_payment_instructions,
            "support_contacts": [c.model_dump() for c in cfg.support_contacts]}


@router.post("/orders/{order_id}/cancel")
def cancel_order(order_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    o = billing.cancel_order(db, ctx.user, order_id, ctx.ip)
    db.commit()
    return {"order": S.order(o, detail=True)}


@router.post("/orders/{order_id}/transfer-note")
def transfer_note(order_id: int, body: TransferNoteIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    o = billing.submit_transfer_note(db, ctx.user, order_id, body.note, ctx.ip)
    db.commit()
    return {"order": S.order(o, detail=True)}


@router.post("/orders/{order_id}/mock-pay")
def mock_pay(order_id: int, body: MockPayIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    """Simulated cashier. Builds a signed provider webhook and feeds it through the same
    verification + handler a real provider callback would use."""
    if get_settings().payment_mode != "mock":
        raise AppError("模拟支付未启用", "mock_disabled", 403)
    limiter.hit(f"mockpay:{ctx.user.id}", 30, 600)
    o = billing.get_owned_order(db, ctx.user, order_id)
    if o.status != "pending":
        raise AppError("订单不是待支付状态", "not_payable", 409)
    raw, headers = mock_provider.simulate(o.order_no, o.amount_cents, body.succeed)
    event = mock_provider.verify_webhook(raw, headers)
    order, outcome = billing.apply_payment_event(db, event, ip=ctx.ip)
    db.commit()
    db.refresh(order)
    return {"order": S.order(order, detail=True), "outcome": outcome}


# ---------------------------------------------------------------- billing

@router.get("/billing")
def my_billing(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    pays = db.execute(select(Payment, Order).join(Order, Order.id == Payment.order_id)
                      .where(Order.user_id == ctx.user.id, Payment.status == "succeeded").order_by(Payment.id.desc())).all()
    rfs = db.execute(select(Refund, Order).join(Order, Order.id == Refund.order_id)
                     .where(Order.user_id == ctx.user.id, Refund.status == "completed").order_by(Refund.id.desc())).all()
    total_paid = sum(p.amount_cents for p, _ in pays)
    total_refunded = sum(r.amount_cents for r, _ in rfs)
    return {
        "payments": [{**S.payment(p), "order_no": o.order_no, "order_id": o.id, "plan_name": o.plan_snapshot.get("name")} for p, o in pays],
        "refunds": [{**S.refund(r), "order_no": o.order_no} for r, o in rfs],
        "total_paid_cents": total_paid, "total_refunded_cents": total_refunded,
    }


@router.get("/orders/{order_id}/receipt")
def receipt(order_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    o = billing.get_owned_order(db, ctx.user, order_id)
    if not o.paid_at:
        raise AppError("订单尚未支付，暂无收据", "not_paid", 409)
    cfg = site_settings.load(db)
    org = ctx.user.organization
    return {"order": S.order(o, detail=True), "site_name": cfg.site_name,
            "bill_to": {"name": org.name if org else ctx.user.display_name, "email": (org.billing_email if org else None) or ctx.user.email,
                        "tax_id": org.tax_id if org else None, "address": org.billing_address if org else None},
            "simulated": o.payment_method == "mock"}


# ---------------------------------------------------------------- notifications

@router.get("/notifications")
def notifications(page: int = 1, page_size: int = 20, unread_only: bool = False,
                  ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    q = select(Notification).where(Notification.user_id == ctx.user.id)
    if unread_only:
        q = q.where(Notification.read_at.is_(None))
    out = S.paginate(db, q.order_by(Notification.id.desc()), page, page_size, S.notification)
    out["unread"] = db.scalar(select(func.count()).select_from(Notification).where(
        Notification.user_id == ctx.user.id, Notification.read_at.is_(None)))
    return out


@router.post("/notifications/{nid}/read")
def read_notification(nid: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    db.execute(update(Notification).where(Notification.id == nid, Notification.user_id == ctx.user.id,
                                          Notification.read_at.is_(None)).values(read_at=utcnow()))
    db.commit()
    return {"ok": True}


@router.post("/notifications/read-all")
def read_all(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    db.execute(update(Notification).where(Notification.user_id == ctx.user.id, Notification.read_at.is_(None))
               .values(read_at=utcnow()))
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- tickets

@router.get("/tickets")
def my_tickets(ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Ticket).where(Ticket.user_id == ctx.user.id).order_by(Ticket.updated_at.desc())).all()
    return {"items": [S.ticket(t) for t in rows]}


@router.post("/tickets")
def new_ticket(body: TicketIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"ticket:{ctx.user.id}", 10, 3600)
    t = tickets.create(db, ctx.user, body.subject, body.category, body.body, body.subscription_id, body.order_id, ctx.ip)
    db.commit()
    db.refresh(t)
    return {"ticket": S.ticket(t, with_messages=True)}


@router.get("/tickets/{ticket_id}")
def my_ticket(ticket_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    return {"ticket": S.ticket(tickets.get_owned(db, ctx.user, ticket_id), with_messages=True)}


@router.post("/tickets/{ticket_id}/reply")
def reply_ticket(ticket_id: int, body: ReplyIn, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    limiter.hit(f"ticketreply:{ctx.user.id}", 30, 3600)
    tickets.customer_reply(db, ctx.user, ticket_id, body.body)
    db.commit()
    t = tickets.get_owned(db, ctx.user, ticket_id)
    db.refresh(t)
    return {"ticket": S.ticket(t, with_messages=True)}


@router.post("/tickets/{ticket_id}/close")
def close_ticket(ticket_id: int, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    t = tickets.customer_close(db, ctx.user, ticket_id)
    db.commit()
    return {"ticket": S.ticket(t, with_messages=True)}
