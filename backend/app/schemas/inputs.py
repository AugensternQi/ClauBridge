from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator


class RegisterIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)
    display_name: str = Field(min_length=1, max_length=60)
    account_type: Literal["individual", "enterprise"] = "individual"
    company_name: str | None = Field(None, max_length=120)
    agree_terms: bool
    email_code: str = Field(pattern=r"^\s*\d{6}\s*$")

    @field_validator("agree_terms")
    @classmethod
    def _must_agree(cls, v: bool) -> bool:
        if not v:
            raise ValueError("请先阅读并同意服务条款与隐私政策")
        return v


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class ForgotIn(BaseModel):
    email: EmailStr


class SendCodeIn(BaseModel):
    email: EmailStr


class ResetIn(BaseModel):
    email: EmailStr
    code: str = Field(pattern=r"^\s*\d{6}\s*$")
    new_password: str = Field(min_length=1, max_length=128)


class ChangePasswordIn(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=1, max_length=128)


class ProfileIn(BaseModel):
    display_name: str | None = Field(None, min_length=1, max_length=60)
    wechat_id: str | None = Field(None, max_length=64)
    use_case: str | None = Field(None, max_length=300)


class OrganizationIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    billing_email: EmailStr | None = None
    tax_id: str | None = Field(None, max_length=64)
    billing_address: str | None = Field(None, max_length=300)


class OrderIn(BaseModel):
    plan_id: int
    subscription_id: int | None = None


class TransferNoteIn(BaseModel):
    note: str = Field(min_length=2, max_length=300)


class MockPayIn(BaseModel):
    succeed: bool = True


class SubLabelIn(BaseModel):
    label: str | None = Field(None, max_length=60)


class RemindersIn(BaseModel):
    enabled: bool


class TicketIn(BaseModel):
    subject: str = Field(min_length=2, max_length=120)
    category: Literal["billing", "technical", "account", "enterprise", "other"]
    body: str = Field(min_length=5, max_length=5000)
    subscription_id: int | None = None
    order_id: int | None = None


class ReplyIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


# ---------------------------------------------------------------- admin

class StaffReplyIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    internal: bool = False
    status: Literal["open", "pending_customer", "resolved", "closed"] | None = None


class TicketUpdateIn(BaseModel):
    status: Literal["open", "pending_customer", "resolved", "closed"] | None = None
    priority: Literal["low", "normal", "high", "urgent"] | None = None
    assignee_id: int | None = None
    unassign: bool = False


class ReasonIn(BaseModel):
    reason: str = Field(min_length=2, max_length=300)


class RestoreIn(BaseModel):
    compensate_days: int = Field(0, ge=0, le=366)


class ExtendIn(BaseModel):
    days: int = Field(ge=1, le=366)
    reason: str = Field(min_length=2, max_length=300)


class OwnerOrderIn(BaseModel):
    user_id: int
    plan_id: int
    subscription_id: int | None = None  # set for a renewal of one of the customer's subscriptions
    amount_cents: int | None = Field(None, gt=0)  # manual price; requires price_reason
    price_reason: str | None = Field(None, max_length=300)
    note: str | None = Field(None, max_length=300)


class GrantIn(BaseModel):
    user_id: int
    plan_id: int
    months: int = Field(0, ge=0, le=36)
    days: int = Field(0, ge=0, le=366)
    starts_at: datetime | None = None
    grant_type: Literal["complimentary", "offline_purchase", "compensation"]
    reason: str = Field(min_length=2, max_length=300)


class ConfirmPaymentIn(BaseModel):
    note: str = Field(min_length=2, max_length=300)


class RefundIn(BaseModel):
    amount_cents: int = Field(gt=0)
    reason: str = Field(min_length=2, max_length=300)
    terminate_subscription: bool = False


class PlanIn(BaseModel):
    code: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=60)
    tagline: str | None = Field(None, max_length=160)
    period_months: int = Field(ge=1, le=36)
    price_cents: int = Field(gt=0, le=100_000_000)
    intro_price_cents: int | None = Field(None, gt=0, le=100_000_000)
    features: list[str] = Field(default_factory=list, max_length=12)
    is_active: bool = True
    is_featured: bool = False
    sort_order: int = 0
    is_draft: bool = False
    category_id: int | None = None
    description: str | None = Field(None, max_length=2000)
    fulfillment: Literal["standard", "manual"] = "standard"


class PlanUpdateIn(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=60)
    tagline: str | None = Field(None, max_length=160)
    price_cents: int | None = Field(None, gt=0, le=100_000_000)
    intro_price_cents: int | None = Field(None, gt=0, le=100_000_000)  # explicit null removes the intro price
    features: list[str] | None = Field(None, max_length=12)
    is_active: bool | None = None
    is_featured: bool | None = None
    sort_order: int | None = None
    is_draft: bool | None = None
    category_id: int | None = None  # explicit null removes the category
    description: str | None = Field(None, max_length=2000)  # explicit null clears it
    fulfillment: Literal["standard", "manual"] | None = None


class LifecycleIn(BaseModel):
    """Publish / unpublish / archive / restore / to_draft. `confirm` acknowledges a warning
    (e.g. the product still has active subscriptions)."""
    action: Literal["publish", "unpublish", "archive", "restore", "to_draft"]
    confirm: bool = False


class CategoryIn(BaseModel):
    code: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=60)
    description: str | None = Field(None, max_length=400)
    is_visible: bool = True
    sort_order: int = 0


class CategoryUpdateIn(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=60)
    description: str | None = Field(None, max_length=400)
    is_visible: bool | None = None
    sort_order: int | None = None


class CampaignItemIn(BaseModel):
    plan_id: int
    price_cents: int = Field(gt=0, le=100_000_000)


class CampaignIn(BaseModel):
    """A reusable promotion. Datetimes must carry a time zone; null means "no bound"."""
    name: str = Field(min_length=1, max_length=60)
    description: str | None = Field(None, max_length=300)
    enabled: bool = False
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    show_countdown: bool = False
    include_renewals: bool = False
    new_customers_only: bool = False
    hold_minutes: int = Field(30, ge=5, le=1440)
    items: list[CampaignItemIn] = Field(default_factory=list, max_length=50)


class CampaignUpdateIn(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=60)
    description: str | None = Field(None, max_length=300)
    enabled: bool | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    show_countdown: bool | None = None
    include_renewals: bool | None = None
    new_customers_only: bool | None = None
    hold_minutes: int | None = Field(None, ge=5, le=1440)
    items: list[CampaignItemIn] | None = Field(None, max_length=50)


class NodeIn(BaseModel):
    code: str = Field(min_length=2, max_length=40, pattern=r"^[a-z0-9_-]+$")
    name: str = Field(min_length=1, max_length=60)
    region: str = Field(min_length=1, max_length=60)
    host: str | None = Field(None, max_length=255)
    port: int | None = Field(None, ge=1, le=65535)
    check_method: Literal["simulated", "tcp"] = "simulated"
    capacity: int = Field(200, ge=1, le=100000)
    public_note: str | None = Field(None, max_length=200)


class NodeUpdateIn(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=60)
    region: str | None = Field(None, min_length=1, max_length=60)
    host: str | None = Field(None, max_length=255)
    port: int | None = Field(None, ge=1, le=65535)
    check_method: Literal["simulated", "tcp"] | None = None
    simulated_state: Literal["online", "degraded", "offline"] | None = None
    maintenance: bool | None = None
    accepting_new: bool | None = None
    capacity: int | None = Field(None, ge=1, le=100000)
    public_note: str | None = Field(None, max_length=200)


class AnnouncementIn(BaseModel):
    title: str = Field(min_length=2, max_length=120)
    body: str = Field(min_length=2, max_length=5000)
    level: Literal["info", "maintenance", "incident"] = "info"
    is_published: bool = False
    show_on_status_page: bool = True
    notify_customers: bool = False
    # Optional schedule: shown from starts_at (default: when published) until ends_at (default: no end).
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class AnnouncementUpdateIn(BaseModel):
    title: str | None = Field(None, min_length=2, max_length=120)
    body: str | None = Field(None, min_length=2, max_length=5000)
    level: Literal["info", "maintenance", "incident"] | None = None
    is_published: bool | None = None
    show_on_status_page: bool | None = None
    resolved: bool | None = None
    notify_customers: bool = False
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class CustomerUpdateIn(BaseModel):
    status: Literal["active", "disabled"] | None = None
    status_reason: str | None = Field(None, max_length=300)
    admin_note: str | None = Field(None, max_length=2000)
    unlock: bool = False
    email: EmailStr | None = None
    display_name: str | None = Field(None, max_length=60)
    wechat_id: str | None = Field(None, max_length=64)
    use_case: str | None = Field(None, max_length=300)
    account_type: Literal["individual", "enterprise"] | None = None
    company_name: str | None = Field(None, max_length=120)


class CustomerCreateIn(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=60)
    account_type: Literal["individual", "enterprise"] = "individual"
    company_name: str | None = Field(None, max_length=120)
    wechat_id: str | None = Field(None, max_length=64)
    admin_note: str | None = Field(None, max_length=2000)
    send_setup_email: bool = True


class AnonymizeIn(BaseModel):
    reason: str = Field(min_length=2, max_length=300)
    confirm_email: str = Field(max_length=254)  # the owner types the customer's current email to confirm


class StaffCreateIn(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=60)
    # ClauBridge has two account types: owners (full back office) and customers.
    role: Literal["owner"] = "owner"
    password: str = Field(min_length=1, max_length=128)


class RoleIn(BaseModel):
    role: Literal["customer", "owner"]


class PromotionUpdateIn(BaseModel):
    """Launch promotion settings. `launch_at` null clears the launch time (stops/un-schedules the offer)."""
    launch_at: datetime | None = None
    launch_promo_enabled: bool | None = None
    launch_promo_plan_code: str | None = Field(None, min_length=1, max_length=40)
    launch_promo_price_cents: int | None = Field(None, gt=0, le=100_000_000)
    launch_promo_minutes: int | None = Field(None, ge=5, le=10080)
    launch_promo_hold_minutes: int | None = Field(None, ge=5, le=120)
