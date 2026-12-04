"""Business metrics computed from real records only. Demo rows (is_demo) are excluded
unless explicitly requested, and every response says which mode it is in."""

from datetime import datetime, timedelta

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from app.models import Node, Order, Plan, Refund, ServiceAccount, Subscription, Ticket, User
from app.models.base import utcnow
from app.services.numbering import CN


def _month_start(dt: datetime) -> datetime:
    local = dt.astimezone(CN)
    return local.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def _shift_month(dt: datetime, n: int) -> datetime:
    m = dt.month - 1 + n
    return dt.replace(year=dt.year + m // 12, month=m % 12 + 1)


def dashboard(db: Session, include_demo: bool = False) -> dict:
    now = utcnow()
    demo_o = [] if include_demo else [Order.is_demo.is_(False)]
    demo_s = [] if include_demo else [Subscription.is_demo.is_(False)]
    demo_u = [] if include_demo else [User.is_demo.is_(False)]

    # ---- revenue series (last 12 months, Beijing time months)
    start = _shift_month(_month_start(now), -11)
    months = [_shift_month(start, i) for i in range(12)]
    month_key = func.to_char(func.timezone("Asia/Shanghai", Order.paid_at), "YYYY-MM")
    gross_rows = dict(db.execute(
        select(month_key, func.sum(Order.amount_cents)).where(Order.paid_at.is_not(None), Order.paid_at >= start, *demo_o)
        .group_by(month_key)).all())
    rf_key = func.to_char(func.timezone("Asia/Shanghai", Refund.created_at), "YYYY-MM")
    refund_rows = dict(db.execute(
        select(rf_key, func.sum(Refund.amount_cents)).join(Order, Order.id == Refund.order_id)
        .where(Refund.status == "completed", Refund.created_at >= start, *demo_o).group_by(rf_key)).all())
    series = []
    for m in months:
        k = m.strftime("%Y-%m")
        g, r = int(gross_rows.get(k) or 0), int(refund_rows.get(k) or 0)
        series.append({"month": k, "gross_cents": g, "refund_cents": r, "net_cents": g - r})

    total_gross = int(db.scalar(select(func.coalesce(func.sum(Order.amount_cents), 0))
                                .where(Order.paid_at.is_not(None), *demo_o)) or 0)
    total_refund = int(db.scalar(select(func.coalesce(func.sum(Refund.amount_cents), 0))
                                 .join(Order, Order.id == Refund.order_id)
                                 .where(Refund.status == "completed", *demo_o)) or 0)

    # ---- MRR: normalise what each active subscription actually paid for its current term
    latest_paid = (select(Order.subscription_id, func.max(Order.id).label("oid"))
                   .where(Order.status.in_(("paid", "partially_refunded")), Order.subscription_id.is_not(None))
                   .group_by(Order.subscription_id).subquery())
    mrr_rows = db.execute(
        select(Order.amount_cents, Order.refunded_cents, Order.period_months)
        .join(latest_paid, latest_paid.c.oid == Order.id)
        .join(Subscription, Subscription.id == latest_paid.c.subscription_id)
        .where(Subscription.status == "active", *demo_s)).all()
    mrr = int(sum((a - r) / p for a, r, p in mrr_rows))

    def count(model, *where):
        return int(db.scalar(select(func.count()).select_from(model).where(*where)) or 0)

    active = count(Subscription, Subscription.status == "active", *demo_s)
    plan_mix = [{"plan": name, "count": int(c)} for name, c in db.execute(
        select(Plan.name, func.count()).join(Subscription, Subscription.plan_id == Plan.id)
        .where(Subscription.status == "active", *demo_s).group_by(Plan.name).order_by(func.count().desc())).all()]

    customers_total = count(User, User.role == "customer", *demo_u)
    paying = int(db.scalar(select(func.count(func.distinct(Order.user_id)))
                           .where(Order.paid_at.is_not(None), *demo_o)) or 0)

    return {
        "include_demo": include_demo,
        "generated_at": now.isoformat(),
        "revenue": {"total_gross_cents": total_gross, "total_refund_cents": total_refund,
                    "total_net_cents": total_gross - total_refund, "series": series,
                    "this_month_net_cents": series[-1]["net_cents"], "last_month_net_cents": series[-2]["net_cents"]},
        "mrr_cents": mrr,
        "subscriptions": {
            "active": active,
            "suspended": count(Subscription, Subscription.status == "suspended", *demo_s),
            "expired": count(Subscription, Subscription.status == "expired", *demo_s),
            "expiring_7d": count(Subscription, Subscription.status == "active",
                                 Subscription.current_period_end <= now + timedelta(days=7), *demo_s),
            "churned_30d": count(Subscription, Subscription.status == "expired",
                                 Subscription.expired_at >= now - timedelta(days=30), *demo_s),
            "plan_mix": plan_mix,
        },
        "customers": {
            "total": customers_total,
            "new_30d": count(User, User.role == "customer", User.created_at >= now - timedelta(days=30), *demo_u),
            "paying": paying,
            "conversion_rate": round(100 * paying / customers_total, 1) if customers_total else None,
        },
        "todo": {
            "transfers_to_confirm": count(Order, Order.status == "pending", Order.customer_note.is_not(None),
                                          Order.expires_at > now, *demo_o),
            "open_tickets": count(Ticket, Ticket.status == "open"),
            "failed_services": int(db.scalar(select(func.count()).select_from(ServiceAccount)
                                             .join(Subscription, Subscription.id == ServiceAccount.subscription_id)
                                             .where(ServiceAccount.status == "failed", Subscription.status == "active")) or 0),
            "nodes_unhealthy": count(Node, Node.status.in_(("offline", "degraded"))),
            "renewals_30d": count(Order, and_(Order.kind == "renewal", Order.paid_at >= now - timedelta(days=30)), *demo_o),
        },
    }
