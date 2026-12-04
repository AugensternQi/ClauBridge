from datetime import datetime

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base
from app.models.base import TimestampMixin, check_in

ORDER_STATUSES = ("pending", "paid", "cancelled", "expired", "refunded", "partially_refunded")
ORDER_KINDS = ("new", "renewal")
# How an order's amount was determined (see app/services/pricing.py).
PRICE_TYPES = ("regular", "intro", "launch_promo")
PAYMENT_STATUSES = ("succeeded", "failed")
REFUND_STATUSES = ("completed", "failed")


class Plan(TimestampMixin, Base):
    __tablename__ = "plans"
    __table_args__ = (CheckConstraint("price_cents > 0", name="ck_plans_price_positive"),
                      CheckConstraint("period_months > 0", name="ck_plans_period_positive"),
                      CheckConstraint("intro_price_cents IS NULL OR intro_price_cents > 0", name="ck_plans_intro_positive"))

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    tagline: Mapped[str | None] = mapped_column(String(160))
    period_months: Mapped[int] = mapped_column(Integer)
    # Recurring price: what every renewal (and every non-first purchase) costs.
    price_cents: Mapped[int] = mapped_column(Integer)
    # Optional first-period price for first-time customers; NULL means no introductory price.
    intro_price_cents: Mapped[int | None] = mapped_column(Integer)
    currency: Mapped[str] = mapped_column(String(3), default="CNY")
    features: Mapped[list] = mapped_column(JSONB, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_featured: Mapped[bool] = mapped_column(Boolean, default=False)
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class Order(TimestampMixin, Base):
    __tablename__ = "orders"
    __table_args__ = (
        CheckConstraint(check_in("status", ORDER_STATUSES), name="ck_orders_status"),
        CheckConstraint(check_in("kind", ORDER_KINDS), name="ck_orders_kind"),
        CheckConstraint(check_in("price_type", PRICE_TYPES), name="ck_orders_price_type"),
        CheckConstraint("amount_cents > 0", name="ck_orders_amount_positive"),
        CheckConstraint("refunded_cents >= 0 AND refunded_cents <= amount_cents", name="ck_orders_refund_bounds"),
        UniqueConstraint("user_id", "idempotency_key", name="uq_orders_user_idem"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    order_no: Mapped[str] = mapped_column(String(32), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id"))
    subscription_id: Mapped[int | None] = mapped_column(ForeignKey("subscriptions.id"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    status: Mapped[str] = mapped_column(String(24), default="pending", index=True)
    amount_cents: Mapped[int] = mapped_column(Integer)
    price_type: Mapped[str] = mapped_column(String(16), default="regular", server_default="regular")
    refunded_cents: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    currency: Mapped[str] = mapped_column(String(3), default="CNY")
    period_months: Mapped[int] = mapped_column(Integer)
    plan_snapshot: Mapped[dict] = mapped_column(JSONB)  # price & name as sold, immune to later price edits
    idempotency_key: Mapped[str | None] = mapped_column(String(80))
    payment_method: Mapped[str | None] = mapped_column(String(16))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    customer_note: Mapped[str | None] = mapped_column(String(300))
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")

    plan: Mapped["Plan"] = relationship()
    user = relationship("User")
    payments: Mapped[list["Payment"]] = relationship(back_populates="order", order_by="Payment.id")
    refunds: Mapped[list["Refund"]] = relationship(back_populates="order", order_by="Refund.id")


class Payment(Base):
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint(check_in("status", PAYMENT_STATUSES), name="ck_payments_status"),
        UniqueConstraint("provider", "provider_txn_id", name="uq_payments_provider_txn"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    provider: Mapped[str] = mapped_column(String(16))  # mock | manual | (future) alipay/wechatpay/stripe
    provider_txn_id: Mapped[str] = mapped_column(String(80))
    amount_cents: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(16))
    confirmed_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str | None] = mapped_column(Text)
    raw: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    order: Mapped[Order] = relationship(back_populates="payments")


class Refund(Base):
    __tablename__ = "refunds"
    __table_args__ = (
        CheckConstraint(check_in("status", REFUND_STATUSES), name="ck_refunds_status"),
        CheckConstraint("amount_cents > 0", name="ck_refunds_amount_positive"),
        UniqueConstraint("order_id", "idempotency_key", name="uq_refunds_idem"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    refund_no: Mapped[str] = mapped_column(String(32), unique=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id"), index=True)
    amount_cents: Mapped[int] = mapped_column(Integer)
    reason: Mapped[str] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(16))
    provider_ref: Mapped[str | None] = mapped_column(String(80))
    terminate_subscription: Mapped[bool] = mapped_column(Boolean, default=False)
    idempotency_key: Mapped[str | None] = mapped_column(String(80))
    processed_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    order: Mapped[Order] = relationship(back_populates="refunds")
