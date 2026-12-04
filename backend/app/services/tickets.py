from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.errors import AppError, InvalidTransition, NotFound
from app.models import Order, Plan, Subscription, Ticket, TicketMessage, User
from app.models.base import utcnow
from app.services import audit
from app.services.notify import notify, notify_staff
from app.services.numbering import human_no

STATUS_LABELS = {"open": "待处理", "pending_customer": "待你回复", "resolved": "已解决", "closed": "已关闭"}
CATEGORY_LABELS = {"billing": "账单与支付", "technical": "技术与连接", "account": "账号与安全",
                   "enterprise": "企业采购", "other": "其他"}


def create(db: Session, user: User, subject: str, category: str, body: str,
           subscription_id: int | None, order_id: int | None, ip: str | None) -> Ticket:
    if subscription_id:
        s = db.get(Subscription, subscription_id)
        if not s or s.user_id != user.id:
            raise NotFound("关联的订阅不存在")
    if order_id:
        o = db.get(Order, order_id)
        if not o or o.user_id != user.id:
            raise NotFound("关联的订单不存在")
    # Annual subscribers get priority handling (a promise made on the pricing page).
    annual = db.scalar(select(func.count()).select_from(Subscription).join(Plan, Plan.id == Subscription.plan_id).where(
        Subscription.user_id == user.id, Subscription.status == "active", Plan.period_months >= 12))
    priority = "high" if (annual or category == "billing") else "normal"
    t = Ticket(ticket_no=human_no("T", utcnow()), user_id=user.id, subject=subject.strip(), category=category,
               priority=priority, status="open", subscription_id=subscription_id, order_id=order_id,
               last_customer_message_at=utcnow(), is_demo=user.is_demo)
    db.add(t)
    db.flush()
    db.add(TicketMessage(ticket_id=t.id, author_id=user.id, body=body.strip()))
    audit.record(db, user, "ticket.create", "ticket", t.id, {"ticket_no": t.ticket_no}, ip)
    notify_staff(db, "tickets.reply", "ticket_new", "新工单", f"{t.ticket_no} · {t.subject}", f"/admin/tickets/{t.id}")
    return t


def get_owned(db: Session, user: User, ticket_id: int) -> Ticket:
    t = db.get(Ticket, ticket_id)
    if not t or t.user_id != user.id:
        raise NotFound("工单不存在")
    return t


def customer_reply(db: Session, user: User, ticket_id: int, body: str) -> TicketMessage:
    t = get_owned(db, user, ticket_id)
    if t.status == "closed":
        raise InvalidTransition("工单已关闭，如有新问题请重新提交")
    msg = TicketMessage(ticket_id=t.id, author_id=user.id, body=body.strip())
    db.add(msg)
    t.status, t.last_customer_message_at = "open", utcnow()
    notify_staff(db, "tickets.reply", "ticket_reply", "工单有新回复", f"{t.ticket_no} · {t.subject}", f"/admin/tickets/{t.id}")
    return msg


def customer_close(db: Session, user: User, ticket_id: int) -> Ticket:
    t = get_owned(db, user, ticket_id)
    if t.status == "closed":
        raise InvalidTransition("工单已经关闭")
    t.status = "closed"
    return t


def staff_reply(db: Session, staff: User, ticket_id: int, body: str, internal: bool, new_status: str | None,
                ip: str | None) -> TicketMessage:
    t = db.get(Ticket, ticket_id)
    if not t:
        raise NotFound("工单不存在")
    if not body.strip():
        raise AppError("回复内容不能为空")
    msg = TicketMessage(ticket_id=t.id, author_id=staff.id, body=body.strip(), is_internal=internal)
    db.add(msg)
    if not internal:
        t.last_staff_message_at = utcnow()
        t.status = new_status or "pending_customer"
        if t.assignee_id is None:
            t.assignee_id = staff.id
        notify(db, t.user, "ticket_reply", "客服回复了你的工单", f"{t.ticket_no} · {t.subject}", f"/app/tickets/{t.id}",
               email=True)
    elif new_status:
        t.status = new_status
    audit.record(db, staff, "ticket.reply", "ticket", t.id, {"internal": internal, "status": t.status}, ip)
    return msg


def staff_update(db: Session, staff: User, ticket_id: int, status: str | None, priority: str | None,
                 assignee_id: int | None, unassign: bool, ip: str | None) -> Ticket:
    t = db.get(Ticket, ticket_id)
    if not t:
        raise NotFound("工单不存在")
    changes = {}
    if status and status != t.status:
        changes["status"] = [t.status, status]
        t.status = status
        if status == "resolved":
            notify(db, t.user, "ticket_resolved", "工单已解决", f"{t.ticket_no} · {t.subject}。如问题仍存在，可直接回复重新打开。",
                   f"/app/tickets/{t.id}")
    if priority and priority != t.priority:
        changes["priority"] = [t.priority, priority]
        t.priority = priority
    if unassign:
        changes["assignee"] = [t.assignee_id, None]
        t.assignee_id = None
    elif assignee_id is not None and assignee_id != t.assignee_id:
        a = db.get(User, assignee_id)
        if not a or not a.is_staff:
            raise AppError("只能分配给员工账号")
        changes["assignee"] = [t.assignee_id, assignee_id]
        t.assignee_id = assignee_id
    if changes:
        audit.record(db, staff, "ticket.update", "ticket", t.id, changes, ip)
    return t
