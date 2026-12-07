import hmac
import secrets
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, Conflict, Unauthorized
from app.core.security import (
    hash_password, hash_token, new_token, password_needs_rehash, validate_password_strength, verify_password,
)
from app.models import EmailCode, Organization, User, UserSession
from app.models.base import utcnow
from app.services import audit, site_settings
from app.services.notify import EmailUnavailable, mailer, notify

MAX_FAILED = 8
LOCK_MINUTES = 15
CODE_TTL_MINUTES = 10
CODE_MAX_ATTEMPTS = 5
RESEND_SECONDS = 60

_EMAIL_DOWN = "邮件服务暂未开通，暂时无法发送验证码。请稍后再试或联系客服。"


def normalize_email(email: str) -> str:
    return email.strip().lower()


# ---------------------------------------------------------------- email codes

def _code_hash(email: str, purpose: str, code: str) -> str:
    return hash_token(f"{purpose}:{email}:{code}")


def _require_email_service() -> None:
    """Refuse up front (for every address alike) when account emails cannot actually be delivered."""
    s = get_settings()
    if s.env == "production" and not s.email_delivery_ready:
        raise AppError(_EMAIL_DOWN, "email_unavailable", 503)


def _issue_code(db: Session, email: str, purpose: str, ip: str | None, ttl_minutes: int = CODE_TTL_MINUTES) -> str:
    """New 6-digit code for (email, purpose); any earlier unused code stops working."""
    now = utcnow()
    db.execute(update(EmailCode).where(EmailCode.email == email, EmailCode.purpose == purpose,
                                       EmailCode.consumed_at.is_(None)).values(consumed_at=now))
    code = f"{secrets.randbelow(1_000_000):06d}"
    db.add(EmailCode(email=email, purpose=purpose, code_hash=_code_hash(email, purpose, code), ip=ip,
                     expires_at=now + timedelta(minutes=ttl_minutes)))
    return code


def _check_code(db: Session, email: str, purpose: str, code: str) -> EmailCode:
    """Return the live code row if `code` matches; wrong guesses count towards a small limit."""
    row = db.scalar(select(EmailCode).where(EmailCode.email == email, EmailCode.purpose == purpose,
                                            EmailCode.consumed_at.is_(None))
                    .order_by(EmailCode.id.desc()).limit(1).with_for_update())
    invalid = AppError("验证码错误或已过期，请重新获取", "invalid_code")
    if not row or row.expires_at <= utcnow() or row.attempts >= CODE_MAX_ATTEMPTS:
        raise invalid
    if not hmac.compare_digest(row.code_hash, _code_hash(email, purpose, code.strip())):
        row.attempts += 1
        db.commit()
        raise invalid
    return row


def _send_code_email(db: Session, to: str, template_key: str, values: dict, code: str, purpose: str,
                     user_id: int | None) -> None:
    """Render the owner-editable code email (content manager) and send it. The stored copy is redacted."""
    from app.services.content import render_email
    subject, body = render_email(db, template_key, {"minutes": CODE_TTL_MINUTES, "email": to, **values, "code": code})
    try:
        mailer.send(db, to, subject, body, template=f"{purpose}_code", meta={"user_id": user_id},
                    redacted_body=body.replace(code, "******"), required=True)
    except EmailUnavailable as e:
        raise AppError(_EMAIL_DOWN, "email_unavailable", 503) from e


def send_register_code(db: Session, email: str, ip: str | None) -> None:
    """Send a registration code. The answer is the same whether or not the address is registered:
    an existing account gets a notice instead of a code, so this cannot be used to probe accounts."""
    cfg = site_settings.load(db)
    if not cfg.registration_open:
        raise AppError("当前暂停开放注册，请联系客服", "registration_closed", 403)
    _require_email_service()
    email = normalize_email(email)
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        try:
            mailer.send(db, email, f"{cfg.site_name} 注册提醒",
                        f"你好：\n\n有人（可能是你）尝试使用此邮箱注册 {cfg.site_name}，但该邮箱已经注册过账号。\n"
                        f"如果忘记了密码，可以在登录页点击“忘记密码”找回。如果这不是你本人的操作，请忽略此邮件。\n\n—— {cfg.site_name}",
                        template="register_existing", meta={"user_id": existing.id}, required=True)
        except EmailUnavailable as e:
            raise AppError(_EMAIL_DOWN, "email_unavailable", 503) from e
        return
    code = _issue_code(db, email, "register", ip)
    _send_code_email(db, email, "email.code.register", {}, code, "register", None)


def register(db: Session, email: str, password: str, display_name: str, account_type: str,
             company_name: str | None, ip: str | None, email_code: str = "") -> User:
    if not site_settings.load(db).registration_open:
        raise AppError("当前暂停开放注册，请联系客服", "registration_closed", 403)
    validate_password_strength(password)
    email = normalize_email(email)
    code_row = _check_code(db, email, "register", email_code)
    if account_type == "enterprise" and not (company_name or "").strip():
        raise AppError("企业账号请填写公司名称", "company_required")
    user = User(email=email, password_hash=hash_password(password), display_name=display_name.strip(),
                role="customer", status="active", account_type=account_type, email_verified_at=utcnow())
    code_row.consumed_at = utcnow()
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
    """Email a reset code to an active account. Answers identically for unknown addresses (and sends
    nothing), so the endpoint cannot be used to find out who has an account."""
    _require_email_service()
    email = normalize_email(email)
    user = db.scalar(select(User).where(User.email == email))
    if not user or user.status != "active":
        return
    code = _issue_code(db, email, "reset", ip)
    _send_code_email(db, email, "email.code.reset", {"name": user.display_name}, code, "reset", user.id)
    audit.record(db, user, "auth.reset_requested", "user", user.id, None, ip)


SETUP_CODE_TTL_HOURS = 24


def send_password_setup(db: Session, user: User, actor: User, ip: str | None, new_account: bool) -> None:
    """Owner-triggered: email the customer a code to set (or reset) their own password. Staff never see or
    choose the password; the code is single-use, limited to 5 attempts, and any earlier code stops working."""
    _require_email_service()
    if user.status != "active" or user.anonymized_at is not None:
        raise AppError("只有启用中的账号可以设置密码", "account_disabled")
    code = _issue_code(db, user.email, "reset", ip, ttl_minutes=SETUP_CODE_TTL_HOURS * 60)
    url = get_settings().public_base_url.rstrip("/") + "/forgot-password"
    from app.services.content import render_email
    subject, body = render_email(db, "email.code.setup", {"code": code, "minutes": SETUP_CODE_TTL_HOURS, "name": user.display_name,
                                                          "email": user.email, "url": url})
    try:
        mailer.send(db, user.email, subject, body, template="password_setup_code", meta={"user_id": user.id},
                    redacted_body=body.replace(code, "******"), required=True)
    except EmailUnavailable as e:
        raise AppError(_EMAIL_DOWN, "email_unavailable", 503) from e
    audit.record(db, actor, "customer.password_setup_sent", "user", user.id, {"new_account": new_account}, ip)


def reset_password(db: Session, email: str, code: str, new_password: str, ip: str | None) -> User:
    validate_password_strength(new_password)
    email = normalize_email(email)
    row = _check_code(db, email, "reset", code)
    user = db.scalar(select(User).where(User.email == email))
    if not user or user.status != "active":
        raise AppError("验证码错误或已过期，请重新获取", "invalid_code")
    now = utcnow()
    row.consumed_at = now
    user.password_hash = hash_password(new_password)
    user.failed_login_count, user.locked_until = 0, None
    user.email_verified_at = user.email_verified_at or now  # they just proved they own the inbox
    revoke_all(db, user.id)
    audit.record(db, user, "auth.password_reset", "user", user.id, None, ip)
    notify(db, user, "security", "密码已重置", "你的登录密码已通过邮箱验证码重置，所有设备上的登录均已退出。如非本人操作，请立即联系客服。",
           "/app/settings", email=True)
    return user
