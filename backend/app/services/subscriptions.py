"""Subscription lifecycle — the single place where subscription state changes.

State machine
    active    → suspended (staff) | expired (sweep) | cancelled (staff)
    suspended → active (staff restore; becomes expired if already past end) | cancelled (staff)
    expired   → active (paid renewal) | cancelled (staff)
    cancelled → terminal

Service account (the provisioned resource) follows the subscription:
    active ⇄ suspended (expiry / staff), → terminated after the retention window,
    re-provisioned on renewal if terminated.
"""

from calendar import monthrange
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session, object_session

from app.core.errors import AppError, InvalidTransition, NotFound
from app.core.security import decrypt_field, encrypt_field
from app.models import Node, Order, Plan, ReminderLog, ServiceAccount, Subscription, SubscriptionEvent, User
from app.models.base import utcnow
from app.providers.provisioning import ProvisionError, provisioner
from app.services import audit
from app.services.notify import notify
from app.services.numbering import fmt_date, human_no

STATUS_LABELS = {"active": "生效中", "suspended": "已暂停", "expired": "已到期", "cancelled": "已终止"}


def add_months(dt: datetime, n: int) -> datetime:
    m = dt.month - 1 + n
    y, m = dt.year + m // 12, m % 12 + 1
    return dt.replace(year=y, month=m, day=min(dt.day, monthrange(y, m)[1]))


def log_event(db: Session, sub: Subscription, event: str, detail: dict | None = None, actor: User | None = None) -> None:
    db.add(SubscriptionEvent(subscription_id=sub.id, event=event, detail=detail, actor_id=actor.id if actor else None))


def lock(db: Session, sub_id: int) -> Subscription:
    sub = db.scalar(select(Subscription).where(Subscription.id == sub_id).with_for_update())
    if not sub:
        raise NotFound("订阅不存在")
    return sub


# ---------------------------------------------------------------- provisioning

def choose_node(db: Session) -> Node | None:
    load = (select(ServiceAccount.node_id, func.count().label("n"))
            .where(ServiceAccount.status.in_(("active", "suspended", "provisioning")))
            .group_by(ServiceAccount.node_id).subquery())
    rows = db.execute(
        select(Node, func.coalesce(load.c.n, 0))
        .outerjoin(load, load.c.node_id == Node.id)
        .where(Node.accepting_new.is_(True), Node.maintenance.is_(False), Node.retired_at.is_(None), Node.status.in_(("online", "degraded")))
        .order_by((Node.status == "degraded").asc(), func.coalesce(load.c.n, 0) * 1.0 / Node.capacity, Node.id)
    ).all()
    for node, n in rows:
        if n < node.capacity:
            return node
    return None


def provision(db: Session, sub: Subscription, actor: User | None = None) -> ServiceAccount:
    """Create (or re-create after termination) the service. Failures are recorded, not raised,
    so a confirmed payment is never rolled back because infrastructure hiccupped."""
    svc = sub.service or db.scalar(select(ServiceAccount).where(ServiceAccount.subscription_id == sub.id))
    if svc is None:
        svc = ServiceAccount(subscription_id=sub.id, provider=provisioner.name, status="provisioning")
        db.add(svc)
        db.flush()
    elif svc.status in ("active", "suspended"):
        return svc
    if provisioner.name == "manual" or (sub.plan is not None and sub.plan.fulfillment == "manual"):
        # Globally manual, or a product that is always staff-delivered (e.g. a dedicated device).
        return _await_manual_setup(db, sub, svc, actor)
    node = choose_node(db)
    if node is None:
        svc.status, svc.last_error = "failed", "暂无可分配的节点"
        log_event(db, sub, "provision_failed", {"error": svc.last_error}, actor)
        _notify_staff_provision_failure(db, sub, svc.last_error)
        return svc
    try:
        res = provisioner.provision(sub.sub_no, node.code)
    except ProvisionError as e:
        svc.status, svc.last_error, svc.node_id = "failed", str(e)[:300], node.id
        log_event(db, sub, "provision_failed", {"error": svc.last_error}, actor)
        _notify_staff_provision_failure(db, sub, svc.last_error)
        return svc
    svc.node_id, svc.external_ref, svc.status = node.id, res.external_ref, "active"
    svc.credential_encrypted, svc.credential_rotated_at = encrypt_field(res.credential), utcnow()
    svc.last_error, svc.terminated_at, svc.provider = None, None, provisioner.name
    log_event(db, sub, "provisioned", {"node": node.code}, actor)
    return svc


def _await_manual_setup(db: Session, sub: Subscription, svc: ServiceAccount, actor: User | None) -> ServiceAccount:
    """Manual mode: the service waits for staff to set it up and enter the access details."""
    node = choose_node(db)
    if node is not None:
        svc.node_id = node.id
    svc.status, svc.provider, svc.last_error, svc.terminated_at = "provisioning", "manual", None, None
    svc.external_ref = svc.external_ref or f"manual-{sub.sub_no.lower()}"
    log_event(db, sub, "awaiting_setup", None, actor)
    _staff_task(db, sub, "service_pending", "新订阅待开通",
                f"订阅 {sub.sub_no} 已付款，请为客户开通服务，并在订阅详情中录入接入信息。")
    return svc


def _staff_task(db: Session, sub: Subscription, kind: str, title: str, body: str) -> None:
    from app.services.notify import notify_staff

    notify_staff(db, "subscriptions.manage", kind, title, body, f"/admin/subscriptions/{sub.id}")


def _manual_action(svc: ServiceAccount, title: str, action: str) -> None:
    """Manual mode: changes to the real service are carried out by staff, so tell them."""
    if svc.provider != "manual":
        return
    db = object_session(svc)
    sub = db.get(Subscription, svc.subscription_id) if db else None
    if sub is not None:
        _staff_task(db, sub, "service_action", title, f"订阅 {sub.sub_no}：{action}")


def _notify_staff_provision_failure(db: Session, sub: Subscription, error: str) -> None:
    from app.services.notify import notify_staff

    notify_staff(db, "subscriptions.manage", "service_failed", "服务开通失败，需要处理",
                 f"订阅 {sub.sub_no} 开通失败：{error}", f"/admin/subscriptions/{sub.id}")


def _svc_suspend(svc: ServiceAccount | None) -> None:
    if svc and svc.status == "active":
        if svc.provider != "manual":
            provisioner.suspend(svc.external_ref or "")
        svc.status = "suspended"
        _manual_action(svc, "需要暂停服务", "订阅已到期或被暂停，请停用该客户的接入。")


def _svc_resume_or_provision(db: Session, sub: Subscription, actor: User | None) -> None:
    svc = sub.service
    if svc and svc.status == "suspended":
        if svc.provider != "manual":
            provisioner.resume(svc.external_ref or "")
        svc.status = "active"
        _manual_action(svc, "需要恢复服务", "订阅已恢复，请重新启用该客户的接入。")
    elif svc is None or svc.status in ("terminated", "failed", "provisioning"):
        provision(db, sub, actor)


def _svc_terminate(svc: ServiceAccount | None) -> None:
    if svc and svc.status in ("active", "suspended", "failed", "provisioning"):
        if svc.external_ref and svc.provider != "manual":
            provisioner.terminate(svc.external_ref)
        if svc.status != "provisioning":
            _manual_action(svc, "需要回收服务", "订阅已终止，请回收该客户的接入资源。")
        svc.status, svc.credential_encrypted, svc.terminated_at = "terminated", None, utcnow()


# ---------------------------------------------------------------- payment-driven

def apply_paid_order(db: Session, order: Order) -> Subscription:
    """Called inside the payment transaction with `order` row-locked."""
    now = utcnow()
    user = db.get(User, order.user_id)
    if order.kind == "new":
        sub = Subscription(
            sub_no=human_no("S", now), user_id=order.user_id, plan_id=order.plan_id, status="active",
            started_at=now, current_period_end=add_months(now, order.period_months), is_demo=order.is_demo,
        )
        db.add(sub)
        db.flush()
        order.subscription_id = sub.id
        log_event(db, sub, "activated", {"order_no": order.order_no, "until": sub.current_period_end.isoformat()})
        provision(db, sub)
        notify(db, user, "subscription_activated", "订阅已开通",
               f"你的订阅 {sub.sub_no}（{order.plan_snapshot['name']}）已开通，有效期至 {fmt_date(sub.current_period_end)}。",
               f"/app/subscriptions/{sub.id}", email=True)
        return sub

    sub = lock(db, order.subscription_id)
    prev_status, prev_end = sub.status, sub.current_period_end
    base = max(now, sub.current_period_end)
    sub.current_period_end = add_months(base, order.period_months)
    sub.plan_id = order.plan_id
    sub.renewal_reminders = True
    if sub.status in ("expired", "cancelled"):
        sub.status, sub.expired_at, sub.cancelled_at = "active", None, None
        _svc_resume_or_provision(db, sub, None)
    # A staff suspension is a separate concern: renewal extends time but does not lift it.
    log_event(db, sub, "renewed", {"order_no": order.order_no, "from_status": prev_status,
                                   "from": prev_end.isoformat(), "until": sub.current_period_end.isoformat()})
    notify(db, user, "subscription_renewed", "续费成功",
           f"订阅 {sub.sub_no} 已续费，有效期延长至 {fmt_date(sub.current_period_end)}。",
           f"/app/subscriptions/{sub.id}", email=True)
    return sub


# ---------------------------------------------------------------- staff actions

def suspend(db: Session, sub_id: int, reason: str, actor: User, ip: str | None) -> Subscription:
    sub = lock(db, sub_id)
    if sub.status != "active":
        raise InvalidTransition(f"当前状态为「{STATUS_LABELS[sub.status]}」，无法暂停")
    sub.status, sub.suspended_reason = "suspended", reason
    _svc_suspend(sub.service)
    log_event(db, sub, "suspended", {"reason": reason}, actor)
    audit.record(db, actor, "subscription.suspend", "subscription", sub.id, {"reason": reason}, ip)
    notify(db, sub.user, "subscription_suspended", "订阅已被暂停",
           f"订阅 {sub.sub_no} 已暂停。原因：{reason}。如有疑问请提交工单或联系客服。",
           f"/app/subscriptions/{sub.id}", email=True)
    return sub


def restore(db: Session, sub_id: int, actor: User, ip: str | None, compensate_days: int = 0) -> Subscription:
    sub = lock(db, sub_id)
    if sub.status != "suspended":
        raise InvalidTransition("只有已暂停的订阅可以恢复")
    if compensate_days:
        sub.current_period_end += timedelta(days=compensate_days)
    sub.suspended_reason = None
    if sub.current_period_end <= utcnow():
        sub.status, sub.expired_at = "expired", utcnow()
    else:
        sub.status = "active"
        _svc_resume_or_provision(db, sub, actor)
    log_event(db, sub, "restored", {"compensate_days": compensate_days, "status": sub.status}, actor)
    audit.record(db, actor, "subscription.restore", "subscription", sub.id, {"compensate_days": compensate_days}, ip)
    notify(db, sub.user, "subscription_restored", "订阅已恢复",
           f"订阅 {sub.sub_no} 已恢复为「{STATUS_LABELS[sub.status]}」。", f"/app/subscriptions/{sub.id}")
    return sub


GRANT_TYPES = {"complimentary": "赠送", "offline_purchase": "线下已付款", "compensation": "补偿"}


def grant(db: Session, actor: User, customer_id: int, plan_id: int, months: int, days: int,
          starts_at: datetime | None, grant_type: str, reason: str, ip: str | None) -> Subscription:
    """Owner-granted access. Creates a subscription with NO order and NO payment, so it never counts
    as revenue; the grant type, reason and actor are kept on the subscription's event log and in audit."""
    if grant_type not in GRANT_TYPES:
        raise AppError("不支持的发放类型", "invalid_grant_type")
    if months < 0 or days < 0 or months + days == 0 or months > 36 or days > 366:
        raise AppError("请设置有效的时长（1–36 个月和 / 或 1–366 天）", "invalid_duration")
    user = db.get(User, customer_id)
    if not user or user.role != "customer":
        raise NotFound("客户不存在")
    if user.status != "active" or user.anonymized_at is not None:
        raise AppError("该账号已停用或注销，不能发放订阅", "account_disabled")
    plan = db.get(Plan, plan_id)
    if not plan or plan.is_draft or plan.archived_at is not None:
        raise AppError("只能发放已上架或已下架的产品；草稿与已归档产品不能发放", "plan_unavailable")
    now = utcnow()
    start = starts_at or now
    if start > now + timedelta(minutes=5):
        raise AppError("开始时间不能晚于现在；如需将来生效，请到时再发放", "invalid_start")
    if start < now - timedelta(days=366):
        raise AppError("开始时间最早只能追溯一年", "invalid_start")
    end = add_months(start, months) + timedelta(days=days)
    if end <= now:
        raise AppError("按此开始时间与时长计算，订阅已经到期，请调整", "already_expired")
    sub = Subscription(sub_no=human_no("S", now), user_id=user.id, plan_id=plan.id, status="active", started_at=start,
                       current_period_end=end, is_demo=user.is_demo, grant_type=grant_type)
    db.add(sub)
    db.flush()
    detail = {"grant_type": grant_type, "reason": reason, "months": months, "days": days,
              "starts_at": start.isoformat(), "until": end.isoformat(), "plan": plan.code}
    log_event(db, sub, "granted", detail, actor)
    provision(db, sub, actor)
    audit.record(db, actor, "subscription.grant", "subscription", sub.id, {**detail, "customer_id": user.id}, ip)
    notify(db, user, "subscription_activated", "订阅已开通",
           f"我们已为你开通订阅 {sub.sub_no}（{plan.name}，{GRANT_TYPES[grant_type]}），有效期至 {fmt_date(end)}。",
           f"/app/subscriptions/{sub.id}", email=True)
    return sub


def extend(db: Session, sub_id: int, days: int, reason: str, actor: User, ip: str | None) -> Subscription:
    if not (1 <= days <= 366):
        raise AppError("补偿天数需在 1–366 之间")
    sub = lock(db, sub_id)
    if sub.status == "cancelled":
        raise InvalidTransition("已终止的订阅无法补偿时长")
    old = sub.current_period_end
    sub.current_period_end = max(old, utcnow()) + timedelta(days=days) if sub.status == "expired" else old + timedelta(days=days)
    if sub.status == "expired":
        sub.status, sub.expired_at = "active", None
        _svc_resume_or_provision(db, sub, actor)
    log_event(db, sub, "extended", {"days": days, "reason": reason, "from": old.isoformat()}, actor)
    audit.record(db, actor, "subscription.extend", "subscription", sub.id, {"days": days, "reason": reason}, ip)
    notify(db, sub.user, "subscription_extended", "订阅时长已补偿",
           f"订阅 {sub.sub_no} 获得 {days} 天补偿时长，新的到期时间为 {fmt_date(sub.current_period_end)}。",
           f"/app/subscriptions/{sub.id}")
    return sub


def cancel(db: Session, sub_id: int, reason: str, actor: User | None, ip: str | None, notify_user: bool = True) -> Subscription:
    sub = lock(db, sub_id)
    if sub.status == "cancelled":
        raise InvalidTransition("订阅已经终止")
    sub.status, sub.cancelled_at = "cancelled", utcnow()
    _svc_terminate(sub.service)
    log_event(db, sub, "cancelled", {"reason": reason}, actor)
    audit.record(db, actor, "subscription.cancel", "subscription", sub.id, {"reason": reason}, ip)
    if notify_user:
        notify(db, sub.user, "subscription_cancelled", "订阅已终止",
               f"订阅 {sub.sub_no} 已终止，服务已停止。原因：{reason}", f"/app/subscriptions/{sub.id}", email=True)
    return sub


def retry_provision(db: Session, sub_id: int, actor: User, ip: str | None) -> Subscription:
    sub = lock(db, sub_id)
    if sub.status != "active":
        raise InvalidTransition("只有生效中的订阅可以重新开通")
    svc = sub.service
    if svc and svc.status == "active":
        raise InvalidTransition("服务已经正常运行")
    provision(db, sub, actor)
    audit.record(db, actor, "subscription.retry_provision", "subscription", sub.id,
                 {"result": sub.service.status if sub.service else None}, ip)
    return sub


def set_credential(db: Session, sub_id: int, value: str, actor: User, ip: str | None) -> Subscription:
    """Staff enter the access details for a manually set-up service (stored encrypted, never logged)."""
    sub = lock(db, sub_id)
    svc = sub.service
    if sub.status != "active" or not svc or svc.status not in ("provisioning", "active", "failed"):
        raise InvalidTransition("只有生效中、已分配服务的订阅可以录入接入信息")
    first = svc.status != "active"
    svc.credential_encrypted, svc.credential_rotated_at = encrypt_field(value), utcnow()
    svc.status, svc.last_error = "active", None
    log_event(db, sub, "provisioned" if first else "credential_rotated", None, actor)
    audit.record(db, actor, "service.set_credential", "subscription", sub.id, {"first_delivery": first}, ip)
    user = db.get(User, sub.user_id)
    if first:
        notify(db, user, "service_ready", "服务已开通",
               f"订阅 {sub.sub_no} 已开通，可在客户中心查看接入信息。", f"/app/subscriptions/{sub.id}", email=True)
    else:
        notify(db, user, "credential_rotated", "接入信息已更新",
               f"订阅 {sub.sub_no} 的接入信息已更新，旧信息即将失效。如非本人申请，请立即联系客服。",
               f"/app/subscriptions/{sub.id}", email=True)
    return sub


# ---------------------------------------------------------------- customer actions

def get_owned(db: Session, user: User, sub_id: int) -> Subscription:
    sub = db.get(Subscription, sub_id)
    if not sub or sub.user_id != user.id:
        raise NotFound("订阅不存在")
    return sub


def set_reminders(db: Session, user: User, sub_id: int, enabled: bool) -> Subscription:
    sub = get_owned(db, user, sub_id)
    sub = lock(db, sub.id)
    sub.renewal_reminders = enabled
    log_event(db, sub, "reminders_on" if enabled else "reminders_off", None, user)
    return sub


def set_label(db: Session, user: User, sub_id: int, label: str | None) -> Subscription:
    sub = get_owned(db, user, sub_id)
    sub.label = (label or "").strip() or None
    return sub


def reveal_credential(db: Session, user: User, sub_id: int, ip: str | None) -> str:
    sub = get_owned(db, user, sub_id)
    svc = sub.service
    if sub.status != "active" or not svc or svc.status != "active" or not svc.credential_encrypted:
        raise InvalidTransition("服务当前不可用，无法查看接入凭据")
    value = decrypt_field(svc.credential_encrypted)
    if value is None:
        raise AppError("凭据解密失败，请联系客服", "credential_error", 500)
    audit.record(db, user, "service.reveal_credential", "subscription", sub.id, None, ip)
    return value


def rotate_credential(db: Session, user: User, sub_id: int, ip: str | None) -> None:
    sub = get_owned(db, user, sub_id)
    sub = lock(db, sub.id)
    svc = sub.service
    if sub.status != "active" or not svc or svc.status != "active":
        raise InvalidTransition("服务当前不可用，无法重置凭据")
    if svc.provider == "manual":
        # Staff issue the new access details; the current ones keep working until then.
        log_event(db, sub, "credential_reset_requested", None, user)
        audit.record(db, user, "service.request_credential_reset", "subscription", sub.id, None, ip)
        _staff_task(db, sub, "service_action", "客户申请重置接入信息",
                    f"订阅 {sub.sub_no} 的客户申请重置接入信息，请重新签发并在订阅详情中录入。")
        notify(db, user, "credential_reset_requested", "已收到重置申请",
               f"订阅 {sub.sub_no} 的接入信息重置申请已提交，新的接入信息录入后会通知你，在此之前原凭据仍可使用。",
               f"/app/subscriptions/{sub.id}")
        return
    svc.credential_encrypted = encrypt_field(provisioner.rotate_credential(svc.external_ref or ""))
    svc.credential_rotated_at = utcnow()
    log_event(db, sub, "credential_rotated", None, user)
    audit.record(db, user, "service.rotate_credential", "subscription", sub.id, None, ip)
    notify(db, user, "credential_rotated", "接入凭据已重置",
           f"订阅 {sub.sub_no} 的接入凭据已重置，旧凭据立即失效。如非本人操作，请立即修改密码并联系客服。",
           f"/app/subscriptions/{sub.id}", email=True)


# ---------------------------------------------------------------- scheduled sweeps

def expire_due(db: Session, now: datetime) -> int:
    ids = db.scalars(select(Subscription.id).where(Subscription.status == "active",
                                                   Subscription.current_period_end <= now)).all()
    for sid in ids:
        sub = lock(db, sid)
        if sub.status != "active" or sub.current_period_end > now:
            continue  # changed concurrently (e.g. just renewed)
        sub.status, sub.expired_at = "expired", now
        _svc_suspend(sub.service)
        log_event(db, sub, "expired")
        notify(db, sub.user, "subscription_expired", "订阅已到期",
               f"订阅 {sub.sub_no} 已于 {fmt_date(sub.current_period_end)} 到期，服务已暂停。续费后立即恢复。",
               f"/app/subscriptions/{sub.id}", email=True)
        db.commit()
    return len(ids)


def terminate_after_retention(db: Session, now: datetime, retention_days: int) -> int:
    cutoff = now - timedelta(days=retention_days)
    rows = db.scalars(
        select(Subscription.id).join(ServiceAccount, ServiceAccount.subscription_id == Subscription.id)
        .where(Subscription.status == "expired", Subscription.current_period_end <= cutoff,
               ServiceAccount.status.in_(("suspended", "active", "failed")))
    ).all()
    for sid in rows:
        sub = lock(db, sid)
        if sub.status != "expired":
            continue
        _svc_terminate(sub.service)
        log_event(db, sub, "service_terminated", {"retention_days": retention_days})
        db.commit()
    return len(rows)


def send_reminders(db: Session, now: datetime, days_list: list[int]) -> int:
    sent = 0
    for days in sorted(days_list):
        horizon = now + timedelta(days=days)
        subs = db.scalars(select(Subscription).where(
            Subscription.status == "active", Subscription.renewal_reminders.is_(True),
            Subscription.current_period_end > now, Subscription.current_period_end <= horizon,
        )).all()
        for sub in subs:
            # Only the tightest applicable window fires: a sub 2 days out gets "d3", not d7 as well.
            kind = f"d{days}"
            exists = db.scalar(select(func.count()).select_from(ReminderLog).where(
                ReminderLog.subscription_id == sub.id, ReminderLog.period_end == sub.current_period_end,
                ReminderLog.kind.in_([f"d{d}" for d in days_list if d <= days])))
            if exists:
                continue
            db.add(ReminderLog(subscription_id=sub.id, period_end=sub.current_period_end, kind=kind))
            left = max(1, int((sub.current_period_end - now).total_seconds() // 86400) or 1)
            notify(db, sub.user, "renewal_reminder", f"订阅将在 {left} 天内到期",
                   f"订阅 {sub.sub_no} 将于 {fmt_date(sub.current_period_end)} 到期。为避免服务中断，请及时续费。",
                   f"/app/subscriptions/{sub.id}", email=True)
            sent += 1
        db.commit()
    return sent
