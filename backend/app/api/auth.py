from fastapi import APIRouter, Depends, Request, Response
from sqlalchemy.orm import Session

from app.api import serializers as S
from app.core.config import get_settings
from app.core.db import get_db
from app.core.deps import Ctx, client_ip, current_ctx, optional_user
from app.core.ratelimit import limiter
from app.models import User
from app.schemas.inputs import ForgotIn, LoginIn, RegisterIn, ResetIn, SendCodeIn
from app.services import auth

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(s.session_cookie_name, token, max_age=s.session_ttl_hours * 3600, httponly=True,
                        secure=s.cookie_secure, samesite="lax", path="/")


def _code_limits(kind: str, ip: str | None, email: str) -> None:
    limiter.hit(f"{kind}:ip:{ip}", 10, 3600)
    limiter.hit(f"{kind}:email:{email.lower()}", 1, auth.RESEND_SECONDS)
    limiter.hit(f"{kind}:email-hour:{email.lower()}", 5, 3600)


_CODE_SENT = {"ok": True, "resend_after": auth.RESEND_SECONDS, "expires_in": auth.CODE_TTL_MINUTES * 60}


@router.post("/register/send-code")
def register_send_code(body: SendCodeIn, request: Request, db: Session = Depends(get_db)) -> dict:
    ip = client_ip(request)
    _code_limits("regcode", ip, body.email)
    auth.send_register_code(db, body.email, ip)
    db.commit()
    return _CODE_SENT


@router.post("/register")
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    ip = client_ip(request)
    limiter.hit(f"register:{ip}", 20, 3600)
    user = auth.register(db, body.email, body.password, body.display_name, body.account_type, body.company_name, ip,
                         body.email_code)
    token = auth.create_session(db, user, ip, request.headers.get("user-agent"))
    db.commit()
    _set_cookie(response, token)
    return {"user": S.user_self(user)}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)) -> dict:
    ip = client_ip(request)
    limiter.hit(f"login:ip:{ip}", 20, 300)
    limiter.hit(f"login:email:{body.email.lower()}", 10, 300)
    user = auth.authenticate(db, body.email, body.password, ip)
    token = auth.create_session(db, user, ip, request.headers.get("user-agent"))
    db.commit()
    _set_cookie(response, token)
    return {"user": S.user_self(user)}


@router.post("/logout")
def logout(response: Response, ctx: Ctx = Depends(current_ctx), db: Session = Depends(get_db)) -> dict:
    sess = db.merge(ctx.session)
    auth.revoke_session(db, sess)
    db.commit()
    response.delete_cookie(get_settings().session_cookie_name, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User | None = Depends(optional_user)) -> dict:
    return {"user": S.user_self(user) if user else None}


@router.post("/forgot-password")
def forgot(body: ForgotIn, request: Request, db: Session = Depends(get_db)) -> dict:
    ip = client_ip(request)
    _code_limits("forgot", ip, body.email)
    auth.request_password_reset(db, body.email, ip)
    db.commit()
    return _CODE_SENT


@router.post("/reset-password")
def reset(body: ResetIn, request: Request, db: Session = Depends(get_db)) -> dict:
    ip = client_ip(request)
    limiter.hit(f"reset:{ip}", 10, 900)
    limiter.hit(f"reset:email:{body.email.lower()}", 10, 900)
    auth.reset_password(db, body.email, body.code, body.new_password, ip)
    db.commit()
    return {"ok": True}
