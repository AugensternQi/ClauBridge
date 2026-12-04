from functools import lru_cache
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Process configuration. Secrets come from environment / .env only.

    Business settings that operators change at runtime (prices, contacts,
    reminder windows…) live in the `settings` table instead; see
    app/services/site_settings.py.
    """

    model_config = SettingsConfigDict(env_file=".env", env_prefix="PC_", extra="ignore")

    env: Literal["development", "test", "production"] = "development"
    database_url: str = "postgresql+psycopg://localhost/privateconnect"

    # Used to derive session-token pepper, webhook signing and field encryption.
    secret_key: str = Field(default="dev-insecure-secret-change-me-0123456789abcdef", min_length=32)
    # Separate key for the mock payment provider's webhook signature.
    payment_webhook_secret: str = "dev-webhook-secret"

    # "mock": simulated cashier available; "manual": only staff confirmation; "live": reserved for a real provider.
    payment_mode: Literal["mock", "manual", "live"] = "mock"
    # "mock": simulated credentials (development only); "manual": staff deliver access details after payment;
    # "live": reserved for an automated provisioner, once authorised and compliance-reviewed.
    provisioner: Literal["mock", "manual", "live"] = "mock"

    # Email delivery. "outbox": write to the email_outbox table only (development; nothing is sent).
    # "smtp": deliver through the SMTP server below. Production without SMTP refuses to send account
    # emails (verification codes, password reset) instead of pretending they were delivered.
    email_mode: Literal["outbox", "smtp"] = "outbox"
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""  # e.g. "ClauBridge <noreply@your-domain>"; must be a sender the SMTP service allows
    smtp_security: Literal["ssl", "starttls"] = "ssl"
    smtp_timeout_seconds: int = 15

    session_ttl_hours: int = 24 * 14
    session_cookie_name: str = "pc_session"
    cookie_secure: bool = False

    cors_origins: list[str] = ["http://localhost:5173", "http://127.0.0.1:5173"]
    public_base_url: str = "http://localhost:5173"

    # Only enable when the API is reachable exclusively through a reverse proxy you control
    # (the bundled nginx sets X-Real-IP). Otherwise clients could spoof their IP and dodge rate limits.
    trust_proxy_headers: bool = False
    # Which header carries the real client IP when trust_proxy_headers is on:
    # "x-real-ip" for the bundled nginx, "cf-connecting-ip" behind a Cloudflare Tunnel.
    client_ip_header: str = "x-real-ip"

    run_scheduler: bool = True
    scheduler_interval_seconds: int = 300

    @property
    def email_delivery_ready(self) -> bool:
        return self.email_mode == "smtp" and bool(self.smtp_host and self.smtp_from)

    def assert_production_ready(self) -> None:
        if self.env != "production":
            return
        problems = []
        if self.secret_key.startswith("dev-insecure"):
            problems.append("PC_SECRET_KEY 仍为开发默认值")
        if self.payment_webhook_secret == "dev-webhook-secret":
            problems.append("PC_PAYMENT_WEBHOOK_SECRET 仍为开发默认值")
        if not self.cookie_secure:
            problems.append("生产环境必须设置 PC_COOKIE_SECURE=true（HTTPS）")
        if self.payment_mode == "live" or self.provisioner == "live":
            problems.append("live 支付/开通尚未实现，需完成授权与合规审查后接入")
        if self.payment_mode == "mock":
            problems.append("生产环境不能使用模拟支付，请设置 PC_PAYMENT_MODE=manual（对公转账，人工确认到账）")
        if self.provisioner == "mock":
            problems.append("生产环境不能发放模拟凭据，请设置 PC_PROVISIONER=manual（付款确认后由员工开通）")
        if self.email_mode == "smtp" and not (self.smtp_host and self.smtp_from):
            problems.append("PC_EMAIL_MODE=smtp 需要同时设置 PC_SMTP_HOST 与 PC_SMTP_FROM")
        if problems:
            raise RuntimeError("生产配置不安全：\n- " + "\n- ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
