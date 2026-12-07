from fastapi import APIRouter, Depends
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.db import get_db
from app.core.deps import Ctx, require
from app.core.errors import AppError, Conflict, NotFound
from app.models import (
    Announcement, Node, NodeCheck, Order, Plan, ProductCategory, Promotion, PromotionItem, ServiceAccount, Subscription,
    User,
)
from app.models.base import utcnow
from app.schemas.inputs import (
    AnnouncementIn, AnnouncementUpdateIn, CampaignIn, CampaignUpdateIn, CategoryIn, CategoryUpdateIn, NodeIn,
    NodeUpdateIn, PlanIn, PlanUpdateIn, PromotionUpdateIn,
)
from app.services import audit, health, pricing, site_settings
from app.services.notify import notify

router = APIRouter(prefix="/api/admin", tags=["admin"])


# ---------------------------------------------------------------- plans

@router.get("/plans")
def plans(_: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Plan).order_by(Plan.sort_order, Plan.id)).all()
    counts = dict(db.execute(select(Subscription.plan_id, func.count()).where(Subscription.status == "active")
                             .group_by(Subscription.plan_id)).all())
    return {"items": [{**S.plan(p), "active_subscriptions": int(counts.get(p.id, 0))} for p in rows]}


def _check_intro(intro: int | None, regular: int) -> None:
    if intro is not None and intro >= regular:
        raise AppError("首期优惠价必须低于常规价格", "invalid_intro_price")


def _check_plan(db: Session, p: Plan) -> None:
    if p.is_draft and p.is_active:
        raise AppError("草稿不能同时在售：请先将可售状态改为「在售」再发布", "draft_not_sellable")
    if p.category_id is not None and db.get(ProductCategory, p.category_id) is None:
        raise AppError("所选产品分类不存在", "invalid_category")
    # A campaign price must stay below the regular price it discounts.
    bad = db.scalar(select(PromotionItem).where(PromotionItem.plan_id == p.id, PromotionItem.price_cents >= p.price_cents))
    if bad is not None:
        raise AppError("该产品参与的促销活动价格不低于新的常规价，请先调整促销价格", "campaign_price_conflict")


@router.post("/plans")
def create_plan(body: PlanIn, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    _check_intro(body.intro_price_cents, body.price_cents)
    p = Plan(**body.model_dump(), currency="CNY")
    _check_plan(db, p)
    db.add(p)
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("套餐代码已存在") from e
    audit.record(db, ctx.user, "plan.create", "plan", p.id, body.model_dump(), ctx.ip)
    db.commit()
    return {"plan": S.plan(p)}


@router.patch("/plans/{plan_id}")
def update_plan(plan_id: int, body: PlanUpdateIn, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    p = db.get(Plan, plan_id)
    if not p:
        raise NotFound("套餐不存在")
    changes = {}
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is None and k not in ("intro_price_cents", "category_id", "description"):
            continue  # null only has meaning for the optional fields
        if getattr(p, k) != v:
            changes[k] = [getattr(p, k), v]
            setattr(p, k, v)
    _check_intro(p.intro_price_cents, p.price_cents)
    _check_plan(db, p)
    if changes:
        # Existing orders keep their plan_snapshot price; only new orders see the change.
        audit.record(db, ctx.user, "plan.update", "plan", p.id, changes, ctx.ip)
    db.commit()
    return {"plan": S.plan(p)}


# ---------------------------------------------------------------- product categories
def _categories_out(db: Session) -> dict:
    counts = dict(db.execute(select(Plan.category_id, func.count()).group_by(Plan.category_id)).all())
    rows = db.scalars(select(ProductCategory).order_by(ProductCategory.sort_order, ProductCategory.id)).all()
    return {"items": [{**S.category(c), "plan_count": int(counts.get(c.id, 0))} for c in rows]}


@router.get("/categories")
def categories(_: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    return _categories_out(db)


@router.post("/categories")
def create_category(body: CategoryIn, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    c = ProductCategory(**body.model_dump())
    db.add(c)
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("分类代码已存在") from e
    audit.record(db, ctx.user, "category.create", "category", c.id, body.model_dump(), ctx.ip)
    db.commit()
    return {"category": S.category(c)}


@router.patch("/categories/{cat_id}")
def update_category(cat_id: int, body: CategoryUpdateIn, ctx: Ctx = Depends(require("plans.manage")),
                    db: Session = Depends(get_db)) -> dict:
    c = db.get(ProductCategory, cat_id)
    if not c:
        raise NotFound("分类不存在")
    changes = {}
    for k, v in body.model_dump(exclude_unset=True).items():
        if v is None and k != "description":
            continue
        if getattr(c, k) != v:
            changes[k] = [getattr(c, k), v]
            setattr(c, k, v)
    if changes:
        audit.record(db, ctx.user, "category.update", "category", c.id, changes, ctx.ip)
    db.commit()
    return {"category": S.category(c)}


@router.delete("/categories/{cat_id}")
def delete_category(cat_id: int, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    c = db.get(ProductCategory, cat_id)
    if not c:
        raise NotFound("分类不存在")
    if db.scalar(select(func.count()).select_from(Plan).where(Plan.category_id == c.id)):
        raise Conflict("该分类下还有产品，请先移走或改为隐藏", "category_not_empty")
    audit.record(db, ctx.user, "category.delete", "category", c.id, {"code": c.code, "name": c.name}, ctx.ip)
    db.delete(c)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- promotion campaigns
def _campaign_out(db: Session, p: Promotion) -> dict:
    now = utcnow()
    used = dict(db.execute(select(Order.status, func.count()).where(Order.promotion_id == p.id)
                           .group_by(Order.status)).all())
    return {
        "id": p.id, "name": p.name, "description": p.description, "enabled": p.enabled,
        "starts_at": S.iso(p.starts_at), "ends_at": S.iso(p.ends_at), "show_countdown": p.show_countdown,
        "include_renewals": p.include_renewals, "new_customers_only": p.new_customers_only,
        "hold_minutes": p.hold_minutes, "status": pricing.promotion_status(p, now),
        "items": [{"plan_id": i.plan_id, "plan_code": i.plan.code, "plan_name": i.plan.name,
                   "plan_is_draft": i.plan.is_draft, "plan_is_active": i.plan.is_active,
                   "period_months": i.plan.period_months, "regular_price_cents": i.plan.price_cents,
                   "price_cents": i.price_cents} for i in p.items],
        "orders": {"total": int(sum(used.values())), "paid": int(sum(used.get(k, 0) for k in pricing.PAID_STATES))},
        "created_at": S.iso(p.created_at), "updated_at": S.iso(p.updated_at),
    }


def _apply_items(db: Session, p: Promotion, items: list) -> list[dict]:
    """Replace the campaign's products and prices; validated against the current regular prices."""
    seen: set[int] = set()
    out = []
    for it in items:
        if it.plan_id in seen:
            raise AppError("同一产品不能在一个活动中出现两次", "duplicate_campaign_item")
        seen.add(it.plan_id)
        plan = db.get(Plan, it.plan_id)
        if plan is None:
            raise AppError("活动包含不存在的产品", "invalid_campaign_item")
        if it.price_cents >= plan.price_cents:
            raise AppError(f"「{plan.name}」的促销价必须低于常规价 {plan.price_cents / 100:g} 元", "invalid_campaign_price")
        out.append({"plan_id": plan.id, "plan_code": plan.code, "price_cents": it.price_cents})
    p.items.clear()
    db.flush()
    for row in out:
        p.items.append(PromotionItem(plan_id=row["plan_id"], price_cents=row["price_cents"]))
    return out


def _check_window(p: Promotion) -> None:
    """Checked before anything is flushed, so a bad window is a 400 and not a constraint error."""
    for t in (p.starts_at, p.ends_at):
        if t is not None and t.tzinfo is None:
            raise AppError("活动时间必须包含时区", "invalid_campaign_window")
    if p.starts_at and p.ends_at and p.ends_at <= p.starts_at:
        raise AppError("结束时间必须晚于开始时间", "invalid_campaign_window")
    if p.show_countdown and p.ends_at is None:
        raise AppError("显示倒计时需要设置结束时间", "countdown_without_end")


def _check_campaign(p: Promotion) -> None:
    _check_window(p)
    if p.enabled and not p.items:
        raise AppError("启用前请至少添加一个适用产品", "campaign_without_items")


@router.get("/campaigns")
def campaigns(_: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Promotion).order_by(Promotion.id.desc())).all()
    return {"items": [_campaign_out(db, p) for p in rows], "server_time": utcnow().isoformat()}


@router.post("/campaigns")
def create_campaign(body: CampaignIn, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    data = body.model_dump(exclude={"items"})
    p = Promotion(**data)
    _check_window(p)
    db.add(p)
    db.flush()
    items = _apply_items(db, p, body.items)
    _check_campaign(p)
    audit.record(db, ctx.user, "campaign.create", "promotion", p.id,
                 {**body.model_dump(exclude={"items"}, mode="json"), "items": items}, ctx.ip)
    db.commit()
    db.refresh(p)
    return {"campaign": _campaign_out(db, p)}


@router.patch("/campaigns/{campaign_id}")
def update_campaign(campaign_id: int, body: CampaignUpdateIn, ctx: Ctx = Depends(require("plans.manage")),
                    db: Session = Depends(get_db)) -> dict:
    """Changes apply to new quotes only: orders already created keep the price locked on them."""
    p = db.get(Promotion, campaign_id)
    if not p:
        raise NotFound("活动不存在")
    changes: dict = {}
    for k, v in body.model_dump(exclude_unset=True, exclude={"items"}).items():
        if v is None and k not in ("starts_at", "ends_at", "description"):
            continue
        if getattr(p, k) != v:
            old = getattr(p, k)
            changes[k] = [S.iso(old) if hasattr(old, "isoformat") else old, S.iso(v) if hasattr(v, "isoformat") else v]
            setattr(p, k, v)
    _check_window(p)
    if body.items is not None:
        before = [{"plan_id": i.plan_id, "price_cents": i.price_cents} for i in p.items]
        after = _apply_items(db, p, body.items)
        if before != [{"plan_id": a["plan_id"], "price_cents": a["price_cents"]} for a in after]:
            changes["items"] = [before, after]
    _check_campaign(p)
    if changes:
        audit.record(db, ctx.user, "campaign.update", "promotion", p.id, changes, ctx.ip)
    db.commit()
    db.refresh(p)
    return {"campaign": _campaign_out(db, p)}


@router.delete("/campaigns/{campaign_id}")
def delete_campaign(campaign_id: int, ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    p = db.get(Promotion, campaign_id)
    if not p:
        raise NotFound("活动不存在")
    if db.scalar(select(func.count()).select_from(Order).where(Order.promotion_id == p.id)):
        raise Conflict("已有订单使用过该活动价格，不能删除；如需停止请关闭活动开关", "campaign_in_use")
    audit.record(db, ctx.user, "campaign.delete", "promotion", p.id, {"name": p.name}, ctx.ip)
    db.delete(p)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- launch promotion

def _promotion_out(db: Session) -> dict:
    cfg = site_settings.load(db)
    state = pricing.promo_state(cfg, utcnow())
    counts = dict(db.execute(select(Order.price_type, func.count()).where(
        Order.status.in_(pricing.PAID_STATES), Order.is_demo.is_(False)).group_by(Order.price_type)).all())
    plan = db.scalar(select(Plan).where(Plan.code == cfg.launch_promo_plan_code))
    return {"settings": cfg.model_dump(include=site_settings.PROMO_KEYS, mode="json"),
            "state": state.public(), "server_time": utcnow().isoformat(),
            "plan": S.plan(plan) if plan else None,
            "paid_orders_by_price_type": {k: int(counts.get(k, 0)) for k in ("launch_promo", "intro", "regular")}}


def _validate_promotion(db: Session, cfg: "site_settings.SiteConfig") -> None:
    plan = db.scalar(select(Plan).where(Plan.code == cfg.launch_promo_plan_code))
    if not plan:
        raise AppError("优惠适用的套餐代码不存在", "invalid_promo_plan")
    floor = plan.intro_price_cents if plan.intro_price_cents is not None else plan.price_cents
    if cfg.launch_promo_price_cents >= floor:
        raise AppError("上线优惠价必须低于该套餐的首期价格", "invalid_promo_price")


@router.get("/promotion")
def get_promotion(_: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    return _promotion_out(db)


@router.patch("/promotion")
def update_promotion(body: PromotionUpdateIn, ctx: Ctx = Depends(require("plans.manage")),
                     db: Session = Depends(get_db)) -> dict:
    changes = body.model_dump(exclude_unset=True)
    changes = {k: v for k, v in changes.items() if v is not None or k == "launch_at"}
    cfg, diff = site_settings.update(db, changes, ctx.user.id)
    _validate_promotion(db, cfg)
    if diff:
        audit.record(db, ctx.user, "promotion.update", "settings", None, diff, ctx.ip)
    db.commit()
    return _promotion_out(db)


@router.post("/promotion/launch")
def launch_now(ctx: Ctx = Depends(require("plans.manage")), db: Session = Depends(get_db)) -> dict:
    """Mark the official launch as *now*: starts the one-time launch window. Refuses if already launched."""
    cfg = site_settings.load(db)
    state = pricing.promo_state(cfg, utcnow())
    if state.status in ("active", "ended"):
        raise Conflict("已经正式上线，上线优惠只能开始一次。如确需重新安排，请先清除上线时间。", "already_launched")
    _validate_promotion(db, cfg)
    cfg, diff = site_settings.update(db, {"launch_at": utcnow(), "launch_promo_enabled": True}, ctx.user.id)
    audit.record(db, ctx.user, "promotion.launch", "settings", None, diff, ctx.ip)
    db.commit()
    return _promotion_out(db)


# ---------------------------------------------------------------- nodes

@router.get("/nodes")
def nodes(_: Ctx = Depends(require("nodes.view")), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Node).order_by(Node.region, Node.id)).all()
    load = dict(db.execute(select(ServiceAccount.node_id, func.count()).where(
        ServiceAccount.status.in_(("active", "suspended", "provisioning"))).group_by(ServiceAccount.node_id)).all())
    return {"items": [S.node(n, staff=True, uptime=health.uptime(db, n.id), load=int(load.get(n.id, 0))) for n in rows]}


@router.get("/nodes/{node_id}/checks")
def node_checks(node_id: int, _: Ctx = Depends(require("nodes.view")), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(NodeCheck).where(NodeCheck.node_id == node_id).order_by(NodeCheck.id.desc()).limit(100)).all()
    return {"items": [{"id": c.id, "ok": c.ok, "status": c.status, "latency_ms": c.latency_ms, "method": c.method,
                       "error": c.error, "created_at": S.iso(c.created_at)} for c in rows]}


@router.post("/nodes")
def create_node(body: NodeIn, ctx: Ctx = Depends(require("nodes.manage")), db: Session = Depends(get_db)) -> dict:
    n = Node(**body.model_dump(), status="online", simulated_state="online")
    db.add(n)
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("节点代码已存在") from e
    health.check_node(db, n)
    audit.record(db, ctx.user, "node.create", "node", n.id, body.model_dump(), ctx.ip)
    db.commit()
    return {"node": S.node(n, staff=True)}


@router.patch("/nodes/{node_id}")
def update_node(node_id: int, body: NodeUpdateIn, ctx: Ctx = Depends(require("nodes.manage")), db: Session = Depends(get_db)) -> dict:
    n = db.get(Node, node_id)
    if not n:
        raise NotFound("节点不存在")
    changes = {}
    for k, v in body.model_dump(exclude_unset=True).items():
        if getattr(n, k) != v:
            changes[k] = [getattr(n, k), v]
            setattr(n, k, v)
    if changes:
        health.check_node(db, n)  # reflect the change immediately
        audit.record(db, ctx.user, "node.update", "node", n.id, changes, ctx.ip)
    db.commit()
    return {"node": S.node(n, staff=True, uptime=health.uptime(db, n.id))}


@router.post("/nodes/{node_id}/check")
def run_check(node_id: int, _: Ctx = Depends(require("nodes.view")), db: Session = Depends(get_db)) -> dict:
    n = db.get(Node, node_id)
    if not n:
        raise NotFound("节点不存在")
    c = health.check_node(db, n)
    db.commit()
    return {"node": S.node(n, staff=True, uptime=health.uptime(db, n.id)), "check": {"ok": c.ok, "latency_ms": c.latency_ms, "error": c.error}}


# ---------------------------------------------------------------- announcements

def _broadcast(db: Session, a: Announcement) -> int:
    """Notify every customer with a live subscription. Runs once per announcement."""
    if a.notified_at:
        return 0
    users = db.scalars(select(User).join(Subscription, Subscription.user_id == User.id)
                       .where(Subscription.status.in_(("active", "suspended")), User.status == "active").distinct()).all()
    for u in users:
        notify(db, u, f"announcement_{a.level}", a.title, a.body[:500], "/status",
               email=a.level in ("maintenance", "incident"))
    a.notified_at = utcnow()
    return len(users)


@router.get("/announcements")
def announcements(_: Ctx = Depends(require("dashboard.view")), db: Session = Depends(get_db)) -> dict:
    rows = db.scalars(select(Announcement).order_by(Announcement.id.desc()).limit(200)).all()
    return {"items": [{**S.announcement(a), "notified_at": S.iso(a.notified_at)} for a in rows]}


@router.post("/announcements")
def create_announcement(body: AnnouncementIn, ctx: Ctx = Depends(require("announcements.manage")), db: Session = Depends(get_db)) -> dict:
    a = Announcement(title=body.title, body=body.body, level=body.level, is_published=body.is_published,
                     show_on_status_page=body.show_on_status_page, created_by_id=ctx.user.id,
                     starts_at=utcnow() if body.is_published else None)
    db.add(a)
    db.flush()
    sent = _broadcast(db, a) if body.notify_customers and body.is_published else 0
    audit.record(db, ctx.user, "announcement.create", "announcement", a.id, {"title": a.title, "notified": sent}, ctx.ip)
    db.commit()
    return {"announcement": S.announcement(a), "notified": sent}


@router.patch("/announcements/{aid}")
def update_announcement(aid: int, body: AnnouncementUpdateIn, ctx: Ctx = Depends(require("announcements.manage")),
                        db: Session = Depends(get_db)) -> dict:
    a = db.get(Announcement, aid)
    if not a:
        raise NotFound("公告不存在")
    data = body.model_dump(exclude_unset=True, exclude={"resolved", "notify_customers"})
    for k, v in data.items():
        setattr(a, k, v)
    if body.is_published and not a.starts_at:
        a.starts_at = utcnow()
    if body.resolved is True and not a.resolved_at:
        a.resolved_at = utcnow()
    elif body.resolved is False:
        a.resolved_at = None
    sent = _broadcast(db, a) if body.notify_customers and a.is_published else 0
    audit.record(db, ctx.user, "announcement.update", "announcement", a.id,
                 {**{k: str(v) for k, v in data.items()}, "resolved": body.resolved, "notified": sent}, ctx.ip)
    db.commit()
    return {"announcement": S.announcement(a), "notified": sent}
