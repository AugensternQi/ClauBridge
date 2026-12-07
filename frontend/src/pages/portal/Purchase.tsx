import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ICheck } from "../../components/icons";
import { Button, Callout, ErrorState, LoadingBlock, PageHead, errMsg } from "../../components/ui";
import { api, newIdempotencyKey, post } from "../../lib/api";
import { date, yuan } from "../../lib/format";
import { type PlansResponse, type PublicPlan, groupByCategory, periodUnit } from "../../lib/pricing";
import type { Order, Subscription } from "../../lib/types";
import { CampaignBanner, PlanPrice, PriceTerms, PromoBanner } from "../../components/pricing";
import { useConfig } from "../../components/brand";

export default function Purchase() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const cfg = useConfig();
  // Until the operator opens sales the server refuses orders; say so instead of offering a dead button.
  const salesClosed = cfg.data ? !cfg.data.sales_open : false;
  const renewId = sp.get("renew") ? Number(sp.get("renew")) : null;
  // Quotes are personal (first-time eligibility) and differ for renewals; the server decides both.
  const plans = useQuery({
    queryKey: ["plans", renewId ? "renewal" : "new"],
    queryFn: () => api<PlansResponse>(`/api/me/plans?renewal=${renewId ? "true" : "false"}`),
  });
  const sub = useQuery({
    queryKey: ["sub", renewId], enabled: !!renewId,
    queryFn: () => api<{ subscription: Subscription }>(`/api/me/subscriptions/${renewId}`),
  });
  // `?plan=` accepts a plan code (monthly / annual, used by shareable links) or a numeric id.
  const wanted = sp.get("plan");
  const [chosen, setChosen] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // One key per visit to this page: double clicks and retries can't create two orders.
  const idem = useRef(newIdempotencyKey());

  const items = plans.data?.items ?? [];
  const selected = useMemo(() => items.find((p) => p.id === chosen)
    ?? items.find((p) => wanted !== null && (p.code === wanted || String(p.id) === wanted))
    ?? items.find((p) => p.is_featured) ?? items[0], [items, chosen, wanted]);
  const s = sub.data?.subscription;

  const newEnd = useMemo(() => {
    if (!selected) return null;
    const base = s && new Date(s.current_period_end) > new Date() ? new Date(s.current_period_end) : new Date();
    const d = new Date(base);
    d.setMonth(d.getMonth() + selected.period_months);
    return d.toISOString();
  }, [selected, s]);

  const submit = async () => {
    if (!selected || salesClosed) return;
    setBusy(true); setErr("");
    try {
      const r = await post<{ order: Order }>("/api/me/orders", { plan_id: selected.id, subscription_id: renewId }, { "Idempotency-Key": idem.current });
      nav(`/app/orders/${r.order.id}`);
    } catch (e) {
      setErr(errMsg(e));
      idem.current = newIdempotencyKey();
    } finally { setBusy(false); }
  };

  if (plans.isLoading || (renewId && sub.isLoading)) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (plans.isError) return <div className="card"><ErrorState error={plans.error} onRetry={() => plans.refetch()} /></div>;
  if (sub.isError) return <div className="card"><ErrorState error={sub.error} /></div>;

  return (
    <>
      <PageHead
        crumb={renewId ? <><Link to={`/app/subscriptions/${renewId}`}>订阅详情</Link> / 续费</> : <><Link to="/app">概览</Link> / 购买</>}
        title={renewId ? "续费订阅" : "选择套餐"}
        desc={renewId && s ? `为订阅 ${s.label || s.sub_no} 续费，可同时切换为其他方案。` : "选择产品与付款周期。价格由服务器计算，下单时锁定。"}
      />
      {!renewId && plans.data && plans.data.first_time_customer && (
        <PromoBanner promo={plans.data.promo} serverTime={plans.data.server_time} onEnd={() => plans.refetch()}
          introCents={items.find((p) => p.code === plans.data!.promo.plan_code)?.intro_price_cents ?? null}
          regularCents={items.find((p) => p.code === plans.data!.promo.plan_code)?.price_cents ?? null} />
      )}
      {plans.data?.campaigns.map((c) => <CampaignBanner key={c.id} campaign={c} serverTime={plans.data!.server_time} onEnd={() => plans.refetch()} />)}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(280px,1fr)", gap: 24, alignItems: "start" }} id="purchase-grid">
        <div className="stack" role="radiogroup" aria-label="选择套餐">
          {groupByCategory(items).map((g) => (
            <div key={g.category?.id ?? "none"} className="stack">
              {groupByCategory(items).length > 1 && g.category && (
                <div style={{ marginTop: 6 }}><h3 style={{ fontSize: 15 }}>{g.category.name}</h3>{g.category.description && <p className="small muted">{g.category.description}</p>}</div>
              )}
              {g.plans.map((p: PublicPlan) => {
            const on = selected?.id === p.id;
            return (
              <button key={p.id} role="radio" aria-checked={on} onClick={() => setChosen(p.id)} className="card pad"
                style={{ textAlign: "left", cursor: "pointer", borderColor: on ? "var(--accent)" : undefined, boxShadow: on ? "0 0 0 1px var(--accent)" : undefined, background: on ? "var(--surface)" : "var(--surface-2)" }}>
                <div className="row between top">
                  <div className="row top" style={{ ["--gap" as any]: "14px" }}>
                    <span style={{ width: 20, height: 20, borderRadius: "50%", border: `1.5px solid ${on ? "var(--accent)" : "var(--line-strong)"}`, display: "grid", placeItems: "center", marginTop: 3, flexShrink: 0 }}>
                      {on && <span style={{ width: 10, height: 10, borderRadius: "50%", background: "var(--accent)" }} />}
                    </span>
                    <div>
                      <div className="row" style={{ ["--gap" as any]: "8px" }}>
                        <strong style={{ fontSize: 16.5 }}>{p.name}</strong>
                        {p.compare && p.compare.saving_cents > 0 && <span className="badge accent">比常规月付省 {yuan(p.compare.saving_cents)}</span>}
                      </div>
                      <div className="small muted" style={{ marginTop: 2 }}>{p.tagline}</div>
                    </div>
                  </div>
                  {p.quote.price_type === "regular" && (
                    <div style={{ textAlign: "right" }}>
                      <div className="serif num" style={{ fontSize: 26, lineHeight: 1.1 }}>{yuan(p.quote.amount_cents)}</div>
                      <div className="tiny muted">{p.period_months === 1 ? "每月" : `折合 ${yuan(p.monthly_equivalent_cents, { decimals: true })}/月`}</div>
                    </div>
                  )}
                </div>
                {p.quote.price_type !== "regular" && <div style={{ margin: "14px 0 0 34px" }}><PlanPrice plan={p} size="md" /></div>}
                <ul style={{ listStyle: "none", padding: 0, margin: "16px 0 0 34px", display: "grid", gap: 6 }}>
                  {p.features.map((f) => <li key={f} className="small subtle row" style={{ ["--gap" as any]: "8px" }}><ICheck size={14} style={{ color: "var(--moss)" }} />{f}</li>)}
                </ul>
              </button>
            );
              })}
            </div>
          ))}
        </div>

        <div className="card" style={{ position: "sticky", top: 84 }}>
          <div className="card-head"><h3>订单摘要</h3></div>
          <div className="card-body stack" style={{ ["--gap" as any]: "12px" }}>
            {selected && (
              <dl className="kv" style={{ gridTemplateColumns: "88px minmax(0,1fr)" }}>
                <dt>类型</dt><dd>{renewId ? "续费" : "新购"}</dd>
                <dt>方案</dt><dd>{selected.name}</dd>
                <dt>时长</dt><dd>{selected.period_months === 12 ? "12 个月" : `${selected.period_months} 个月`}</dd>
                {renewId && s && <><dt>当前到期</dt><dd>{date(s.current_period_end)}</dd></>}
                <dt>{renewId ? "续费后到期" : "预计到期"}</dt><dd>{newEnd ? date(newEnd) : "—"}<div className="tiny muted">以支付成功时间为准</div></dd>
              </dl>
            )}
            <hr className="divider" />
            <div className="row between" style={{ alignItems: "baseline" }}>
              <span className="subtle">本次应付</span>
              <span className="serif num" style={{ fontSize: 30 }}>{selected ? yuan(selected.quote.amount_cents) : "—"}</span>
            </div>
            {selected && (
              <div className="row between small" style={{ alignItems: "baseline" }}>
                <span className="muted">之后每次续费</span>
                <span className="num">{yuan(selected.quote.regular_price_cents)} / {periodUnit(selected.period_months)}</span>
              </div>
            )}
            {selected && <p className="price-terms" style={{ marginTop: 0 }}><PriceTerms plan={selected} /></p>}
            {(selected?.quote.price_type === "launch_promo" || selected?.quote.price_type === "campaign") && (
              <Callout tone="accent">{selected.quote.price_type === "campaign" ? "活动价" : "上线限时价"}在下单时锁定，支付时限比普通订单更短（订单页会显示倒计时）。超时未支付需重新下单，届时按当时价格计费。</Callout>
            )}
            {!renewId && plans.data && !plans.data.first_time_customer && selected?.intro_price_cents != null && (
              <p className="tiny muted">新用户首月价每个账号仅限一次，你的账号已享受过或已有付款记录，因此按常规价格计费。</p>
            )}
            {salesClosed && <Callout tone="accent">ClauBridge 暂未开放购买，正式开售时间将另行公告。如有需要，可先联系客服咨询。</Callout>}
            {err && <Callout tone="danger">{err}</Callout>}
            <Button variant="primary" size="lg" block loading={busy} onClick={submit} disabled={!selected || salesClosed}>{salesClosed ? "暂未开放购买" : "确认下单"}</Button>
            <p className="tiny muted">下单后请在支付窗口内完成支付，超时订单将自动关闭。下单即表示同意<Link to="/legal/terms" className="linkish" target="_blank">服务条款</Link>与<Link to="/legal/refund" className="linkish" target="_blank">退款政策</Link>。</p>
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 900px){ #purchase-grid{ grid-template-columns:minmax(0,1fr) !important; } #purchase-grid .card[style*="sticky"]{ position: static !important; } }`}</style>
    </>
  );
}
