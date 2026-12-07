"""Operator-editable business settings, stored in the `settings` table with typed defaults."""

import re
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import AppError
from app.models import SiteSetting


class SupportContact(BaseModel):
    label: str = Field(min_length=1, max_length=20)
    wechat: str = Field(min_length=1, max_length=64)


class SiteConfig(BaseModel):
    site_name: str = Field("ClauBridge", min_length=1, max_length=40)
    site_tagline: str = Field("独享实体 Mac mini，独立 macOS 环境", max_length=80)
    support_contacts: list[SupportContact] = [
        SupportContact(label="小助手 1", wechat="J_yanPig0927"),
        SupportContact(label="小助手 2", wechat="Augenstern_Qizy"),
    ]
    support_hours: str = Field("每日 10:00 – 22:00（北京时间）", max_length=60)
    support_email: str = Field("", max_length=120)
    registration_open: bool = True
    # Commercial switch: when off, customers cannot place new or renewal orders (existing orders and
    # subscriptions are unaffected). Production keeps it off until the operator opens sales.
    sales_open: bool = True
    # Homepage hardware claims (US location, dedicated device, own macOS, one device per customer) are
    # shown as plain facts only after the owner confirms them; until then they are labelled as planned.
    product_claims_verified: bool = False
    payment_window_minutes: int = Field(30, ge=5, le=1440)
    reminder_days: list[int] = [7, 3, 1]
    retention_days: int = Field(7, ge=0, le=90)
    max_subscriptions_per_user: int = Field(5, ge=1, le=100)
    refund_window_days: int = Field(3, ge=0, le=30)
    manual_payment_instructions: str = Field(
        "如需对公转账，请先联系客服获取收款信息。转账完成后在订单页填写付款备注（如转账流水号后四位），"
        "客服核对到账后会为你确认订单并安排开通。",
        max_length=600,
    )
    maintenance_banner: str = Field("", max_length=200)

    # Launch promotion (see app/services/pricing.py). Nothing starts until an administrator sets
    # launch_at, so development, preview and test environments never run the countdown by themselves.
    launch_at: datetime | None = None
    launch_promo_enabled: bool = True
    launch_promo_plan_code: str = Field("monthly", min_length=1, max_length=40)
    launch_promo_price_cents: int = Field(49900, gt=0, le=100_000_000)
    launch_promo_minutes: int = Field(60, ge=5, le=10080)
    # Promo orders must be paid within this many minutes (the price is locked for that long).
    launch_promo_hold_minutes: int = Field(15, ge=5, le=120)

    @field_validator("launch_at")
    @classmethod
    def _aware(cls, v: datetime | None) -> datetime | None:
        if v is not None and v.tzinfo is None:
            raise ValueError("上线时间必须包含时区")
        return v

    @field_validator("support_email")
    @classmethod
    def _email(cls, v: str) -> str:
        v = v.strip()
        if v and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", v):
            raise ValueError("客服邮箱格式不正确")
        return v

    @field_validator("reminder_days")
    @classmethod
    def _days(cls, v: list[int]) -> list[int]:
        if not v or any(d < 1 or d > 60 for d in v) or len(v) > 5:
            raise ValueError("提醒天数需为 1–60 之间的整数，最多 5 个")
        return sorted(set(v), reverse=True)


# Pricing/promotion keys are edited on the "套餐与定价" page (plans.manage), not the generic settings page.
PROMO_KEYS = {"launch_at", "launch_promo_enabled", "launch_promo_plan_code", "launch_promo_price_cents",
              "launch_promo_minutes", "launch_promo_hold_minutes"}

PUBLIC_KEYS = {
    "site_name", "site_tagline", "support_contacts", "support_hours", "support_email",
    "registration_open", "sales_open", "product_claims_verified", "refund_window_days", "maintenance_banner", "manual_payment_instructions",
    "reminder_days",
}


def load(db: Session) -> SiteConfig:
    rows = db.scalars(select(SiteSetting)).all()
    data: dict[str, Any] = {r.key: r.value for r in rows if r.key in SiteConfig.model_fields}
    try:
        return SiteConfig(**data)
    except Exception:  # corrupted row should never take the site down; fall back to defaults per-field
        cfg = SiteConfig()
        for k, v in data.items():
            try:
                cfg = SiteConfig(**{**cfg.model_dump(), k: v})
            except Exception:
                continue
        return cfg


def public(db: Session) -> dict[str, Any]:
    return load(db).model_dump(include=PUBLIC_KEYS)


def update(db: Session, changes: dict[str, Any], actor_id: int | None) -> tuple[SiteConfig, dict]:
    unknown = set(changes) - set(SiteConfig.model_fields)
    if unknown:
        raise AppError(f"未知的设置项：{', '.join(sorted(unknown))}")
    current = load(db)
    try:
        new = SiteConfig(**{**current.model_dump(), **changes})
    except Exception as e:  # pydantic ValidationError
        raise AppError(f"设置值无效：{e}", "invalid_setting") from e
    diff = {}
    new_dump, old_dump = new.model_dump(mode="json"), current.model_dump(mode="json")
    for k in changes:
        if new_dump[k] != old_dump[k]:
            diff[k] = {"from": old_dump[k], "to": new_dump[k]}
            row = db.get(SiteSetting, k)
            if row:
                row.value = new_dump[k]
                row.updated_by_id = actor_id
            else:
                db.add(SiteSetting(key=k, value=new_dump[k], updated_by_id=actor_id))
    return new, diff
