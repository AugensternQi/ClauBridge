from fastapi import APIRouter, Depends, Request
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import client_ip
from app.core.ratelimit import limiter
from app.models import Announcement, Node, Plan, User
from app.models.base import utcnow
from app.providers.payments import mock_provider
from app.services import billing, health, pricing, site_settings

router = APIRouter(prefix="/api", tags=["public"])


@router.get("/health")
def healthcheck(db: Session = Depends(get_db)) -> dict:
    db.execute(text("SELECT 1"))
    return {"ok": True}


@router.get("/public/config")
def public_config(db: Session = Depends(get_db)) -> dict:
    s = get_settings()
    return {**site_settings.public(db), "payment_mode": s.payment_mode, "provisioner": s.provisioner,
            "environment": s.env}


def plans_payload(db: Session, user: User | None, kind: str = "new") -> dict:
    """Active plans with a server-side quote for `user` (None = a prospective first-time customer).

    The client only displays these numbers; the order endpoint re-quotes and locks the price itself.
    """
    plans = db.scalars(select(Plan).where(Plan.is_active.is_(True)).order_by(Plan.sort_order, Plan.id)).all()
    cfg = site_settings.load(db)
    now = utcnow()
    first_time = True if user is None else pricing.is_first_time_customer(db, user)
    quotes = {p.id: pricing.quote(db, user, p, kind, cfg, now, first_time=first_time) for p in plans}
    monthly = next((p for p in plans if p.period_months == 1), None)
    # The first-year comparison uses this viewer's real first-month price (launch offer, intro or regular).
    compare = pricing.plan_comparison(list(plans), quotes[monthly.id].amount_cents if monthly else None)
    items = []
    for p in plans:
        it = S.plan(p)
        it["quote"] = quotes[p.id].public()
        if p.id in compare:
            it["compare"] = compare[p.id]
        items.append(it)
    return {"items": items, "promo": pricing.promo_state(cfg, now).public(), "server_time": now.isoformat(),
            "first_time_customer": first_time, "kind": kind}


@router.get("/public/plans")
def public_plans(db: Session = Depends(get_db)) -> dict:
    return plans_payload(db, None)


@router.get("/public/status")
def public_status(db: Session = Depends(get_db)) -> dict:
    now = utcnow()
    nodes = db.scalars(select(Node).order_by(Node.region, Node.id)).all()
    if get_settings().env == "production":
        # Simulated nodes are a development/drill tool; production shows only nodes with real checks.
        nodes = [n for n in nodes if n.check_method != "simulated"]
    anns = db.scalars(select(Announcement).where(
        Announcement.is_published.is_(True), Announcement.show_on_status_page.is_(True),
        or_(Announcement.ends_at.is_(None), Announcement.ends_at > now),
    ).order_by(Announcement.created_at.desc()).limit(20)).all()
    node_items = [S.node(n, uptime=health.uptime(db, n.id)) for n in nodes]
    statuses = {n["status"] for n in node_items}
    if not node_items:
        overall = "unknown"
    elif "offline" in statuses or any(a.level == "incident" and not a.resolved_at for a in anns):
        overall = "partial_outage"
    elif "degraded" in statuses or "maintenance" in statuses:
        overall = "degraded"
    else:
        overall = "operational"
    return {"overall": overall, "nodes": node_items, "announcements": [S.announcement(a) for a in anns],
            "simulated": bool(node_items) and any(n["simulated"] for n in node_items),
            "generated_at": now.isoformat()}


@router.post("/payments/webhook/mock")
async def mock_webhook(request: Request, db: Session = Depends(get_db)) -> dict:
    """Webhook endpoint for the simulated provider; verifies the HMAC signature like a real one would."""
    limiter.hit(f"webhook:{client_ip(request)}", 120, 60)
    body = await request.body()
    event = mock_provider.verify_webhook(body, {k.lower(): v for k, v in request.headers.items()})
    order, outcome = billing.apply_payment_event(db, event, ip=client_ip(request))
    db.commit()
    return {"received": True, "outcome": outcome, "order_no": order.order_no}
