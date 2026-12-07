from datetime import datetime

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint, func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base
from app.models.base import TimestampMixin, check_in

SUBSCRIPTION_STATUSES = ("active", "suspended", "expired", "cancelled")
SERVICE_STATUSES = ("provisioning", "active", "suspended", "terminated", "failed")
NODE_STATUSES = ("online", "degraded", "offline", "maintenance")
CHECK_METHODS = ("simulated", "tcp")


class Subscription(TimestampMixin, Base):
    __tablename__ = "subscriptions"
    __table_args__ = (CheckConstraint(check_in("status", SUBSCRIPTION_STATUSES), name="ck_subscriptions_status"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    sub_no: Mapped[str] = mapped_column(String(32), unique=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    plan_id: Mapped[int] = mapped_column(ForeignKey("plans.id"))
    label: Mapped[str | None] = mapped_column(String(60))  # customer-chosen name, e.g. "研发团队-北京"
    status: Mapped[str] = mapped_column(String(16), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    current_period_end: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    renewal_reminders: Mapped[bool] = mapped_column(Boolean, default=True)  # False == "不再续费"
    suspended_reason: Mapped[str | None] = mapped_column(String(300))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    version: Mapped[int] = mapped_column(Integer, default=1)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    # Owner-granted access without a payment: complimentary | offline_purchase | compensation. Never revenue.
    grant_type: Mapped[str | None] = mapped_column(String(24))

    plan = relationship("Plan")
    user = relationship("User")
    service: Mapped["ServiceAccount | None"] = relationship(back_populates="subscription", uselist=False)

    __mapper_args__ = {"version_id_col": version}


class SubscriptionEvent(Base):
    __tablename__ = "subscription_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    subscription_id: Mapped[int] = mapped_column(ForeignKey("subscriptions.id", ondelete="CASCADE"), index=True)
    event: Mapped[str] = mapped_column(String(32))
    detail: Mapped[dict | None] = mapped_column(JSONB)
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Node(TimestampMixin, Base):
    __tablename__ = "nodes"
    __table_args__ = (
        CheckConstraint(check_in("status", NODE_STATUSES), name="ck_nodes_status"),
        CheckConstraint(check_in("check_method", CHECK_METHODS), name="ck_nodes_check_method"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    code: Mapped[str] = mapped_column(String(40), unique=True)
    name: Mapped[str] = mapped_column(String(60))
    region: Mapped[str] = mapped_column(String(60))
    host: Mapped[str | None] = mapped_column(String(255))
    port: Mapped[int | None] = mapped_column(Integer)
    check_method: Mapped[str] = mapped_column(String(16), default="simulated")
    # For check_method == "simulated": the state the simulator reports. Lets operators rehearse incidents.
    simulated_state: Mapped[str] = mapped_column(String(16), default="online")
    status: Mapped[str] = mapped_column(String(16), default="online")
    maintenance: Mapped[bool] = mapped_column(Boolean, default=False)
    capacity: Mapped[int] = mapped_column(Integer, default=200)
    accepting_new: Mapped[bool] = mapped_column(Boolean, default=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_latency_ms: Mapped[int | None] = mapped_column(Integer)
    public_note: Mapped[str | None] = mapped_column(String(200))
    # Retired nodes take no new customers, are not health-checked and leave the public status page.
    retired_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class NodeCheck(Base):
    __tablename__ = "node_checks"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    node_id: Mapped[int] = mapped_column(ForeignKey("nodes.id", ondelete="CASCADE"), index=True)
    ok: Mapped[bool] = mapped_column(Boolean)
    status: Mapped[str] = mapped_column(String(16))
    latency_ms: Mapped[int | None] = mapped_column(Integer)
    method: Mapped[str] = mapped_column(String(16))
    error: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), index=True)


class ServiceAccount(TimestampMixin, Base):
    """The provisioned resource behind a subscription. Provider-agnostic."""

    __tablename__ = "service_accounts"
    __table_args__ = (
        CheckConstraint(check_in("status", SERVICE_STATUSES), name="ck_service_accounts_status"),
        UniqueConstraint("subscription_id", name="uq_service_accounts_subscription"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    subscription_id: Mapped[int] = mapped_column(ForeignKey("subscriptions.id", ondelete="CASCADE"))
    node_id: Mapped[int | None] = mapped_column(ForeignKey("nodes.id"))
    provider: Mapped[str] = mapped_column(String(16))
    external_ref: Mapped[str | None] = mapped_column(String(80))
    status: Mapped[str] = mapped_column(String(16))
    # Access credential returned by the provider, encrypted at rest (Fernet).
    credential_encrypted: Mapped[str | None] = mapped_column(Text)
    credential_rotated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_error: Mapped[str | None] = mapped_column(String(300))
    terminated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    subscription: Mapped[Subscription] = relationship(back_populates="service")
    node: Mapped["Node | None"] = relationship()


class ReminderLog(Base):
    __tablename__ = "reminder_logs"
    __table_args__ = (UniqueConstraint("subscription_id", "period_end", "kind", name="uq_reminder_once"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    subscription_id: Mapped[int] = mapped_column(ForeignKey("subscriptions.id", ondelete="CASCADE"))
    period_end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    kind: Mapped[str] = mapped_column(String(16))  # d7 | d3 | d1 | expired
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
