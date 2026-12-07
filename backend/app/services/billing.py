"""Orders, payments and refunds. All money is integer fen (分); all amounts come from the DB.

Concurrency & idempotency
  * Order creation is serialised per user with a transaction-scoped advisory lock and
    deduplicated by (user_id, idempotency_key) and by "same open order already exists".
  * Payment confirmation locks the order row and is idempotent on (provider, provider_txn_id).
  * Refunds lock the order row; cumulative refunds can never exceed the paid amount
    (also enforced by a CHECK constraint).
"""

from datetime import timedelta

from sqlalchemy import func, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.errors import AppError, Conflict, InvalidTransition, NotFound
from app.models import Order, Payment, Plan, Promotion, Refund, Subscription, User
from app.models.base import utcnow
from app.providers.payments import PaymentEvent, refund_provider_for
from app.services import audit, pricing, site_settings
from app.services import subscriptions as subs
from app.services.notify import notify, notify_staff
from app.services.numbering import fmt_yuan, human_no

ORDER_STATUS_LABELS = {"pending": "待支付", "paid": "已支付", "cancelled": "已取消", "expired": "已过期",
                       "refunded": "已退款", "partially_refunded": "部分退款"}


def plan_snapshot(plan: Plan, q: "pricing.Quote | None" = None) -> dict:
    snap = {"code": plan.code, "name": plan.name, "period_months": plan.period_months,
            "price_cents": plan.price_cents, "currency": plan.currency}
    if q is not None:
        # What was charged and why, plus what renewals will cost -- frozen at order time.
        snap.update(charged_cents=q.amount_cents, price_type=q.price_type,
                    regular_price_cents=q.regular_price_cents, intro_price_cents=q.intro_price_cents)
        if q.promotion_id is not None:
            snap.update(promotion_id=q.promotion_id, promotion_name=q.promotion_name)
    return snap


def create_order(db: Session, user: User, plan_id: int, subscription_id: int | None,
                 idempotency_key: str | None, ip: str | None) -> tuple[Order, bool]:
    """Returns (order, created). Re-submitting returns the existing open order instead of a duplicate."""
    if user.status != "active":
        raise AppError("账号不可用", "account_disabled", 403)
    if not site_settings.load(db).sales_open:
        raise AppError("暂未开放购买，正式开售时间将另行公告", "sales_closed", 403)
    db.execute(text("SELECT pg_advisory_xact_lock(1001, :uid)"), {"uid": user.id})

    if idempotency_key:
        existing = db.scalar(select(Order).where(Order.user_id == user.id, Order.idempotency_key == idempotency_key))
        if existing:
            if existing.plan_id != plan_id or existing.subscription_id != subscription_id:
                raise Conflict("该请求标识已用于其他订单", "idempotency_mismatch")
            return existing, False

    plan = db.get(Plan, plan_id)
    # Drafts are never active (DB constraint); a hidden category takes its products off sale too.
    if not plan or not plan.is_active or plan.is_draft or (plan.category is not None and not plan.category.is_visible):
        raise AppError("所选套餐不存在或已下架", "plan_unavailable")

    cfg = site_settings.load(db)
    now = utcnow()
    if subscription_id is not None:
        sub = subs.get_owned(db, user, subscription_id)
        if sub.status == "cancelled":
            raise InvalidTransition("该订阅已终止，无法续费。请购买新的订阅或联系客服。")
        kind = "renewal"
    else:
        kind = "new"
        held = db.scalar(select(func.count()).select_from(Subscription).where(
            Subscription.user_id == user.id, Subscription.status != "cancelled"))
        if held >= cfg.max_subscriptions_per_user:
            raise AppError(f"每个账号最多持有 {cfg.max_subscriptions_per_user} 个订阅，如需更多请联系客服开通企业方案",
                           "subscription_limit")

    q = pricing.quote(db, user, plan, kind, cfg, now)

    open_order = db.scalar(select(Order).where(
        Order.user_id == user.id, Order.status == "pending", Order.expires_at > now, Order.plan_id == plan_id,
        Order.kind == kind,
        Order.subscription_id.is_(None) if subscription_id is None else Order.subscription_id == subscription_id,
    ).with_for_update())
    if open_order:
        if open_order.amount_cents <= q.amount_cents:
            return open_order, False  # its locked price is still the best available: honour it
        # A cheaper price is available now (e.g. the launch offer just started): replace the stale order.
        open_order.status, open_order.cancelled_at = "cancelled", now
        audit.record(db, user, "order.superseded", "order", open_order.id,
                     {"order_no": open_order.order_no, "old_amount_cents": open_order.amount_cents,
                      "new_amount_cents": q.amount_cents}, ip)

    if q.first_time_only:
        # Only one first-time-discount order may be open at a time, so it can't be taken twice.
        for other in db.scalars(select(Order).where(
                Order.user_id == user.id, Order.status == "pending",
                or_(Order.price_type.in_(("intro", "launch_promo")),
                    Order.promotion_id.in_(select(Promotion.id).where(Promotion.new_customers_only.is_(True)))),
                Order.id != (open_order.id if open_order else -1)).with_for_update()):
            other.status, other.cancelled_at = "cancelled", now
            audit.record(db, user, "order.superseded", "order", other.id, {"order_no": other.order_no}, ip)

    order = Order(
        order_no=human_no("PC", now), user_id=user.id, plan_id=plan.id, subscription_id=subscription_id, kind=kind,
        status="pending", amount_cents=q.amount_cents, price_type=q.price_type, currency=plan.currency,
        period_months=plan.period_months, plan_snapshot=plan_snapshot(plan, q), idempotency_key=idempotency_key,
        expires_at=pricing.payment_deadline(q, cfg, now), is_demo=user.is_demo, promotion_id=q.promotion_id,
    )
    db.add(order)
    db.flush()
    audit.record(db, user, "order.create", "order", order.id, {"order_no": order.order_no, "kind": kind,
                                                                 "amount_cents": order.amount_cents,
                                                                 "price_type": order.price_type}, ip)
    return order, True


def owner_create_order(db: Session, actor: User, customer_id: int, plan_id: int, subscription_id: int | None,
                       amount_cents: int | None, price_reason: str | None, note: str | None,
                       idempotency_key: str | None, ip: str | None) -> Order:
    """An owner opens an order on a customer's behalf. It follows every rule a customer order does
    (sales switch, product availability, subscription limit, pricing) and stays *pending*: it only becomes
    paid through the normal verified-payment path. An optional manual price must be explained."""
    customer = db.get(User, customer_id)
    if not customer or customer.role != "customer":
        raise NotFound("客户不存在")
    if customer.anonymized_at is not None:
        raise AppError("该账号已注销，不能创建订单", "account_anonymized")
    if subscription_id is not None and (s := db.get(Subscription, subscription_id)) is not None and s.user_id != customer.id:
        raise AppError("该订阅不属于此客户", "subscription_mismatch")
    order, created = create_order(db, customer, plan_id, subscription_id, idempotency_key, ip)
    if not created:
        if idempotency_key and order.idempotency_key == idempotency_key:
            return order  # a retried submit of the same form
        raise Conflict(f"该客户已有同一产品的待支付订单 {order.order_no}，请直接处理该订单或先取消它", "open_order_exists",
                       order_id=order.id)
    order.created_by_id = actor.id
    order.expires_at = max(order.expires_at, utcnow() + timedelta(hours=72))  # time for a bank transfer
    detail = {"order_no": order.order_no, "customer_id": customer.id, "quoted_cents": order.amount_cents,
              "price_type": order.price_type, "note": note}
    if amount_cents is not None and amount_cents != order.amount_cents:
        plan = db.get(Plan, plan_id)
        if not price_reason or len(price_reason.strip()) < 2:
            raise AppError("手动调整价格时必须填写原因", "price_reason_required")
        if not (1 <= amount_cents <= plan.price_cents):
            raise AppError(f"手动价格需在 ¥0.01 与常规价 {fmt_yuan(plan.price_cents)} 之间", "invalid_amount")
        order.amount_cents, order.price_type, order.promotion_id = amount_cents, "manual", None
        order.plan_snapshot = {**order.plan_snapshot, "charged_cents": amount_cents, "price_type": "manual",
                               "manual_price_reason": price_reason.strip()[:300]}
        order.plan_snapshot.pop("promotion_id", None)
        order.plan_snapshot.pop("promotion_name", None)
        detail.update(amount_cents=amount_cents, price_reason=price_reason.strip()[:300])
    audit.record(db, actor, "order.create_for_customer", "order", order.id, detail, ip)
    notify(db, customer, "order_created_by_staff", "已为你创建订单",
           f"我们已为你创建订单 {order.order_no}（{order.plan_snapshot['name']}，应付 {fmt_yuan(order.amount_cents)}）。"
           f"请在订单页面查看付款方式；付款确认后服务才会开通。",
           f"/app/orders/{order.id}", email=True)
    return order


def owner_cancel_order(db: Session, actor: User, order_id: int, reason: str, ip: str | None) -> Order:
    """Cancel an unpaid order. Paid orders are never cancelled here: they go through refunds."""
    order = lock_order(db, order_id=order_id)
    if order.status != "pending":
        raise InvalidTransition(f"订单当前为「{ORDER_STATUS_LABELS[order.status]}」，只有待支付订单可以取消；已付款订单请走退款流程")
    if db.scalar(select(func.count()).select_from(Payment).where(Payment.order_id == order.id,
                                                                 Payment.status == "succeeded")):
        raise InvalidTransition("该订单已有成功的付款记录，不能取消")
    order.status, order.cancelled_at, order.cancel_reason = "cancelled", utcnow(), reason.strip()[:300]
    audit.record(db, actor, "order.cancel_by_staff", "order", order.id,
                 {"order_no": order.order_no, "reason": order.cancel_reason, "amount_cents": order.amount_cents}, ip)
    notify(db, db.get(User, order.user_id), "order_cancelled", "订单已取消",
           f"订单 {order.order_no} 已被取消。原因：{order.cancel_reason}。如已付款或有疑问，请通过工单联系我们。",
           f"/app/orders/{order.id}", email=True)
    return order


def get_owned_order(db: Session, user: User, order_id: int) -> Order:
    order = db.get(Order, order_id)
    if not order or order.user_id != user.id:
        raise NotFound("订单不存在")
    return order


def lock_order(db: Session, *, order_id: int | None = None, order_no: str | None = None) -> Order:
    q = select(Order).with_for_update()
    q = q.where(Order.id == order_id) if order_id is not None else q.where(Order.order_no == order_no)
    order = db.scalar(q)
    if not order:
        raise NotFound("订单不存在")
    return order


def cancel_order(db: Session, user: User, order_id: int, ip: str | None) -> Order:
    get_owned_order(db, user, order_id)
    order = lock_order(db, order_id=order_id)
    if order.status != "pending":
        raise InvalidTransition(f"订单当前为「{ORDER_STATUS_LABELS[order.status]}」，无法取消")
    order.status, order.cancelled_at = "cancelled", utcnow()
    audit.record(db, user, "order.cancel", "order", order.id, None, ip)
    return order


def submit_transfer_note(db: Session, user: User, order_id: int, note: str, ip: str | None) -> Order:
    get_owned_order(db, user, order_id)
    order = lock_order(db, order_id=order_id)
    if order.status != "pending":
        raise InvalidTransition("只有待支付订单可以提交付款备注")
    order.customer_note = note.strip()[:300]
    order.payment_method = "manual"
    # Give staff time to reconcile a bank transfer: the order stays open for 72 hours.
    order.expires_at = max(order.expires_at, utcnow() + timedelta(hours=72))
    audit.record(db, user, "order.transfer_note", "order", order.id, {"note": order.customer_note}, ip)
    notify_staff(db, "orders.confirm_payment", "transfer_pending", "有新的转账待确认",
                 f"订单 {order.order_no}（{fmt_yuan(order.amount_cents)}）客户已提交付款备注：{order.customer_note}",
                 f"/admin/orders/{order.id}")
    return order


def expire_stale_orders(db: Session) -> int:
    rows = db.scalars(select(Order).where(Order.status == "pending", Order.expires_at <= utcnow())
                      .with_for_update(skip_locked=True)).all()
    for o in rows:
        o.status = "expired"
    db.commit()
    return len(rows)


def apply_payment_event(db: Session, event: PaymentEvent, actor: User | None = None,
                        note: str | None = None, ip: str | None = None) -> tuple[Order, str]:
    """The single entry point that turns money received into service. Returns (order, outcome)
    where outcome ∈ {"applied", "duplicate", "failed_recorded", "mismatch", "double_paid"}."""
    already = db.scalar(select(Payment).where(Payment.provider == event.provider,
                                              Payment.provider_txn_id == event.provider_txn_id))
    if already:
        return already.order, "duplicate"

    order = lock_order(db, order_no=event.order_no)
    # Re-check after acquiring the lock: a concurrent delivery of the same event may have won.
    already = db.scalar(select(Payment).where(Payment.provider == event.provider,
                                              Payment.provider_txn_id == event.provider_txn_id))
    if already:
        return order, "duplicate"

    payment = Payment(order_id=order.id, provider=event.provider, provider_txn_id=event.provider_txn_id,
                      amount_cents=event.amount_cents, status=event.status, raw=event.raw,
                      confirmed_by_id=actor.id if actor else None, note=note)
    db.add(payment)

    if event.status != "succeeded":
        db.flush()
        audit.record(db, actor, "payment.failed", "order", order.id, {"txn": event.provider_txn_id}, ip)
        return order, "failed_recorded"

    if event.amount_cents != order.amount_cents:
        payment.status = "failed"
        payment.note = f"金额不符：应付 {order.amount_cents}，实付 {event.amount_cents}，需人工核对"
        db.flush()
        audit.record(db, actor, "payment.amount_mismatch", "order", order.id,
                     {"expected": order.amount_cents, "got": event.amount_cents}, ip)
        notify_staff(db, "orders.confirm_payment", "payment_mismatch", "支付金额异常",
                     f"订单 {order.order_no} 收到金额与应付不符，请人工核对。", f"/admin/orders/{order.id}")
        return order, "mismatch"

    if order.status in ("paid", "refunded", "partially_refunded"):
        payment.note = "重复支付：订单已支付，需原路退回此笔款项"
        db.flush()
        audit.record(db, actor, "payment.double_paid", "order", order.id, {"txn": event.provider_txn_id}, ip)
        notify_staff(db, "refunds.manage", "double_paid", "检测到重复支付",
                     f"订单 {order.order_no} 收到重复付款（{event.provider_txn_id}），请办理退款。", f"/admin/orders/{order.id}")
        return order, "double_paid"

    # A late payment (order already expired/cancelled) is still honoured: the customer paid.
    late = order.status in ("expired", "cancelled")
    # A discounted (first-time) order paid after the customer already paid another order: honour the
    # payment, but let staff review it -- it may be a second introductory discount.
    discount_reuse = order.price_type != "regular" and not pricing.is_first_time_customer(db, order.user)
    order.status, order.paid_at = "paid", utcnow()
    order.payment_method = event.provider
    db.flush()
    subs.apply_paid_order(db, order)
    audit.record(db, actor, "payment.confirmed", "order", order.id,
                 {"txn": event.provider_txn_id, "provider": event.provider, "late": late, "note": note}, ip)
    if discount_reuse:
        notify_staff(db, "orders.confirm_payment", "discount_review", "首购优惠订单需要核对",
                     f"订单 {order.order_no} 以首购优惠价支付，但该客户此前已有付款订单，请核对是否需要补差价或退款。",
                     f"/admin/orders/{order.id}")
    return order, "applied"


def manual_confirm(db: Session, order_id: int, actor: User, note: str, ip: str | None) -> tuple[Order, str]:
    order = db.get(Order, order_id)
    if not order:
        raise NotFound("订单不存在")
    if order.status not in ("pending", "expired", "cancelled"):
        raise InvalidTransition(f"订单当前为「{ORDER_STATUS_LABELS[order.status]}」，无需确认收款")
    event = PaymentEvent(provider="manual", provider_txn_id=f"manual-{order.order_no}", order_no=order.order_no,
                         amount_cents=order.amount_cents, status="succeeded", raw={"confirmed_by": actor.email})
    return apply_payment_event(db, event, actor=actor, note=note, ip=ip)


def refund(db: Session, order_id: int, amount_cents: int, reason: str, terminate: bool, actor: User,
           idempotency_key: str | None, ip: str | None) -> Refund:
    order = lock_order(db, order_id=order_id)
    if idempotency_key:
        prior = db.scalar(select(Refund).where(Refund.order_id == order.id, Refund.idempotency_key == idempotency_key))
        if prior:
            return prior
    if order.status not in ("paid", "partially_refunded"):
        raise InvalidTransition(f"订单当前为「{ORDER_STATUS_LABELS[order.status]}」，无法退款")
    refundable = order.amount_cents - order.refunded_cents
    if amount_cents <= 0 or amount_cents > refundable:
        raise AppError(f"退款金额需在 ¥0.01 – {fmt_yuan(refundable)} 之间", "invalid_refund_amount")
    payment = db.scalar(select(Payment).where(Payment.order_id == order.id, Payment.status == "succeeded")
                        .order_by(Payment.id))
    if not payment:
        raise AppError("未找到该订单的成功支付记录", "no_payment")

    result = refund_provider_for(payment.provider).refund(payment.provider_txn_id, amount_cents)
    rf = Refund(refund_no=human_no("RF", utcnow()), order_id=order.id, amount_cents=amount_cents, reason=reason,
                status="completed" if result.ok else "failed", provider_ref=result.provider_ref,
                terminate_subscription=terminate, idempotency_key=idempotency_key, processed_by_id=actor.id)
    db.add(rf)
    if not result.ok:
        db.flush()
        audit.record(db, actor, "refund.failed", "order", order.id, {"error": result.error}, ip)
        return rf

    order.refunded_cents += amount_cents
    order.status = "refunded" if order.refunded_cents == order.amount_cents else "partially_refunded"
    try:
        db.flush()
    except IntegrityError as e:
        raise Conflict("退款请求重复") from e
    audit.record(db, actor, "refund.completed", "order", order.id,
                 {"refund_no": rf.refund_no, "amount_cents": amount_cents, "reason": reason, "terminate": terminate}, ip)
    if terminate and order.subscription_id:
        sub = db.get(Subscription, order.subscription_id)
        if sub and sub.status != "cancelled":
            subs.cancel(db, sub.id, f"退款后终止：{reason}", actor, ip, notify_user=False)
    notify(db, order.user, "refund_completed", "退款已办理",
           f"订单 {order.order_no} 已退款 {fmt_yuan(amount_cents)}。"
           + ("相应订阅已终止。" if terminate and order.subscription_id else "")
           + "款项将按原支付渠道退回；对公转账订单由客服与你确认退款到账方式。",
           f"/app/billing", email=True)
    return rf
