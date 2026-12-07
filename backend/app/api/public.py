from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy import or_, select, text
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import client_ip
from app.core.ratelimit import limiter
from app.core.errors import NotFound
from app.models import Announcement, MediaAsset, Node, Plan, ProductCategory, User
from app.models.base import utcnow
from app.providers.payments import mock_provider
from app.services import announcements, billing, health, pricing, site_settings
from app.services import content as cms

router = APIRouter(prefix="/api", tags=["public"])


@router.get("/health")
def healthcheck(db: Session = Depends(get_db)) -> dict:
    db.execute(text("SELECT 1"))
    return {"ok": True}


@router.get("/public/content")
def public_content(db: Session = Depends(get_db)) -> dict:
    """Published homepage, footer and legal documents (shipped defaults where nothing is published).
    Email templates are never exposed here."""
    return cms.public_bundle(db)


@router.get("/public/media/{asset_id}")
def public_media(asset_id: int, db: Session = Depends(get_db)) -> Response:
    a = db.get(MediaAsset, asset_id)
    if not a:
        raise NotFound("图片不存在")
    return Response(content=a.data, media_type=a.content_type, headers={
        "Cache-Control": "public, max-age=31536000, immutable", "Content-Disposition": "inline",
        "ETag": f'"{a.sha256}"'})


@router.get("/public/config")
def public_config(db: Session = Depends(get_db)) -> dict:
    s = get_settings()
    return {**site_settings.public(db), "payment_mode": s.payment_mode, "provisioner": s.provisioner,
            "environment": s.env}


def plans_payload(db: Session, user: User | None, kind: str = "new") -> dict:
    """Plans on sale, grouped by product category, each with a server-side quote for `user`
    (None = a prospective first-time customer). Drafts and hidden categories are never included.

    The client only displays these numbers; the order endpoint re-quotes and locks the price itself.
    """
    plans = db.scalars(
        select(Plan).outerjoin(ProductCategory, Plan.category_id == ProductCategory.id)
        .where(Plan.is_active.is_(True), Plan.is_draft.is_(False),
               or_(Plan.category_id.is_(None), ProductCategory.is_visible.is_(True)))
        .order_by(ProductCategory.sort_order.nulls_last(), Plan.sort_order, Plan.id)
    ).all()
    cfg = site_settings.load(db)
    now = utcnow()
    first_time = True if user is None else pricing.is_first_time_customer(db, user)
    promotions = pricing.active_promotions(db, now)
    quotes = {p.id: pricing.quote(db, user, p, kind, cfg, now, first_time=first_time, promotions=promotions)
              for p in plans}
    # Savings comparisons only between plans of the same product category.
    compare: dict[int, dict] = {}
    groups: dict[int | None, list[Plan]] = {}
    for p in plans:
        groups.setdefault(p.category_id, []).append(p)
    for group in groups.values():
        monthly = next((p for p in group if p.period_months == 1), None)
        compare.update(pricing.plan_comparison(group, quotes[monthly.id].amount_cents if monthly else None))
    items = []
    for p in plans:
        it = S.plan(p)
        it["quote"] = quotes[p.id].public()
        if p.id in compare:
            it["compare"] = compare[p.id]
        items.append(it)
    cats = {p.category.id: S.category(p.category) for p in plans if p.category is not None}
    on_sale = {p.id for p in plans}
    campaigns = [{"id": c.id, "name": c.name, "description": c.description, "ends_at": S.iso(c.ends_at),
                  "show_countdown": c.show_countdown and c.ends_at is not None,
                  "plan_ids": [i.plan_id for i in c.items if i.plan_id in on_sale]}
                 for c in promotions]
    return {"items": items, "categories": list(cats.values()),
            "campaigns": [c for c in campaigns if c["plan_ids"]],
            "promo": pricing.promo_state(cfg, now).public(), "server_time": now.isoformat(),
            "first_time_customer": first_time, "kind": kind}


@router.get("/public/plans")
def public_plans(db: Session = Depends(get_db)) -> dict:
    return plans_payload(db, None)


@router.get("/public/status")
def public_status(db: Session = Depends(get_db)) -> dict:
    now = utcnow()
    nodes = db.scalars(select(Node).where(Node.retired_at.is_(None)).order_by(Node.region, Node.id)).all()
    if get_settings().env == "production":
        # Simulated nodes are a development/drill tool; production shows only nodes with real checks.
        nodes = [n for n in nodes if n.check_method != "simulated"]
    anns = db.scalars(select(Announcement).where(
        announcements.visible(now), Announcement.show_on_status_page.is_(True),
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
