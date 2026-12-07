import { type Campaign, type Promo, type PublicPlan, periodUnit, splitHMS, useCountdown } from "../lib/pricing";
import { yuan } from "../lib/format";

/** HH:MM:SS countdown in quiet serif digits. */
export function Countdown({ seconds, label = "优惠剩余" }: { seconds: number; label?: string }) {
  const [h, m, s] = splitHMS(seconds);
  return (
    <span className="countdown" role="timer" aria-live="off" aria-label={`${label} ${h} 小时 ${m} 分 ${s} 秒`}>
      <span className="countdown-label">{label}</span>
      <span className="countdown-digits num">
        <b>{h}</b><i>:</i><b>{m}</b><i>:</i><b>{s}</b>
      </span>
    </span>
  );
}

/** Launch-offer strip shown above the plans while the one-hour window is open. */
export function PromoBanner({ promo, serverTime, introCents, regularCents, onEnd }: {
  promo: Promo; serverTime: string; introCents: number | null; regularCents: number | null; onEnd: () => void;
}) {
  const left = useCountdown(promo.status === "active" ? promo.ends_at : null, serverTime, onEnd);
  if (promo.status !== "active" || left <= 0) return null;
  return (
    <div className="promo-banner">
      <div className="promo-copy">
        <span className="promo-eyebrow">正式上线 · 限时 1 小时</span>
        <p>
          新用户首月 <strong className="num">{yuan(promo.price_cents)}</strong>
          {introCents != null && <> <s className="num">原首月价 {yuan(introCents)}</s></>}
          {regularCents != null && <span className="promo-after">次月起 {yuan(regularCents)} / 月</span>}
        </p>
      </div>
      <Countdown seconds={left} />
    </div>
  );
}

/** Reusable campaign strip: name, description and (when the owner chose to show one) a countdown. */
export function CampaignBanner({ campaign, serverTime, onEnd }: { campaign: Campaign; serverTime: string; onEnd: () => void }) {
  const left = useCountdown(campaign.show_countdown ? campaign.ends_at : null, serverTime, onEnd);
  if (campaign.show_countdown && left <= 0) return null;
  return (
    <div className="promo-banner">
      <div className="promo-copy">
        <span className="promo-eyebrow">{campaign.name}</span>
        {campaign.description && <p>{campaign.description}</p>}
      </div>
      {campaign.show_countdown && <Countdown seconds={left} label="活动剩余" />}
    </div>
  );
}

/**
 * A plan's price, always pairing the first-period price with what renewals cost,
 * so introductory and launch prices are never mistaken for the recurring price.
 */
export function PlanPrice({ plan, size = "lg" }: { plan: PublicPlan; size?: "lg" | "md" }) {
  const q = plan.quote;
  const unit = periodUnit(plan.period_months);
  const discounted = q.price_type !== "regular";
  const was = q.price_type === "launch_promo" ? q.intro_price_cents ?? q.regular_price_cents : q.regular_price_cents;
  return (
    <div className={`plan-price ${size}`}>
      <div className="plan-price-main">
        <span className="amount num">{yuan(q.amount_cents)}<small>/ {discounted && q.price_type !== "campaign" ? `首${unit}` : unit}</small></span>
        {discounted && <s className="plan-price-was num" aria-label={`原价 ${yuan(was)}`}>{yuan(was)}</s>}
      </div>
      {discounted && (
        <div className="plan-price-tags">
          <span className={`badge ${q.price_type === "intro" ? "" : "accent"}`}>
            {q.price_type === "launch_promo" ? "上线限时价" : q.price_type === "campaign" ? (q.promotion_name ?? "活动价") : "新用户首月价"}
          </span>
          <span className="plan-price-after">{q.price_type === "campaign" ? "活动结束后" : "之后"}每{unit} <strong className="num">{yuan(q.regular_price_cents)}</strong></span>
        </div>
      )}
    </div>
  );
}

/** Plain-language sentence about what the customer pays now and later. */
export function PriceTerms({ plan }: { plan: PublicPlan }) {
  const q = plan.quote;
  const unit = periodUnit(plan.period_months);
  if (q.price_type === "launch_promo") {
    return <>首{unit}按上线限时价 {yuan(q.amount_cents)} 计费，之后续费为每{unit} {yuan(q.regular_price_cents)}。续费需你手动确认，不会自动扣款。</>;
  }
  if (q.price_type === "campaign") {
    return <>本{unit}按活动价 {yuan(q.amount_cents)} 计费（{q.promotion_name ?? "促销活动"}），活动结束后恢复每{unit} {yuan(q.regular_price_cents)}。续费需你手动确认，不会自动扣款。</>;
  }
  if (q.price_type === "intro") {
    return <>首{unit}按新用户价 {yuan(q.amount_cents)} 计费，之后续费为每{unit} {yuan(q.regular_price_cents)}。续费需你手动确认，不会自动扣款。</>;
  }
  return <>每{unit} {yuan(q.regular_price_cents)}，续费价格相同。续费需你手动确认，不会自动扣款。</>;
}
