from typing import Any

from fastapi import APIRouter, Body, Depends
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.api.admin.business import _audit, _like
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import Ctx, require, require_staff
from app.core.errors import AppError, Conflict, Forbidden, NotFound
from app.core.permissions import PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS
from app.core.security import hash_password, validate_password_strength
from app.models import AuditLog, EmailOutbox, Ticket, User
from app.schemas.inputs import RoleIn, StaffCreateIn, StaffReplyIn, TicketUpdateIn
from app.services import audit, jobs, site_settings, tickets
from app.services.auth import revoke_all

router = APIRouter(prefix="/api/admin", tags=["admin"])


# ---------------------------------------------------------------- tickets

@router.get("/tickets")
def list_tickets(q: str | None = None, status: str | None = None, mine: bool = False, unassigned: bool = False,
                 category: str | None = None, page: int = 1, page_size: int = 20,
                 ctx: Ctx = Depends(require("tickets.view")), db: Session = Depends(get_db)) -> dict:
    query = select(Ticket).join(User, User.id == Ticket.user_id)
    if q:
        like = _like(q.strip())
        query = query.where(or_(Ticket.ticket_no.ilike(like), Ticket.subject.ilike(like), User.email.ilike(like)))
    if status == "active":
        query = query.where(Ticket.status.in_(("open", "pending_customer")))
    elif status:
        query = query.where(Ticket.status == status)
    if category:
        query = query.where(Ticket.category == category)
    if mine:
        query = query.where(Ticket.assignee_id == ctx.user.id)
    if unassigned:
        query = query.where(Ticket.assignee_id.is_(None))
    # Customer-waiting tickets first, oldest first; then the rest by recency
    query = query.order_by((Ticket.status != "open"), Ticket.priority.in_(("urgent", "high")).desc(), Ticket.updated_at.desc())
    return S.paginate(db, query, page, page_size, lambda t: S.ticket(t, staff=True))


@router.get("/tickets/{tid}")
def get_ticket(tid: int, _: Ctx = Depends(require("tickets.view")), db: Session = Depends(get_db)) -> dict:
    t = db.get(Ticket, tid)
    if not t:
        raise NotFound("工单不存在")
    return {"ticket": S.ticket(t, staff=True, with_messages=True)}


@router.post("/tickets/{tid}/reply")
def reply(tid: int, body: StaffReplyIn, ctx: Ctx = Depends(require("tickets.reply")), db: Session = Depends(get_db)) -> dict:
    tickets.staff_reply(db, ctx.user, tid, body.body, body.internal, body.status, ctx.ip)
    db.commit()
    t = db.get(Ticket, tid)
    db.refresh(t)
    return {"ticket": S.ticket(t, staff=True, with_messages=True)}


@router.patch("/tickets/{tid}")
def update_ticket(tid: int, body: TicketUpdateIn, ctx: Ctx = Depends(require("tickets.reply")), db: Session = Depends(get_db)) -> dict:
    t = tickets.staff_update(db, ctx.user, tid, body.status, body.priority, body.assignee_id, body.unassign, ctx.ip)
    db.commit()
    db.refresh(t)
    return {"ticket": S.ticket(t, staff=True, with_messages=True)}


class BulkTicketIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)
    status: str = Field(pattern="^(resolved|closed)$")


@router.post("/tickets/bulk-status")
def bulk_tickets(body: BulkTicketIn, ctx: Ctx = Depends(require("tickets.reply")), db: Session = Depends(get_db)) -> dict:
    n = 0
    for tid in body.ids:
        t = db.get(Ticket, tid)
        if t and t.status != body.status:
            tickets.staff_update(db, ctx.user, tid, body.status, None, None, False, ctx.ip)
            n += 1
    db.commit()
    return {"updated": n}


# ---------------------------------------------------------------- staff & roles

@router.get("/staff")
def staff(_: Ctx = Depends(require_staff), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(User).where(User.role != "customer").order_by(User.id)).all()
    return {"items": [S.user_admin(u) for u in rows],
            "roles": [{"role": r, "label": ROLE_LABELS[r], "permissions": sorted(ROLE_PERMISSIONS[r])} for r in ("owner", "customer")],
            "permissions": PERMISSIONS}


@router.post("/staff")
def create_staff(body: StaffCreateIn, ctx: Ctx = Depends(require("staff.manage")), db: Session = Depends(get_db)) -> dict:
    validate_password_strength(body.password)
    u = User(email=body.email.lower(), display_name=body.display_name, role=body.role, status="active",
             password_hash=hash_password(body.password), account_type="individual")
    db.add(u)
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("该邮箱已存在。如需将现有用户设为员工，请修改其角色。") from e
    audit.record(db, ctx.user, "staff.create", "user", u.id, {"role": body.role}, ctx.ip)
    db.commit()
    return {"user": S.user_admin(u)}


@router.put("/users/{user_id}/role")
def set_role(user_id: int, body: RoleIn, ctx: Ctx = Depends(require("staff.manage")), db: Session = Depends(get_db)) -> dict:
    u = db.get(User, user_id)
    if not u:
        raise NotFound("用户不存在")
    if u.id == ctx.user.id:
        raise Forbidden("不能修改自己的角色")
    if u.role == "owner" and body.role != "owner":
        owners = db.scalar(select(func.count()).select_from(User).where(User.role == "owner", User.status == "active"))
        if owners <= 1:
            raise AppError("系统至少需要保留一名所有者")
    old = u.role
    u.role = body.role
    revoke_all(db, u.id)  # permissions changed: force re-login
    audit.record(db, ctx.user, "staff.role_change", "user", u.id, {"from": old, "to": body.role}, ctx.ip)
    db.commit()
    return {"user": S.user_admin(u)}


@router.put("/staff/{user_id}/status")
def set_staff_status(user_id: int, status: str = Body(..., embed=True), ctx: Ctx = Depends(require("staff.manage")),
                     db: Session = Depends(get_db)) -> dict:
    if status not in ("active", "disabled"):
        raise AppError("状态无效")
    u = db.get(User, user_id)
    if not u or u.role == "customer":
        raise NotFound("员工不存在")
    if u.id == ctx.user.id:
        raise Forbidden("不能停用自己的账号")
    u.status = status
    if status == "disabled":
        revoke_all(db, u.id)
    audit.record(db, ctx.user, "staff.status", "user", u.id, {"status": status}, ctx.ip)
    db.commit()
    return {"user": S.user_admin(u)}


# ---------------------------------------------------------------- audit, outbox, settings, jobs

@router.get("/audit")
def audit_logs(q: str | None = None, action: str | None = None, page: int = 1, page_size: int = 50,
               _: Ctx = Depends(require("audit.view")), db: Session = Depends(get_db)) -> dict:
    query = select(AuditLog)
    if q:
        like = _like(q.strip())
        query = query.where(or_(AuditLog.actor_label.ilike(like), AuditLog.target_id.ilike(like), AuditLog.action.ilike(like)))
    if action:
        query = query.where(AuditLog.action.startswith(action))
    return S.paginate(db, query.order_by(AuditLog.id.desc()), page, page_size, _audit)


@router.get("/outbox")
def outbox(q: str | None = None, page: int = 1, page_size: int = 30, _: Ctx = Depends(require("outbox.view")),
           db: Session = Depends(get_db)) -> dict:
    query = select(EmailOutbox)
    if q:
        query = query.where(EmailOutbox.to_email.ilike(_like(q.strip())))

    def m(e: EmailOutbox) -> dict:
        return {"id": e.id, "to": e.to_email, "subject": e.subject, "body": e.body, "status": e.status,
                "template": e.template, "created_at": S.iso(e.created_at), "sent_at": S.iso(e.sent_at),
                "last_error": e.last_error}

    return S.paginate(db, query.order_by(EmailOutbox.id.desc()), page, page_size, m)


@router.get("/settings")
def get_site_settings(_: Ctx = Depends(require("settings.manage")), db: Session = Depends(get_db)) -> dict:
    s = get_settings()
    return {"settings": site_settings.load(db).model_dump(exclude=site_settings.PROMO_KEYS),
            "runtime": {"environment": s.env, "payment_mode": s.payment_mode, "provisioner": s.provisioner, "email_ready": s.email_delivery_ready, "email_from": s.smtp_from if s.email_delivery_ready else None,
                        "scheduler": s.run_scheduler, "scheduler_interval_seconds": s.scheduler_interval_seconds}}


@router.patch("/settings")
def patch_site_settings(changes: dict[str, Any], ctx: Ctx = Depends(require("settings.manage")), db: Session = Depends(get_db)) -> dict:
    if set(changes) & site_settings.PROMO_KEYS:
        raise AppError("上线优惠请在「套餐与定价」页面设置", "promo_settings_elsewhere")
    cfg, diff = site_settings.update(db, changes, ctx.user.id)
    if diff:
        audit.record(db, ctx.user, "settings.update", "settings", None, diff, ctx.ip)
    db.commit()
    return {"settings": cfg.model_dump(exclude=site_settings.PROMO_KEYS), "changed": sorted(diff)}


@router.post("/jobs/run")
def run_jobs(ctx: Ctx = Depends(require("system.run_jobs")), db: Session = Depends(get_db)) -> dict:
    result = jobs.run_cycle()
    audit.record(db, ctx.user, "jobs.run", None, None, result, ctx.ip)
    db.commit()
    return {"result": result}
