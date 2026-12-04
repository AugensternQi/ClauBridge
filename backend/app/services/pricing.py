"""Server-side pricing: the only place that decides what an order costs.

Price types
  regular       the plan's recurring price (every renewal; any purchase by an existing customer)
  intro         the plan's introductory first-period price, for first-time customers only
  launch_promo  the launch offer, for first-time customers, only inside the launch window

Rules
  * The launch window is [launch_at, launch_at + launch_promo_minutes). It is one global window
    measured from the official launch, not per visitor. Nothing runs until an administrator sets
    launch_at (no automatic start in development, preview or tests).
  * "First-time customer" = the account has never had an order reach payment (paid, refunded or
    partially refunded all count). Refunding and re-buying therefore never yields a second discount.
  * The quoted amount and price type are locked onto the order when it is created (see
    billing.create_order). Discounted orders get a short payment hold so a locked price cannot be
    parked indefinitely.
"""

from dataclasses import asdict, dataclass
from datetime import datetime, timedelta

from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from app.models import Order, Plan, User
from app.services.site_settings import SiteConfig

PAID_STATES = ("paid", "refunded", "partially_refunded")


@dataclass(frozen=True)
class PromoState:
    status: str  # not_scheduled | scheduled | active | ended | disabled
    plan_code: str
    price_cents: int
    starts_at: datetime | None
    ends_at: datetime | None
    seconds_left: int  # until start when scheduled, until end when active

    def public(self) -> dict:
        d = asdict(self)
        d["starts_at"] = self.starts_at.isoformat() if self.starts_at else None
        d["ends_at"] = self.ends_at.isoformat() if self.ends_at else None
        return d


@dataclass(frozen=True)
class Quote:
    amount_cents: int          # what this order costs now
    price_type: str            # regular | intro | launch_promo
    regular_price_cents: int   # recurring price charged at every renewal
    intro_price_cents: int | None
    first_time_customer: bool
    promo_ends_at: datetime | None = None

    def public(self) -> dict:
        d = asdict(self)
        d["promo_ends_at"] = self.promo_ends_at.isoformat() if self.promo_ends_at else None
        return d


def promo_state(cfg: SiteConfig, now: datetime) -> PromoState:
    start = cfg.launch_at
    end = start + timedelta(minutes=cfg.launch_promo_minutes) if start else None
    base = dict(plan_code=cfg.launch_promo_plan_code, price_cents=cfg.launch_promo_price_cents,
                starts_at=start, ends_at=end)
    if not cfg.launch_promo_enabled:
        return PromoState(status="disabled", seconds_left=0, **base)
    if start is None:
        return PromoState(status="not_scheduled", seconds_left=0, **base)
    if now < start:
        return PromoState(status="scheduled", seconds_left=int((start - now).total_seconds()), **base)
    if now < end:
        return PromoState(status="active", seconds_left=max(1, int((end - now).total_seconds())), **base)
    return PromoState(status="ended", seconds_left=0, **base)


def is_first_time_customer(db: Session, user: User) -> bool:
    return not db.scalar(select(exists().where(Order.user_id == user.id, Order.status.in_(PAID_STATES))))


def quote(db: Session | None, user: User | None, plan: Plan, kind: str, cfg: SiteConfig, now: datetime,
          first_time: bool | None = None) -> Quote:
    """Price of `plan` for `user` right now. `user=None` quotes an anonymous prospective new customer."""
    if first_time is None:
        first_time = True if user is None else is_first_time_customer(db, user)
    regular = plan.price_cents
    if kind != "new" or not first_time:
        return Quote(regular, "regular", regular, plan.intro_price_cents, first_time)

    promo = promo_state(cfg, now)
    if promo.status == "active" and plan.code == promo.plan_code and promo.price_cents < regular:
        intro = plan.intro_price_cents if plan.intro_price_cents is not None else regular
        # The promotion is never worse than the ordinary introductory price.
        if promo.price_cents < intro:
            return Quote(promo.price_cents, "launch_promo", regular, plan.intro_price_cents, True, promo.ends_at)
    if plan.intro_price_cents is not None and plan.intro_price_cents < regular:
        return Quote(plan.intro_price_cents, "intro", regular, plan.intro_price_cents, True)
    return Quote(regular, "regular", regular, plan.intro_price_cents, True)


def payment_deadline(q: Quote, cfg: SiteConfig, now: datetime) -> datetime:
    minutes = cfg.payment_window_minutes
    if q.price_type == "launch_promo":
        minutes = min(minutes, cfg.launch_promo_hold_minutes)
    return now + timedelta(minutes=minutes)


def plan_comparison(plans: list[Plan], first_month_cents: int | None = None) -> dict[int, dict]:
    """Savings of longer plans versus paying the *regular* monthly price for the same months.

    The regular (recurring) monthly price is the honest baseline: introductory and launch prices
    apply to one month only, so they never inflate the advertised saving.
    `first_month_cents` is what this viewer would actually pay for their first monthly period
    (their quote); without it the plan's own introductory price is assumed.
    """
    monthly = next((p for p in plans if p.period_months == 1 and p.is_active), None)
    out: dict[int, dict] = {}
    if not monthly:
        return out
    for p in plans:
        if p.period_months <= 1:
            continue
        full = monthly.price_cents * p.period_months
        saving = full - p.price_cents
        if saving <= 0 or not full:
            continue
        # First year for a new customer: intro month + regular months, versus the long plan.
        first = first_month_cents if first_month_cents is not None else (monthly.intro_price_cents or monthly.price_cents)
        first_year = first + monthly.price_cents * (p.period_months - 1)
        out[p.id] = {
            "vs_monthly_total_cents": full, "saving_cents": saving,
            "discount_percent": round(100 * saving / full, 2), "zhe": round(10 * p.price_cents / full, 2),
            "monthly_regular_cents": monthly.price_cents,
            "first_period_vs_monthly_total_cents": first_year,
            "first_period_saving_cents": first_year - p.price_cents,
        }
    return out
