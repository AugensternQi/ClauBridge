"""Domain errors carry a stable machine code plus a user-facing Chinese message."""

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class AppError(Exception):
    status_code = 400

    def __init__(self, message: str, code: str = "bad_request", status_code: int | None = None, extra: dict | None = None):
        super().__init__(message)
        self.message = message
        self.code = code
        if status_code is not None:
            self.status_code = status_code
        self.extra = extra or {}


class NotFound(AppError):
    status_code = 404

    def __init__(self, message: str = "请求的资源不存在", code: str = "not_found"):
        super().__init__(message, code)


class Forbidden(AppError):
    status_code = 403

    def __init__(self, message: str = "没有权限执行此操作", code: str = "forbidden"):
        super().__init__(message, code)


class Unauthorized(AppError):
    status_code = 401

    def __init__(self, message: str = "请先登录", code: str = "unauthorized"):
        super().__init__(message, code)


class Conflict(AppError):
    status_code = 409

    def __init__(self, message: str, code: str = "conflict", **extra):
        super().__init__(message, code, extra=extra or None)


class InvalidTransition(Conflict):
    def __init__(self, message: str):
        super().__init__(message, "invalid_transition")


class RateLimited(AppError):
    status_code = 429

    def __init__(self, retry_after: int):
        super().__init__(f"操作过于频繁，请在 {retry_after} 秒后重试", "rate_limited", extra={"retry_after": retry_after})


_FIELD_NAMES = {
    "email": "邮箱", "password": "密码", "display_name": "称呼", "new_password": "新密码",
    "current_password": "当前密码", "subject": "主题", "body": "内容", "plan_id": "套餐",
    "company_name": "公司名称", "amount_cents": "金额", "reason": "原因", "name": "名称",
    "price_cents": "价格", "title": "标题", "token": "凭证",
}


def _translate(err: dict) -> str:
    loc = [str(p) for p in err.get("loc", []) if p not in ("body", "query", "path")]
    field = _FIELD_NAMES.get(loc[-1], loc[-1]) if loc else "参数"
    t = err.get("type", "")
    ctx = err.get("ctx") or {}
    if t == "missing":
        return f"请填写{field}"
    if t == "string_too_short":
        return f"{field}至少需要 {ctx.get('min_length')} 个字符"
    if t == "string_too_long":
        return f"{field}不能超过 {ctx.get('max_length')} 个字符"
    if t == "value_error" and "email" in str(err.get("msg", "")).lower():
        return "邮箱格式不正确"
    if t in ("greater_than", "greater_than_equal"):
        return f"{field}数值过小"
    if t in ("less_than", "less_than_equal"):
        return f"{field}数值过大"
    if t == "value_error":
        return str(err.get("msg", "")).removeprefix("Value error, ")
    return f"{field}格式不正确"


async def app_error_handler(_: Request, exc: AppError) -> JSONResponse:
    headers = {}
    if isinstance(exc, RateLimited):
        headers["Retry-After"] = str(exc.extra["retry_after"])
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": exc.code, "message": exc.message, **exc.extra}},
        headers=headers,
    )


async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = exc.errors()
    fields = {}
    for e in errors:
        loc = [str(p) for p in e.get("loc", []) if p not in ("body", "query", "path")]
        if loc:
            fields.setdefault(loc[-1], _translate(e))
    message = _translate(errors[0]) if errors else "请求参数有误"
    return JSONResponse(status_code=422, content={"error": {"code": "validation_error", "message": message, "fields": fields}})
