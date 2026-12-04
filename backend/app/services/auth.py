from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, Conflict, Unauthorized
from app.core.security import (
    hash_password, hash_token, new_token, password_needs_rehash, validate_password_strength, verify_password,
)
from app.models import Organization, PasswordResetToken, User, UserSession
from app.models.base import utcnow
from app.services import audit, site_settings
from app.services.notify import mailer, notify

MAX_FAILED = 8
LOCK_MINUTES = 15


def normalize_email(email: str) -> str:
    return email.strip().lower()


def register(db: Session, email: str, password: str, display_name: str, account_type: str,
             company_name: str | None, ip: str | None) -> User:
    if not site_settings.load(db).registration_open:
        raise AppError("当前暂停开放注册，请联系客服", "registration_closed", 403)
    validate_password_strength(password)
    email = normalize_email(email)
    if account_type == "enterprise" and not (company_name or "").strip():
        raise AppError("企业账号请填写公司名称", "company_required")
    user = User(email=email, password_hash=hash_password(password), display_name=display_name.strip(),
                role="customer", status="active", account_type=account_type)
    db.add(user)
    try:
        db.flush()
    except IntegrityError as e:
        db.rollback()
        raise Conflict("该邮箱已注册，请直接登录或找回密码", "email_taken") from e
    if account_type == "enterprise":
        org = Organization(name=company_name.strip(), owner_id=user.id, billing_email=email)
        db.add(org)
        db.flush()
        user.organization_id = org.id
    audit.record(db, user, "auth.register", "user", user.id, {"account_type": account_type}, ip)
    notify(db, user, "welcome", f"欢迎加入 {site_settings.load(db).site_name}",
           "账号已创建。完成三步引导即可开通服务：完善资料 → 选择套餐 → 完成支付。", "/app", email=True)
    return user


def authenticate(db: Session, email: str, password: str, ip: str | None) -> User:
    email = normalize_email(email)
    user = db.scalar(select(User).where(User.email == email))
    now = utcnow()
    if user and user.locked_until and user.locked_until > now:
        mins = int((user.locked_until - now).total_seconds() // 60) + 1
        raise AppError(f"登录失败次数过多，账号已临时锁定，请 {mins} 分钟后再试或找回密码", "account_locked", 423)
    ok = verify_password(password, user.password_hash if user else None)
    if not user or not ok:
        if user:
            user.failed_login_count += 1
            if user.failed_login_count >= MAX_FAILED:
                user.locked_until = now + timedelta(minutes=LOCK_MINUTES)
                user.failed_login_count = 0
                audit.record(db, user, "auth.locked", "user", user.id, None, ip)
            db.commit()
        raise Unauthorized("邮箱或密码不正确", "invalid_credentials")
    if user.status != "active":
        raise AppError("该账号已被停用，如有疑问请联系客服", "account_disabled", 403)
    user.failed_login_count, user.locked_until, user.last_login_at = 0, None, now
    if password_needs_rehash(user.password_hash):
        user.password_hash = hash_password(password)
    return user


def create_session(db: Session, user: User, ip: str | None, user_agent: str | None) -> str:
    token = new_token()
    db.add(UserSession(user_id=user.id, token_hash=hash_token(token), ip=ip, user_agent=(user_agent or "")[:300],
                       expires_at=utcnow() + timedelta(hours=get_settings().session_ttl_hours)))
    audit.record(db, user, "auth.login", "user", user.id, None, ip)
    return token


def revoke_session(db: Session, sess: UserSession) -> None:
    sess.revoked_at = utcnow()


def revoke_all(db: Session, user_id: int, except_session_id: int | None = None) -> int:
    q = update(UserSession).where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
    if except_session_id:
        q = q.where(UserSession.id != except_session_id)
    return db.execute(q.values(revoked_at=utcnow())).rowcount


def change_password(db: Session, user: User, current: str, new: str, keep_session_id: int, ip: str | None) -> None:
    if not verify_password(current, user.password_hash):
        raise AppError("当前密码不正确", "invalid_current_password")
    if current == new:
        raise AppError("新密码不能与当前密码相同")
    validate_password_strength(new)
    user.password_hash = hash_password(new)
    revoke_all(db, user.id, except_session_id=keep_session_id)
    audit.record(db, user, "auth.password_changed", "user", user.id, None, ip)
    notify(db, user, "security", "密码已修改", "你的登录密码刚刚被修改，其他设备上的登录已全部退出。如非本人操作，请立即找回密码并联系客服。",
           "/app/settings", email=True)


def request_password_reset(db: Session, email: str, ip: str | None) -> None:
    """Always succeeds silently so the endpoint cannot be used to enumerate accounts."""
    user = db.scalar(select(User).where(User.email == normalize_email(email)))
    if not user or user.status != "active":
        return
    token = new_token()
    db.add(PasswordResetToken(user_id=user.id, token_hash=hash_token(token), expires_at=utcnow() + timedelta(minutes=30)))
    link = f"{get_settings().public_base_url}/reset-password?token={token}"
    mailer.send(db, user.email, "重置你的登录密码",
                f"{user.display_name}，你好：\n\n我们收到了重置密码的请求。请在 30 分钟内打开下面的链接设置新密码：\n{link}\n\n"
                "如果这不是你本人的操作，请忽略此邮件，你的密码不会改变。", template="password_reset",
                meta={"user_id": user.id, "reset_link": link})
    audit.record(db, user, "auth.reset_requested", "user", user.id, None, ip)


def reset_password(db: Session, token: str, new_password: str, ip: str | None) -> User:
    row = db.scalar(select(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(token)).with_for_update())
    if not row or row.used_at or row.expires_at <= utcnow():
        raise AppError("重置链接无效或已过期，请重新申请", "invalid_reset_token")
    validate_password_strength(new_password)
    user = db.get(User, row.user_id)
    user.password_hash = hash_password(new_password)
    user.failed_login_count, user.locked_until = 0, None
    row.used_at = utcnow()
    revoke_all(db, user.id)
    audit.record(db, user, "auth.password_reset", "user", user.id, None, ip)
    notify(db, user, "security", "密码已重置", "你的登录密码已通过邮件链接重置，所有设备上的登录均已退出。", "/app/settings")
    return user
