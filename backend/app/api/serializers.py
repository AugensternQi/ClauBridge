"""Explicit output shaping. Nothing leaves the API unless it is listed here — no accidental
leaks of password hashes, encrypted credentials or internal notes."""

from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.permissions import ROLE_PERMISSIONS
from app.models import (
    Announcement, Node, Notification, Order, Payment, Plan, Refund, ServiceAccount, Subscription, SubscriptionEvent,
    Ticket, TicketMessage, User,
)
from app.models.base import utcnow


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


def plan(p: Plan) -> dict:
    return {"id": p.id, "code": p.code, "name": p.name, "tagline": p.tagline, "period_months": p.period_months,
            "price_cents": p.price_cents, "intro_price_cents": p.intro_price_cents,
            "currency": p.currency, "features": p.features or [],
            "is_active": p.is_active, "is_featured": p.is_featured, "sort_order": p.sort_order,
            "is_draft": p.is_draft, "description": p.description, "fulfillment": p.fulfillment,
            "category": category(p.category) if p.category else None, "archived_at": iso(p.archived_at),
            "monthly_equivalent_cents": round(p.price_cents / p.period_months)}


def category(c) -> dict:
    return {"id": c.id, "code": c.code, "name": c.name, "description": c.description,
            "is_visible": c.is_visible, "sort_order": c.sort_order}


def user_self(u: User) -> dict:
    return {"id": u.id, "email": u.email, "display_name": u.display_name, "role": u.role,
            "account_type": u.account_type, "wechat_id": u.wechat_id, "use_case": u.use_case,
            "onboarded": u.onboarded_at is not None, "created_at": iso(u.created_at),
            "is_staff": u.is_staff, "permissions": sorted(ROLE_PERMISSIONS.get(u.role, set())),
            "organization": ({"id": u.organization.id, "name": u.organization.name,
                              "billing_email": u.organization.billing_email, "tax_id": u.organization.tax_id,
                              "billing_address": u.organization.billing_address} if u.organization else None)}


def user_admin(u: User) -> dict:
    return {"id": u.id, "email": u.email, "display_name": u.display_name, "role": u.role, "status": u.status,
            "account_type": u.account_type, "company_name": u.organization.name if u.organization else None,
            "wechat_id": u.wechat_id, "use_case": u.use_case, "created_at": iso(u.created_at),
            "last_login_at": iso(u.last_login_at), "is_demo": u.is_demo, "admin_note": u.admin_note,
            "locked_until": iso(u.locked_until), "anonymized_at": iso(u.anonymized_at),
            "email_verified": u.email_verified_at is not None}


def service(svc: ServiceAccount | None, staff: bool = False) -> dict | None:
    if not svc:
        return None
    out = {"status": svc.status, "provider": svc.provider, "simulated": svc.provider == "mock",
           "node": ({"code": svc.node.code, "name": svc.node.name, "region": svc.node.region, "status": svc.node.status}
                    if svc.node else None),
           "has_credential": bool(svc.credential_encrypted), "credential_rotated_at": iso(svc.credential_rotated_at),
           "terminated_at": iso(svc.terminated_at)}
    if staff:
        out.update({"external_ref": svc.external_ref, "last_error": svc.last_error})
    elif svc.status == "failed":
        out["last_error"] = "服务开通遇到问题，我们已收到通知并在处理中"
    return out


def subscription(s: Subscription, staff: bool = False) -> dict:
    now = utcnow()
    days_left = (s.current_period_end - now).total_seconds() / 86400
    out = {"id": s.id, "sub_no": s.sub_no, "label": s.label, "status": s.status,
           # price_cents is the recurring price: what the next renewal of this plan costs.
           "plan": {"id": s.plan.id, "name": s.plan.name, "period_months": s.plan.period_months,
                    "price_cents": s.plan.price_cents},
           "started_at": iso(s.started_at), "current_period_end": iso(s.current_period_end),
           "days_left": max(0, int(days_left)) if days_left > 0 else 0,
           "hours_left": max(0, int(days_left * 24)),
           "renewal_reminders": s.renewal_reminders, "suspended_reason": s.suspended_reason,
           "cancelled_at": iso(s.cancelled_at), "expired_at": iso(s.expired_at),
           "service": service(s.service, staff), "is_demo": s.is_demo, "grant_type": s.grant_type}
    if staff:
        out["user"] = {"id": s.user.id, "email": s.user.email, "display_name": s.user.display_name}
    return out


def sub_event(e: SubscriptionEvent) -> dict:
    return {"id": e.id, "event": e.event, "detail": e.detail, "created_at": iso(e.created_at), "by_staff": e.actor_id is not None}


def payment(p: Payment) -> dict:
    return {"id": p.id, "provider": p.provider, "provider_txn_id": p.provider_txn_id, "amount_cents": p.amount_cents,
            "status": p.status, "note": p.note, "created_at": iso(p.created_at)}


def refund(r: Refund) -> dict:
    return {"id": r.id, "refund_no": r.refund_no, "amount_cents": r.amount_cents, "reason": r.reason,
            "status": r.status, "terminate_subscription": r.terminate_subscription, "created_at": iso(r.created_at),
            "order_id": r.order_id}


def order(o: Order, staff: bool = False, detail: bool = False) -> dict:
    snap = o.plan_snapshot or {}
    out = {"id": o.id, "order_no": o.order_no, "kind": o.kind, "status": o.status, "amount_cents": o.amount_cents,
           "price_type": o.price_type,
           # Recurring price frozen at order time, so customers always see what renewals cost.
           "regular_price_cents": snap.get("regular_price_cents", snap.get("price_cents")),
           "refunded_cents": o.refunded_cents, "currency": o.currency, "period_months": o.period_months,
           "plan_name": o.plan_snapshot.get("name"), "plan_id": o.plan_id, "subscription_id": o.subscription_id,
           "payment_method": o.payment_method, "created_at": iso(o.created_at), "expires_at": iso(o.expires_at),
           "paid_at": iso(o.paid_at), "customer_note": o.customer_note, "is_demo": o.is_demo,
           "cancelled_at": iso(o.cancelled_at), "cancel_reason": o.cancel_reason, "created_by_staff": o.created_by_id is not None,
           "manual_price_reason": snap.get("manual_price_reason"),
           "seconds_to_expiry": max(0, int((o.expires_at - utcnow()).total_seconds())) if o.status == "pending" else 0}
    if detail:
        out["payments"] = [payment(p) for p in o.payments if staff or p.status == "succeeded"]
        out["refunds"] = [refund(r) for r in o.refunds if staff or r.status == "completed"]
    if staff:
        out["user"] = {"id": o.user.id, "email": o.user.email, "display_name": o.user.display_name}
    return out


def notification(n: Notification) -> dict:
    return {"id": n.id, "kind": n.kind, "title": n.title, "body": n.body, "link": n.link,
            "read": n.read_at is not None, "created_at": iso(n.created_at)}


def ticket_msg(m: TicketMessage, viewer_is_staff: bool) -> dict:
    return {"id": m.id, "body": m.body, "is_internal": m.is_internal, "created_at": iso(m.created_at),
            "from_staff": m.author.is_staff,
            "author_name": (m.author.display_name if (viewer_is_staff or not m.author.is_staff) else "客服团队")}


def ticket(t: Ticket, staff: bool = False, with_messages: bool = False) -> dict:
    out = {"id": t.id, "ticket_no": t.ticket_no, "subject": t.subject, "category": t.category, "priority": t.priority,
           "status": t.status, "subscription_id": t.subscription_id, "order_id": t.order_id,
           "created_at": iso(t.created_at), "updated_at": iso(t.updated_at),
           "last_customer_message_at": iso(t.last_customer_message_at),
           "last_staff_message_at": iso(t.last_staff_message_at)}
    if staff:
        out["user"] = {"id": t.user.id, "email": t.user.email, "display_name": t.user.display_name}
        out["assignee"] = ({"id": t.assignee.id, "display_name": t.assignee.display_name} if t.assignee else None)
        out["is_demo"] = t.is_demo
    if with_messages:
        out["messages"] = [ticket_msg(m, staff) for m in t.messages if staff or not m.is_internal]
    return out


def announcement(a: Announcement) -> dict:
    return {"id": a.id, "title": a.title, "body": a.body, "level": a.level, "is_published": a.is_published,
            "show_on_status_page": a.show_on_status_page, "starts_at": iso(a.starts_at), "ends_at": iso(a.ends_at),
            "resolved_at": iso(a.resolved_at), "created_at": iso(a.created_at), "updated_at": iso(a.updated_at)}


def node(n: Node, staff: bool = False, uptime: float | None = None, load: int | None = None) -> dict:
    out = {"id": n.id, "code": n.code, "name": n.name, "region": n.region, "status": n.status,
           "simulated": n.check_method == "simulated", "last_checked_at": iso(n.last_checked_at),
           "latency_ms": n.last_latency_ms, "public_note": n.public_note, "uptime_7d": uptime}
    if staff:
        out.update({"host": n.host, "port": n.port, "check_method": n.check_method, "simulated_state": n.simulated_state,
                    "maintenance": n.maintenance, "capacity": n.capacity, "accepting_new": n.accepting_new,
                    "load": load, "retired_at": iso(n.retired_at), "archived_at": iso(n.archived_at)})
    return out


def paginate(db: Session, query, page: int, page_size: int, mapper) -> dict:
    page, page_size = max(1, page), min(max(1, page_size), 100)
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    rows = db.scalars(query.limit(page_size).offset((page - 1) * page_size)).all()
    return {"items": [mapper(r) for r in rows], "total": total, "page": page, "page_size": page_size}
