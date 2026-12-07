import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Button, Callout, Field, Modal, errMsg } from "../../components/ui";
import { api, newIdempotencyKey, post, qs } from "../../lib/api";
import { fromLocalInput, toLocalInput, yuan, yuanToCents } from "../../lib/format";
import { periodUnit } from "../../lib/pricing";
import type { Order, Paged, Subscription } from "../../lib/types";
import type { AdminPlan } from "./Catalog";

export type PickedCustomer = { id: number; email: string; display_name: string };

/** Search-as-you-type customer selector (owner back office). */
export function CustomerPicker({ value, onChange }: { value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void }) {
  const [term, setTerm] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebounced(term.trim()), 300); return () => clearTimeout(t); }, [term]);
  const q = useQuery({
    queryKey: ["customer-pick", debounced], enabled: !value && debounced.length >= 1,
    queryFn: () => api<Paged<PickedCustomer & { status: string }>>(`/api/admin/customers${qs({ q: debounced, page_size: 8, status: "active" })}`),
  });
  if (value) return (
    <div className="row between" style={{ padding: "8px 12px", border: "1px solid var(--line)", borderRadius: 10 }}>
      <span className="small"><strong>{value.display_name}</strong> <span className="muted">{value.email}</span></span>
      <Button size="sm" variant="ghost" onClick={() => onChange(null)}>更换</Button>
    </div>
  );
  return (
    <div className="stack" style={{ ["--gap" as any]: "6px" }}>
      <input className="input" placeholder="输入邮箱、姓名或企业名搜索客户" value={term} onChange={(e) => setTerm(e.target.value)} aria-label="搜索客户" />
      {q.data && (q.data.items.length === 0 ? <span className="tiny muted">没有找到启用中的客户</span> : (
        <div className="stack" style={{ ["--gap" as any]: "2px", maxHeight: 220, overflow: "auto", border: "1px solid var(--line)", borderRadius: 10, padding: 4 }}>
          {q.data.items.map((c) => (
            <button key={c.id} type="button" className="btn ghost sm" style={{ justifyContent: "flex-start" }} onClick={() => onChange(c)}>
              <strong>{c.display_name}</strong>&nbsp;<span className="muted">{c.email}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

const usePlans = (enabled: boolean) => useQuery({ queryKey: ["admin-plans"], enabled, queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });

/** Owner creates a pending order for a customer. It is paid only through the normal verified confirmation. */
export function CreateOrderModal({ open, onClose, customer: preset, onDone }: {
  open: boolean; onClose: () => void; customer?: PickedCustomer | null; onDone: (o: Order) => void;
}) {
  const plans = usePlans(open);
  const [customer, setCustomer] = useState<PickedCustomer | null>(preset ?? null);
  const [f, setF] = useState({ plan_id: "", subscription_id: "", manual: false, amount: "", reason: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const key = useRef(newIdempotencyKey());
  useEffect(() => { if (open) { setCustomer(preset ?? null); setF({ plan_id: "", subscription_id: "", manual: false, amount: "", reason: "", note: "" }); setErr(""); key.current = newIdempotencyKey(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const subs = useQuery({
    queryKey: ["customer-subs", customer?.id], enabled: open && !!customer,
    queryFn: () => api<{ subscriptions: Subscription[] }>(`/api/admin/customers/${customer!.id}`),
  });
  const sellable = (plans.data?.items ?? []).filter((p) => p.state === "published");
  const plan = sellable.find((p) => String(p.id) === f.plan_id);
  const submit = async () => {
    if (!customer) { setErr("请选择客户"); return; }
    if (!plan) { setErr("请选择产品"); return; }
    let amount_cents: number | null = null;
    if (f.manual) {
      amount_cents = yuanToCents(f.amount);
      if (!amount_cents || amount_cents <= 0 || amount_cents > plan.price_cents) { setErr(`手动价格需在 ¥0.01 与常规价 ${yuan(plan.price_cents)} 之间`); return; }
      if (f.reason.trim().length < 2) { setErr("请填写手动定价的原因"); return; }
    }
    setBusy(true); setErr("");
    try {
      const r = await post<{ order: Order }>("/api/admin/orders", {
        user_id: customer.id, plan_id: plan.id, subscription_id: f.subscription_id ? Number(f.subscription_id) : null,
        amount_cents, price_reason: f.manual ? f.reason.trim() : null, note: f.note.trim() || null,
      }, { "Idempotency-Key": key.current });
      onClose(); onDone(r.order);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const renewable = (subs.data?.subscriptions ?? []).filter((s) => s.status !== "cancelled");
  return (
    <Modal wide open={open} onClose={onClose} title="代客户创建订单"
      footer={<><Button variant="ghost" onClick={onClose}>取消</Button><Button variant="primary" loading={busy} onClick={submit}>创建待支付订单</Button></>}>
      <div className="stack">
        <Callout tone="info">订单创建后为「待支付」，客户会收到通知并按正常方式付款；只有在「确认收款」核对到账后才会开通服务。系统不会把它标记为已付款。仍受「开放购买」总开关限制。</Callout>
        <Field label="客户"><CustomerPicker value={customer} onChange={setCustomer} /></Field>
        <div className="grid c2">
          <Field label="产品" hint="只能选择已上架的产品">
            <select className="select" value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}>
              <option value="">选择产品…</option>
              {sellable.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.code}）· {yuan(p.price_cents)}/{periodUnit(p.period_months)}</option>)}
            </select>
          </Field>
          <Field label="订单类型" hint="续费会延长所选订阅的有效期">
            <select className="select" value={f.subscription_id} disabled={!customer} onChange={(e) => setF({ ...f, subscription_id: e.target.value })}>
              <option value="">新购</option>
              {renewable.map((s) => <option key={s.id} value={s.id}>续费 {s.sub_no}（{s.plan.name}）</option>)}
            </select>
          </Field>
        </div>
        <label className="check"><input type="checkbox" checked={f.manual} onChange={(e) => setF({ ...f, manual: e.target.checked })} />手动设置价格（默认按系统报价：常规价 / 首月价 / 活动价中的最低价）</label>
        {f.manual && <div className="grid c2">
          <Field label="应付金额（元）" hint={plan ? `不高于常规价 ${yuan(plan.price_cents)}` : undefined}><input className="input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
          <Field label="定价原因（记录在审计日志）"><input className="input" maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="例如：企业年框协商价" /></Field>
        </div>}
        <Field label="内部备注（可选）"><input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {err && <Callout tone="danger">{err}</Callout>}
      </div>
    </Modal>
  );
}

export const GRANT_TYPE: Record<string, [string, string]> = {
  complimentary: ["赠送", "免费赠送的使用权，不产生订单与收入"],
  offline_purchase: ["线下已付款", "已在系统外完成付款（如合同、对公转账已入账）；本操作不生成订单与收入记录"],
  compensation: ["补偿", "因服务问题给予的补偿"],
};

/** Owner grants a subscription without an order or payment: never counted as revenue. */
export function GrantModal({ open, onClose, customer: preset, onDone }: {
  open: boolean; onClose: () => void; customer?: PickedCustomer | null; onDone: (s: Subscription) => void;
}) {
  const plans = usePlans(open);
  const [customer, setCustomer] = useState<PickedCustomer | null>(preset ?? null);
  const blank = () => ({ plan_id: "", months: "1", days: "0", start: toLocalInput(new Date().toISOString()), grant_type: "complimentary", reason: "" });
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (open) { setCustomer(preset ?? null); setF(blank()); setErr(""); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const grantable = (plans.data?.items ?? []).filter((p) => p.state === "published" || p.state === "unpublished");
  const submit = async () => {
    if (!customer) { setErr("请选择客户"); return; }
    if (!f.plan_id) { setErr("请选择产品"); return; }
    const months = Number(f.months) || 0, days = Number(f.days) || 0;
    if (months + days <= 0) { setErr("请设置时长"); return; }
    if (f.reason.trim().length < 2) { setErr("请填写原因"); return; }
    setBusy(true); setErr("");
    try {
      const r = await post<{ subscription: Subscription }>("/api/admin/subscriptions/grant", {
        user_id: customer.id, plan_id: Number(f.plan_id), months, days, starts_at: fromLocalInput(f.start), grant_type: f.grant_type, reason: f.reason.trim(),
      });
      onClose(); onDone(r.subscription);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal wide open={open} onClose={onClose} title="发放订阅"
      footer={<><Button variant="ghost" onClick={onClose}>取消</Button><Button variant="primary" loading={busy} onClick={submit}>确认发放</Button></>}>
      <div className="stack">
        <Callout tone="info">发放的订阅不生成订单或收款记录，不计入收入与 MRR；发放类型、原因与操作人记录在订阅日志与审计日志中。服务按正常流程开通。</Callout>
        <Field label="客户"><CustomerPicker value={customer} onChange={setCustomer} /></Field>
        <Field label="发放类型" hint={GRANT_TYPE[f.grant_type][1]}>
          <div className="segmented">{Object.entries(GRANT_TYPE).map(([k, [l]]) => <button key={k} type="button" aria-pressed={f.grant_type === k} onClick={() => setF({ ...f, grant_type: k })}>{l}</button>)}</div>
        </Field>
        <div className="grid c2">
          <Field label="产品" hint="草稿与已归档产品不能发放">
            <select className="select" value={f.plan_id} onChange={(e) => setF({ ...f, plan_id: e.target.value })}>
              <option value="">选择产品…</option>
              {grantable.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.code}）{p.state === "unpublished" ? " · 已下架" : ""}</option>)}
            </select>
          </Field>
          <Field label="开始时间（北京时间）" hint="可追溯至一年内，不能晚于现在"><input className="input" type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
          <Field label="时长：月"><input className="input" type="number" min={0} max={36} value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /></Field>
          <Field label="时长：另加天数"><input className="input" type="number" min={0} max={366} value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></Field>
        </div>
        <Field label="原因（必填，记录在审计日志）"><input className="input" maxLength={300} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="例如：合同 A-001 线下付款；或 11 月故障补偿" /></Field>
        {err && <Callout tone="danger">{err}</Callout>}
      </div>
    </Modal>
  );
}
