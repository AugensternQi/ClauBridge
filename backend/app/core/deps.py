from dataclasses import dataclass
from datetime import timedelta

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.db import get_db
from app.core.errors import Forbidden, Unauthorized
from app.core.permissions import has_permission
from app.core.security import hash_token
from app.models import User, UserSession
from app.models.base import utcnow


@dataclass
class Ctx:
    user: User
    session: UserSession
    ip: str | None


def client_ip(request: Request) -> str | None:
    # Behind the bundled nginx the real client IP is in X-Real-IP. It is only honoured when the
    # operator declares that a trusted proxy is the sole entry point (PC_TRUST_PROXY_HEADERS=true).
    peer = request.client.host if request.client else None
    settings = get_settings()
    if settings.trust_proxy_headers:
        return request.headers.get(settings.client_ip_header.lower()) or peer
    return peer


def _load_session(request: Request, db: Session) -> tuple[User, UserSession] | None:
    token = request.cookies.get(get_settings().session_cookie_name)
    if not token:
        return None
    sess = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    now = utcnow()
    if not sess or sess.revoked_at or sess.expires_at <= now:
        return None
    user = db.get(User, sess.user_id)
    if not user or user.status != "active":
        return None
    # Touch at most once a minute to avoid a write per request.
    if now - sess.last_seen_at > timedelta(minutes=1):
        sess.last_seen_at = now
        db.commit()
    return user, sess


def current_ctx(request: Request, db: Session = Depends(get_db)) -> Ctx:
    loaded = _load_session(request, db)
    if not loaded:
        raise Unauthorized()
    return Ctx(user=loaded[0], session=loaded[1], ip=client_ip(request))


def optional_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    loaded = _load_session(request, db)
    return loaded[0] if loaded else None


def require(perm: str):
    def dep(ctx: Ctx = Depends(current_ctx)) -> Ctx:
        if not has_permission(ctx.user.role, perm):
            raise Forbidden()
        return ctx

    return dep


def require_staff(ctx: Ctx = Depends(current_ctx)) -> Ctx:
    if not ctx.user.is_staff:
        raise Forbidden()
    return ctx
