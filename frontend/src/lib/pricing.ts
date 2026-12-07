import { useEffect, useRef, useState } from "react";

/** Server-computed quote. The browser only displays it; the order endpoint re-quotes and locks the price. */
export type Quote = {
  amount_cents: number;
  price_type: "regular" | "intro" | "launch_promo" | "campaign";
  regular_price_cents: number;
  intro_price_cents: number | null;
  first_time_customer: boolean;
  promo_ends_at: string | null;
  promotion_id: number | null;
  promotion_name: string | null;
  first_time_only: boolean;
};

export type Category = { id: number; code: string; name: string; description: string | null; is_visible: boolean; sort_order: number };

/** An active reusable campaign, as the public plan list reports it. */
export type Campaign = { id: number; name: string; description: string | null; ends_at: string | null; show_countdown: boolean; plan_ids: number[] };

export type Promo = {
  status: "not_scheduled" | "scheduled" | "active" | "ended" | "disabled";
  plan_code: string;
  price_cents: number;
  starts_at: string | null;
  ends_at: string | null;
  seconds_left: number;
};

export type PublicPlan = {
  id: number; code: string; name: string; tagline: string | null; period_months: number;
  price_cents: number; intro_price_cents: number | null;
  features: string[]; is_featured: boolean; monthly_equivalent_cents: number;
  description: string | null; category: Category | null;
  quote: Quote;
  compare?: {
    vs_monthly_total_cents: number; saving_cents: number; discount_percent: number; zhe: number;
    monthly_regular_cents: number; first_period_vs_monthly_total_cents: number; first_period_saving_cents: number;
  };
};

export type PlansResponse = {
  items: PublicPlan[]; categories: Category[]; campaigns: Campaign[];
  promo: Promo; server_time: string; first_time_customer: boolean; kind: "new" | "renewal";
};

export const PRICE_TYPE: Record<string, string> = { regular: "常规价", intro: "首月价", launch_promo: "上线限时价", campaign: "活动价", manual: "手动定价" };

/** Plans grouped under their category, in the server's order; uncategorised plans come last. */
export function groupByCategory(plans: PublicPlan[]): { category: Category | null; plans: PublicPlan[] }[] {
  const groups: { category: Category | null; plans: PublicPlan[] }[] = [];
  for (const p of plans) {
    const key = p.category?.id ?? null;
    let g = groups.find((x) => (x.category?.id ?? null) === key);
    if (!g) { g = { category: p.category, plans: [] }; groups.push(g); }
    g.plans.push(p);
  }
  return groups;
}

export function periodUnit(months: number): string {
  return months === 1 ? "月" : months === 12 ? "年" : `${months} 个月`;
}

/**
 * Seconds until `target`, ticking every second. Corrected by the offset between the server's clock
 * (`serverTime`, captured when the data loaded) and this device's clock, so a wrong device clock
 * can't show a wrong countdown. Calls `onZero` once when it reaches zero.
 */
export function useCountdown(target: string | null | undefined, serverTime: string | undefined, onZero?: () => void) {
  const offset = useRef(0);
  useEffect(() => { if (serverTime) offset.current = new Date(serverTime).getTime() - Date.now(); }, [serverTime]);
  const calc = () => (target ? Math.max(0, Math.floor((new Date(target).getTime() - (Date.now() + offset.current)) / 1000)) : 0);
  const [left, setLeft] = useState(calc);
  const fired = useRef(false);
  useEffect(() => {
    fired.current = false;
    setLeft(calc());
    if (!target) return;
    const t = window.setInterval(() => {
      const v = calc();
      setLeft(v);
      if (v === 0 && !fired.current) { fired.current = true; onZero?.(); }
    }, 1000);
    return () => window.clearInterval(t);
  }, [target, serverTime]); // eslint-disable-line react-hooks/exhaustive-deps
  return left;
}

export function splitHMS(sec: number): [string, string, string] {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return [String(h).padStart(2, "0"), String(m).padStart(2, "0"), String(s).padStart(2, "0")];
}
