import logging
from contextlib import asynccontextmanager
from urllib.parse import urlparse

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.api import auth, portal, public
from app.api.admin import business, catalog, content, ops
from app.core.config import get_settings
from app.core.errors import AppError, app_error_handler, validation_error_handler

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("claubridge")

settings = get_settings()
settings.assert_production_ready()

CSRF_MARKERS = {"ClauBridge", "PrivateConnect"}
UNSAFE = {"POST", "PUT", "PATCH", "DELETE"}
CSRF_EXEMPT = ("/api/payments/webhook/",)


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.run_scheduler and settings.env != "test":
        from app.services.jobs import scheduler
        scheduler.start()
        log.info("scheduler started (every %ss)", settings.scheduler_interval_seconds)
    yield
    if settings.run_scheduler and settings.env != "test":
        from app.services.jobs import scheduler
        scheduler.stop()


app = FastAPI(title="ClauBridge API", version="1.0.0", lifespan=lifespan,
              docs_url="/api/docs" if settings.env != "production" else None, openapi_url="/api/openapi.json"
              if settings.env != "production" else None)

app.add_middleware(CORSMiddleware, allow_origins=settings.cors_origins, allow_credentials=True,
                   allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
                   allow_headers=["Content-Type", "X-Requested-With", "Idempotency-Key", "X-Filename"])


@app.middleware("http")
async def csrf_and_headers(request: Request, call_next):
    """CSRF defence for cookie auth: state-changing API calls must carry a custom header (which
    browsers will not send cross-site without a CORS preflight we don't grant) and, if the browser
    sends an Origin, it must be one of ours."""
    path = request.url.path
    if request.method in UNSAFE and path.startswith("/api/") and not path.startswith(CSRF_EXEMPT):
        # "PrivateConnect" is the pre-rebrand value, accepted so already-open browser tabs keep working.
        if request.headers.get("x-requested-with") not in CSRF_MARKERS:
            return JSONResponse(status_code=403, content={"error": {"code": "csrf", "message": "请求来源校验失败，请刷新页面后重试"}})
        origin = request.headers.get("origin")
        if origin:
            allowed = {urlparse(o).netloc for o in [*settings.cors_origins, settings.public_base_url]} | {request.headers.get("host", "")}
            if urlparse(origin).netloc not in allowed:
                return JSONResponse(status_code=403, content={"error": {"code": "csrf", "message": "请求来源不被允许"}})
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if path.startswith("/api/public/media/"):
        # Uploaded images: immutable by id, never interpreted as anything but an image.
        response.headers["Content-Security-Policy"] = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
    elif path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


app.add_exception_handler(AppError, app_error_handler)
app.add_exception_handler(RequestValidationError, validation_error_handler)


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception) -> JSONResponse:
    log.exception("unhandled error", exc_info=exc)
    return JSONResponse(status_code=500, content={"error": {"code": "internal", "message": "服务器开小差了，请稍后重试。如持续出现请联系客服。"}})


for r in (public.router, auth.router, portal.router, business.router, catalog.router, content.router, ops.router):
    app.include_router(r)
