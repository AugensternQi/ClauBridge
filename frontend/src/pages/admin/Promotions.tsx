import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Callout, ConfirmDialog, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, errMsg, useToast } from "../../components/ui";
import { Countdown } from "../../components/pricing";
import { api, del, patch, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, fromLocalInput, toLocalInput, yuan, yuanToCents } from "../../lib/format";
import { periodUnit, useCountdown } from "../../lib/pricing";
import { type AdminPlan, LaunchPromotion } from "./Catalog";

type CampaignItem = { plan_id: number; plan_code: string; plan_name: string; plan_is_draft: boolean; plan_is_active: boolean;
  period_months: number; regular_price_cents: number; price_cents: number };
type AdminCampaign = {
  id: number; name: string; description: string | null; enabled: boolean; starts_at: string | null; ends_at: string | null;
  show_countdown: boolean; include_renewals: boolean; new_customers_only: boolean; hold_minutes: number;
  status: "disabled" | "scheduled" | "active" | "ended" | "archived"; items: CampaignItem[]; archived_at: string | null; can_delete: boolean;
  orders: { total: number; paid: number }; created_at: string; updated_at: string;
};

const STATUS: Record<AdminCampaign["status"], [string, string]> = {
  disabled: ["已关闭", ""], scheduled: ["未开始", "amber"], active: ["进行中", "accent"], ended: ["已结束", "green"], archived: ["已归档", "outline"],
};


type Row = { plan_id: string; price: string };
const emptyForm = { name: "", description: "", enabled: false, starts: "", ends: "", show_countdown: false,
  include_renewals: false, new_customers_only: false, hold: "30", rows: [] as Row[] };

export default function Promotions() {
  const plans = useQuery({ queryKey: ["admin-plans"], queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });
  return (
    <>
      <PageHead title="促销活动" desc="活动价由服务器计算：开关关闭或到达结束时间后自动恢复常规价。修改活动只影响新订单，已创建订单按下单时锁定的价格结算。所有改动记入审计日志。" />
      <Campaigns plans={plans.data?.items ?? []} />
      <div style={{ marginTop: 28 }}>
        <LaunchPromotion plans={plans.data?.items ?? []} />
      </div>
    </>
  );
}

function Campaigns({ plans }: { plans: AdminPlan[] }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can("plans.manage");
  const q = useQuery({ queryKey: ["admin-campaigns"], queryFn: () => api<{ items: AdminCampaign[]; server_time: string }>("/api/admin/campaigns"), refetchInterval: 30_000 });
  const [edit, setEdit] = useState<AdminCampaign | "new" | null>(null);
  const [f, setF] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState<AdminCampaign | null>(null);
  const [archiving, setArchiving] = useState<AdminCampaign | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const act = async (c: AdminCampaign, path: "duplicate" | "restore", ok: string) => {
    try { await post(`/api/admin/campaigns/${c.id}/${path}`); toast(ok); q.refetch(); } catch (e) { toast(errMsg(e), "error"); }
  };
  const archivedCount = q.data?.items.filter((c) => c.archived_at).length ?? 0;

  const open = (c: AdminCampaign | "new") => {
    setErr("");
    setF(c === "new" ? { ...emptyForm, rows: [{ plan_id: "", price: "" }] } : {
      name: c.name, description: c.description ?? "", enabled: c.enabled, starts: toLocalInput(c.starts_at), ends: toLocalInput(c.ends_at),
      show_countdown: c.show_countdown, include_renewals: c.include_renewals, new_customers_only: c.new_customers_only,
      hold: String(c.hold_minutes), rows: c.items.map((i) => ({ plan_id: String(i.plan_id), price: String(i.price_cents / 100) })),
    });
    setEdit(c);
  };
  const setRow = (i: number, patchRow: Partial<Row>) => setF({ ...f, rows: f.rows.map((r, j) => (j === i ? { ...r, ...patchRow } : r)) });

  const save = async () => {
    const rows = f.rows.filter((r) => r.plan_id || r.price.trim());
    const items = [];
    for (const r of rows) {
      const plan = plans.find((p) => String(p.id) === r.plan_id);
      const cents = yuanToCents(r.price);
      if (!plan) { setErr("请为每一行选择产品"); return; }
      if (!cents || cents <= 0) { setErr(`请填写「${plan.name}」的有效促销价`); return; }
      if (cents >= plan.price_cents) { setErr(`「${plan.name}」的促销价需低于常规价 ${yuan(plan.price_cents)}`); return; }
      items.push({ plan_id: plan.id, price_cents: cents });
    }
    if (f.show_countdown && !f.ends) { setErr("显示倒计时需要设置结束时间"); return; }
    const body = {
      name: f.name.trim(), description: f.description.trim() || null, enabled: f.enabled,
      starts_at: fromLocalInput(f.starts), ends_at: fromLocalInput(f.ends), show_countdown: f.show_countdown,
      include_renewals: f.include_renewals, new_customers_only: f.new_customers_only, hold_minutes: Number(f.hold) || 30, items,
    };
    setBusy(true); setErr("");
    try {
      if (edit === "new") await post("/api/admin/campaigns", body);
      else if (edit) await patch(`/api/admin/campaigns/${edit.id}`, body);
      toast("活动已保存"); setEdit(null); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const toggle = async (c: AdminCampaign) => {
    try { await patch(`/api/admin/campaigns/${c.id}`, { enabled: !c.enabled }); toast(c.enabled ? "活动已关闭，恢复常规价" : "活动已开启"); q.refetch(); }
    catch (e) { toast(errMsg(e), "error"); }
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3>可复用促销活动</h3>
        {manage && <Button size="sm" variant="primary" onClick={() => open("new")}>新建活动</Button>}
      </div>
      {q.isLoading && <LoadingBlock rows={3} />}
      {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && q.data.items.length === 0 && <Empty title="还没有促销活动">新建活动后可为一个或多个产品设置活动价，并控制开始、结束时间与倒计时。</Empty>}
      {q.data && q.data.items.length > 0 && (
        <div className="stack" style={{ padding: 18, ["--gap" as any]: "14px" }}>
          {q.data.items.filter((c) => showArchived || !c.archived_at).map((c) => <CampaignCard key={c.id} c={c} serverTime={q.data!.server_time} manage={manage}
            onEdit={() => open(c)} onToggle={() => toggle(c)} onDelete={() => setRemoving(c)} onTick={() => q.refetch()}
            onDuplicate={() => act(c, "duplicate", "已复制为新的活动（默认关闭）")} onArchive={() => setArchiving(c)}
            onRestore={() => act(c, "restore", "活动已恢复（保持关闭）")} />)}
          {archivedCount > 0 && <label className="check small"><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />显示已归档活动（{archivedCount} 个）</label>}
        </div>
      )}

      <Modal wide open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "新建促销活动" : "编辑促销活动"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>取消</Button><Button variant="primary" loading={busy} onClick={save}>保存</Button></>}>
        <div className="stack">
          <div className="grid c2">
            <Field label="活动名称" hint="展示在价格旁与活动横幅中"><input className="input" value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="优惠订单支付时限（分钟）" hint="活动价在下单时锁定，需在此时限内付款"><input className="input" type="number" min={5} max={1440} value={f.hold} onChange={(e) => setF({ ...f, hold: e.target.value })} /></Field>
          </div>
          <Field label="活动说明（可选）" hint="展示在官网与购买页的活动横幅中，请勿写无法兑现的承诺"><input className="input" value={f.description} maxLength={300} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="grid c2">
            <Field label="开始时间（北京时间，可选）" hint="留空表示开启后立即生效"><input className="input" type="datetime-local" value={f.starts} onChange={(e) => setF({ ...f, starts: e.target.value })} /></Field>
            <Field label="结束时间（北京时间，可选）" hint="到点自动恢复常规价；留空表示直到手动关闭"><input className="input" type="datetime-local" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} /></Field>
          </div>
          <div>
            <div className="label" style={{ marginBottom: 8 }}>适用产品与活动价</div>
            <div className="stack" style={{ ["--gap" as any]: "8px" }}>
              {f.rows.map((r, i) => {
                const plan = plans.find((p) => String(p.id) === r.plan_id);
                return (
                  <div key={i} className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(0,1fr) auto", gap: 8, alignItems: "center" }}>
                    <select className="select" value={r.plan_id} onChange={(e) => setRow(i, { plan_id: e.target.value })} aria-label="适用产品">
                      <option value="">选择产品…</option>
                      {plans.map((p) => <option key={p.id} value={p.id}>{p.name}（{p.code}）· 常规 {yuan(p.price_cents)}/{periodUnit(p.period_months)}{p.is_draft ? " · 草稿" : !p.is_active ? " · 已下架" : ""}</option>)}
                    </select>
                    <input className="input" type="text" inputMode="decimal" autoComplete="off" aria-label="活动价（元）"
                      placeholder={plan ? `低于 ${plan.price_cents / 100}` : "活动价（元）"} value={r.price} onChange={(e) => setRow(i, { price: e.target.value })} />
                    <Button size="sm" variant="ghost" onClick={() => setF({ ...f, rows: f.rows.filter((_, j) => j !== i) })} aria-label="移除该产品">移除</Button>
                  </div>
                );
              })}
              <div><Button size="sm" onClick={() => setF({ ...f, rows: [...f.rows, { plan_id: "", price: "" }] })}>添加产品</Button></div>
            </div>
          </div>
          <div className="stack" style={{ ["--gap" as any]: "8px" }}>
            <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />开启活动（在开始与结束时间范围内生效）</label>
            <label className="check"><input type="checkbox" checked={f.show_countdown} onChange={(e) => setF({ ...f, show_countdown: e.target.checked })} />在官网与购买页显示倒计时（需设置结束时间）</label>
            <label className="check"><input type="checkbox" checked={f.new_customers_only} onChange={(e) => setF({ ...f, new_customers_only: e.target.checked })} />仅限新客户（从未付款的账号），每个账号限一次</label>
            <label className="check"><input type="checkbox" checked={f.include_renewals} onChange={(e) => setF({ ...f, include_renewals: e.target.checked })} />续费订单也按活动价计费</label>
          </div>
          <p className="tiny muted">同一订单同时符合多种优惠时，按其中最低的价格计费。产品处于草稿或下架状态时，活动价不会对外展示，也无法下单。</p>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="删除活动？" confirmText="删除"
        body={removing && `将永久删除「${removing.name}」，此操作不可撤销。只有未被订单使用过的活动可以删除；已使用的活动请改为归档。删除会记录在审计日志中。`}
        onConfirm={async () => { await del(`/api/admin/campaigns/${removing!.id}`); toast("活动已删除"); q.refetch(); }} />
      <ConfirmDialog open={!!archiving} onClose={() => setArchiving(null)} title="归档活动？" confirmText="归档"
        body={archiving && `「${archiving.name}」将被关闭并移入归档，活动价立即停止对新订单生效。使用过该活动的 ${archiving.orders.total} 笔订单及其价格记录全部保留。归档后可随时恢复。`}
        onConfirm={async () => { await post(`/api/admin/campaigns/${archiving!.id}/archive`); toast("活动已归档"); q.refetch(); }} />
    </div>
  );
}

function CampaignCard({ c, serverTime, manage, onEdit, onToggle, onDelete, onTick, onDuplicate, onArchive, onRestore }: {
  c: AdminCampaign; serverTime: string; manage: boolean; onEdit: () => void; onToggle: () => void; onDelete: () => void; onTick: () => void;
  onDuplicate: () => void; onArchive: () => void; onRestore: () => void;
}) {
  const target = c.status === "active" ? c.ends_at : c.status === "scheduled" ? c.starts_at : null;
  const left = useCountdown(target, serverTime, onTick);
  const [label, tone] = STATUS[c.status];
  return (
    <div className="card pad stack" style={{ ["--gap" as any]: "12px", background: "var(--surface-2)", opacity: c.archived_at ? 0.75 : 1 }}>
      <div className="row between wrap top">
        <div>
          <div className="row" style={{ ["--gap" as any]: "8px" }}><strong style={{ fontSize: 16 }}>{c.name}</strong><span className={`badge ${tone}`}>{label}</span></div>
          {c.description && <p className="small subtle" style={{ marginTop: 4 }}>{c.description}</p>}
        </div>
        {target && left > 0 && <Countdown seconds={left} label={c.status === "active" ? "距离结束" : "距离开始"} />}
      </div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>产品</th><th className="right">常规价</th><th className="right">活动价</th><th className="right">优惠</th></tr></thead>
        <tbody>{c.items.length === 0 ? <tr><td colSpan={4} className="small muted">尚未添加适用产品</td></tr> : c.items.map((i) => (
          <tr key={i.plan_id}>
            <td>{i.plan_name} <span className="mono tiny muted">{i.plan_code}</span>{i.plan_is_draft ? <span className="badge" style={{ marginLeft: 6 }}>草稿</span> : !i.plan_is_active ? <span className="badge" style={{ marginLeft: 6 }}>已下架</span> : null}</td>
            <td className="right num">{yuan(i.regular_price_cents)}/{periodUnit(i.period_months)}</td>
            <td className="right num"><strong>{yuan(i.price_cents)}</strong></td>
            <td className="right num muted">−{yuan(i.regular_price_cents - i.price_cents)}</td>
          </tr>
        ))}</tbody>
      </table></div>
      <dl className="kv" style={{ gridTemplateColumns: "112px minmax(0,1fr)" }}>
        <dt>时间</dt><dd>{c.starts_at ? dateTime(c.starts_at) : "开启即生效"} → {c.ends_at ? dateTime(c.ends_at) : "直到手动关闭"}</dd>
        <dt>规则</dt><dd>{c.new_customers_only ? "仅限新客户" : "所有客户"} · {c.include_renewals ? "新购与续费" : "仅新购"} · 支付时限 {c.hold_minutes} 分钟 · {c.show_countdown ? "显示倒计时" : "不显示倒计时"}</dd>
        <dt>订单</dt><dd className="num">已使用 {c.orders.total} 笔 · 已付款 {c.orders.paid} 笔</dd>
      </dl>
      {manage && (
        <div className="row wrap">
          {c.archived_at ? <Button size="sm" onClick={onRestore}>恢复</Button> : <>
            <Button size="sm" variant={c.enabled ? "secondary" : "primary"} onClick={onToggle} disabled={!c.enabled && c.items.length === 0}>{c.enabled ? "关闭活动" : "开启活动"}</Button>
            <Button size="sm" onClick={onEdit}>编辑</Button>
          </>}
          <Button size="sm" variant="ghost" onClick={onDuplicate}>复制</Button>
          {!c.archived_at && !c.can_delete && <Button size="sm" variant="ghost" onClick={onArchive}>归档</Button>}
          {c.can_delete && <Button size="sm" variant="danger" onClick={onDelete}>删除</Button>}
        </div>
      )}
    </div>
  );
}
