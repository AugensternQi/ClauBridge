import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { IMegaphone, IServer } from "../../components/icons";
import { Button, Callout, ConfirmDialog, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, SimTag, StatusBadge, errMsg, useToast } from "../../components/ui";
import { useConfig } from "../../components/brand";
import { Countdown } from "../../components/pricing";
import { type Category, type Promo, type PublicPlan, periodUnit, useCountdown } from "../../lib/pricing";
import { api, del, patch, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, fromLocalInput, relative, toLocalInput, yuan, yuanToCents } from "../../lib/format";
import { ANN_LEVEL, NODE_STATUS } from "../../lib/labels";
import type { Announcement } from "../../lib/types";

/* ------------------------------------------------------------------ Plans */
export type PlanState = "draft" | "published" | "unpublished" | "archived";
export type AdminPlan = Omit<PublicPlan, "quote" | "compare"> & {
  is_active: boolean; is_draft: boolean; fulfillment: "standard" | "manual"; sort_order: number; active_subscriptions: number;
  state: PlanState; archived_at: string | null; can_delete: boolean;
  usage: { orders: number; subscriptions: number; active_subscriptions: number; campaigns: number };
};
const PLAN_STATE: Record<PlanState, [string, string]> = {
  draft: ["草稿", ""], published: ["已上架", "green"], unpublished: ["已下架", "amber"], archived: ["已归档", ""],
};
type PlanAction = "publish" | "unpublish" | "archive" | "restore" | "to_draft" | "delete";
type AdminCategory = Category & { plan_count: number };
type Availability = "draft" | "available" | "off";
const AVAILABILITY: Record<Availability, [string, string, string]> = {
  draft: ["草稿", "", "内部草稿：不在官网展示，不可购买"],
  available: ["立即上架", "green", "官网展示并可下单（仍受「开放购买」总开关限制）"],
  off: ["已下架", "", "不展示、不可购买；已有订阅不受影响"],
};
export const FULFILLMENT: Record<string, string> = { standard: "按系统设置开通", manual: "人工交付" };
const emptyPlan = { code: "", name: "", tagline: "", period_months: "1", price: "", intro: "", features: "", availability: "draft" as Availability, is_featured: false, sort_order: "0", category_id: "", fulfillment: "standard", description: "" };
const toCents = yuanToCents;

export function Plans() {
  const { can } = useAuth();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-plans"], queryFn: () => api<{ items: AdminPlan[] }>("/api/admin/plans") });
  const cats = useQuery({ queryKey: ["admin-categories"], queryFn: () => api<{ items: AdminCategory[] }>("/api/admin/categories") });
  const [edit, setEdit] = useState<AdminPlan | null | "new">(null);
  const [showArchived, setShowArchived] = useState(false);
  const [f, setF] = useState(emptyPlan);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [act, setAct] = useState<{ plan: AdminPlan; action: PlanAction } | null>(null);
  const runAction = async () => {
    if (!act) return;
    const { plan, action } = act;
    if (action === "delete") await del(`/api/admin/plans/${plan.id}`);
    else await post(`/api/admin/plans/${plan.id}/lifecycle`, { action, confirm: true });
    toast({ publish: "已上架", unpublish: "已下架", archive: "已归档", restore: "已恢复（当前为下架状态）", to_draft: "已改回草稿", delete: "产品已删除" }[action]);
    q.refetch(); cats.refetch();
  };
  const open = (p: AdminPlan | "new") => {
    setErr("");
    setF(p === "new" ? emptyPlan : { code: p.code, name: p.name, tagline: p.tagline ?? "", period_months: String(p.period_months), price: (p.price_cents / 100).toString(), intro: p.intro_price_cents != null ? (p.intro_price_cents / 100).toString() : "", features: p.features.join("\n"), availability: "draft" as Availability, is_featured: p.is_featured, sort_order: String(p.sort_order), category_id: p.category ? String(p.category.id) : "", fulfillment: p.fulfillment, description: p.description ?? "" });
    setEdit(p);
  };
  const save = async () => {
    const price_cents = toCents(f.price);
    if (!price_cents || price_cents <= 0) { setErr("请输入有效价格"); return; }
    const intro_price_cents = f.intro.trim() ? toCents(f.intro) : null;
    if (intro_price_cents !== null && (!intro_price_cents || intro_price_cents >= price_cents)) { setErr("首期优惠价需大于 0 且低于常规价格；留空表示不设首期优惠"); return; }
    const body = { name: f.name, tagline: f.tagline || null, price_cents, intro_price_cents, features: f.features.split("\n").map((s) => s.trim()).filter(Boolean),
      is_featured: f.is_featured, sort_order: Number(f.sort_order) || 0,
      category_id: f.category_id ? Number(f.category_id) : null, fulfillment: f.fulfillment, description: f.description.trim() || null };
    setBusy(true); setErr("");
    try {
      if (edit === "new") await post("/api/admin/plans", { ...body, code: f.code, period_months: Number(f.period_months), is_active: f.availability === "available", is_draft: f.availability === "draft" });
      else if (edit) await patch(`/api/admin/plans/${edit.id}`, body);
      toast("产品已保存"); setEdit(null); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title="产品与定价" desc="修改价格只影响新订单；已创建的订单按下单时锁定的价格结算。官网与客户中心实时读取这里的配置。促销价格在「促销活动」中设置。"
        actions={can("plans.manage") && <Button variant="primary" onClick={() => open("new")}>新建产品</Button>} />
      {q.isLoading && <div className="card"><LoadingBlock /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} /></div>}
      {q.data && cats.data && [...cats.data.items.map((c) => ({ c, plans: q.data!.items.filter((p) => p.category?.id === c.id) })),
        { c: null, plans: q.data.items.filter((p) => !p.category) }].filter((g) => g.c || g.plans.length).map((g) => (
        <section key={g.c?.id ?? "none"} style={{ marginBottom: 28 }}>
          <div className="row between wrap" style={{ margin: "4px 0 14px" }}>
            <div className="row" style={{ ["--gap" as any]: "10px" }}>
              <h3 style={{ fontSize: 16 }}>{g.c?.name ?? "未分类"}</h3>
              {g.c && <span className="mono tiny muted">{g.c.code}</span>}
              {g.c && !g.c.is_visible && <span className="badge">已隐藏</span>}
            </div>
            {g.c?.description && <span className="small muted">{g.c.description}</span>}
          </div>
          {g.plans.length === 0 && <div className="card pad small muted">该分类下暂无产品。</div>}
          <div className="grid c2">
            {g.plans.map((p) => {
              const [label, tone] = PLAN_STATE[p.state];
              if (p.state === "archived" && !showArchived) return null;
              return (
                <div key={p.id} className="card pad stack" style={{ ["--gap" as any]: "12px", opacity: p.state === "published" ? 1 : 0.8 }}>
                  <div className="row between">
                    <div className="row" style={{ ["--gap" as any]: "8px" }}><strong style={{ fontSize: 17 }}>{p.name}</strong><span className="mono tiny muted">{p.code}</span></div>
                    <div className="row" style={{ ["--gap" as any]: "6px" }}>{p.is_featured && <span className="badge accent">推荐</span>}<span className={`badge ${tone}`}>{label}</span></div>
                  </div>
                  <div className="serif num" style={{ fontSize: 30 }}>{yuan(p.price_cents)}<span className="small muted" style={{ fontFamily: "var(--font-sans)" }}> / {periodUnit(p.period_months)}（常规 / 续费价）</span></div>
                  {p.intro_price_cents != null
                    ? <div className="small"><span className="badge">新用户首{periodUnit(p.period_months)}</span> <span className="num">{yuan(p.intro_price_cents)}</span><span className="muted">，之后每{periodUnit(p.period_months)} {yuan(p.price_cents)}</span></div>
                    : <div className="small muted">无首期优惠</div>}
                  <div className="small muted">折合 {yuan(p.monthly_equivalent_cents, { decimals: true })}/月 · {FULFILLMENT[p.fulfillment]} · {p.active_subscriptions} 个生效订阅 · {p.usage.orders} 笔订单</div>
                  {p.description && <p className="small subtle" style={{ lineHeight: 1.7 }}>{p.description}</p>}
                  {p.features.length > 0 && <ul className="small subtle" style={{ margin: 0, paddingLeft: 18 }}>{p.features.map((x) => <li key={x}>{x}</li>)}</ul>}
                  {can("plans.manage") && <PlanActions plan={p} onEdit={() => open(p)} onAction={(action) => setAct({ plan: p, action })} />}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {q.data && q.data.items.some((p) => p.state === "archived") && (
        <label className="check small" style={{ marginBottom: 20 }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
          显示已归档产品（{q.data.items.filter((p) => p.state === "archived").length} 个）</label>
      )}
      {act && <ConfirmDialog open onClose={() => setAct(null)} onConfirm={runAction} danger={["unpublish", "archive", "delete"].includes(act.action)}
        title={`${PLAN_ACTION_LABEL[act.action]}「${act.plan.name}」`} confirmText={PLAN_ACTION_LABEL[act.action]}
        body={planActionBody(act.plan, act.action)} />}
      <Categories items={cats.data?.items ?? []} onChange={() => { cats.refetch(); q.refetch(); }} />
      <Modal wide open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "新建产品" : "编辑产品"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>取消</Button><Button variant="primary" loading={busy} onClick={save}>保存</Button></>}>
        <div className="stack">
          <div className="grid c2">
            <Field label="代码" hint="小写字母、数字、- 或 _，创建后不可修改"><input className="input" value={f.code} disabled={edit !== "new"} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
            <Field label="名称"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} /></Field>
            <Field label="周期（月）" hint="创建后不可修改"><input className="input" type="number" min={1} max={36} value={f.period_months} disabled={edit !== "new"} onChange={(e) => setF({ ...f, period_months: e.target.value })} /></Field>
            <Field label="常规价格（元）" hint="每次续费及老用户购买的价格"><input className="input" type="text" inputMode="decimal" autoComplete="off" placeholder="例如 699" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
            <Field label="新用户首期价（元，可选）" hint="仅首次付款的新用户第一个周期适用；留空表示不设"><input className="input" type="text" inputMode="decimal" autoComplete="off" placeholder="例如 599" value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} /></Field>
          </div>
          <div className={`grid ${edit === "new" ? "c3" : "c2"}`}>
            {edit === "new" && <Field label="创建后状态" hint={AVAILABILITY[f.availability][2]}>
              <select className="select" value={f.availability} onChange={(e) => setF({ ...f, availability: e.target.value as Availability })}>
                {(["draft", "available"] as Availability[]).map((k) => <option key={k} value={k}>{AVAILABILITY[k][0]}</option>)}
              </select>
            </Field>}
            <Field label="产品分类">
              <select className="select" value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}>
                <option value="">未分类</option>
                {(cats.data?.items ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="交付方式" hint={f.fulfillment === "manual" ? "付款后由员工交付并录入接入信息" : "跟随系统的开通方式"}>
              <select className="select" value={f.fulfillment} onChange={(e) => setF({ ...f, fulfillment: e.target.value })}>
                <option value="standard">{FULFILLMENT.standard}</option><option value="manual">{FULFILLMENT.manual}</option>
              </select>
            </Field>
          </div>
          <Field label="副标题"><input className="input" value={f.tagline} onChange={(e) => setF({ ...f, tagline: e.target.value })} maxLength={160} /></Field>
          <Field label="产品描述（可选）" hint="展示在产品卡片上，最多 2000 字。请只写已核实、能兑现的内容。"><textarea className="textarea" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={2000} /></Field>
          <Field label="权益说明" hint="每行一条，最多 12 条。请只写能兑现的内容。"><textarea className="textarea" value={f.features} onChange={(e) => setF({ ...f, features: e.target.value })} /></Field>
          <div className="row wrap" style={{ ["--gap" as any]: "20px" }}>
            <label className="check"><input type="checkbox" checked={f.is_featured} onChange={(e) => setF({ ...f, is_featured: e.target.checked })} />标记为推荐</label>
            <label className="row small">排序 <input className="input sm" style={{ width: 80 }} type="number" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: e.target.value })} /></label>
          </div>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
    </>
  );
}

const PLAN_ACTION_LABEL: Record<PlanAction, string> = { publish: "上架", unpublish: "下架", archive: "归档", restore: "恢复", to_draft: "改回草稿", delete: "永久删除" };

function planActionBody(p: AdminPlan, a: PlanAction) {
  const subs = p.active_subscriptions;
  const subsNote = subs > 0 && <Callout tone="warn" title={`该产品有 ${subs} 个生效中的订阅`}>这些订阅照常有效至到期，不会被取消或退款；但客户将无法再购买或续费此产品。</Callout>;
  switch (a) {
    case "publish": return <>上架后官网与客户中心将展示此产品，客户可下单（仍受「开放购买」总开关限制）。请确认价格、描述与权益均已核实。</>;
    case "unpublish": return <div className="stack" style={{ ["--gap" as any]: "10px" }}><span>下架后官网不再展示，新订单与续费都将被拒绝。历史订单与订阅记录全部保留，可随时重新上架。</span>{subsNote}</div>;
    case "archive": return <div className="stack" style={{ ["--gap" as any]: "10px" }}><span>归档会下架并从默认列表中隐藏此产品，用于不再销售但有历史记录的产品。历史订单与订阅全部保留，可随时恢复。</span>{subsNote}</div>;
    case "restore": return <>恢复后产品回到「已下架」状态，需要再手动上架才会对客户可见。</>;
    case "to_draft": return <>改回草稿后产品仅内部可见。只有从未产生订单或订阅的产品可以改回草稿。</>;
    case "delete": return <Callout tone="danger" title="此操作不可撤销">将永久删除该产品。只有从未产生订单、订阅且未被促销活动引用的产品可以删除。</Callout>;
  }
}

/** Explicit lifecycle buttons for one product card; which ones appear depends on its state and usage. */
function PlanActions({ plan: p, onEdit, onAction }: { plan: AdminPlan; onEdit: () => void; onAction: (a: PlanAction) => void }) {
  const used = p.usage.orders + p.usage.subscriptions > 0;
  return (
    <div className="row wrap" style={{ ["--gap" as any]: "6px" }}>
      {p.state !== "archived" && <Button size="sm" onClick={onEdit}>编辑</Button>}
      {p.state === "draft" && <Button size="sm" variant="primary" onClick={() => onAction("publish")}>上架</Button>}
      {p.state === "published" && <Button size="sm" onClick={() => onAction("unpublish")}>下架</Button>}
      {p.state === "unpublished" && <Button size="sm" variant="primary" onClick={() => onAction("publish")}>重新上架</Button>}
      {(p.state === "unpublished" || p.state === "published") && !used && <Button size="sm" variant="ghost" onClick={() => onAction("to_draft")}>改回草稿</Button>}
      {p.state !== "archived" && p.state !== "draft" && used && <Button size="sm" variant="ghost" onClick={() => onAction("archive")}>归档</Button>}
      {p.state === "archived" && <Button size="sm" onClick={() => onAction("restore")}>恢复</Button>}
      {p.can_delete && p.state !== "published" && <Button size="sm" variant="danger" onClick={() => onAction("delete")}>删除</Button>}
    </div>
  );
}

/* ------------------------------------------------------------------ Categories */
function Categories({ items, onChange }: { items: AdminCategory[]; onChange: () => void }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can("plans.manage");
  const [edit, setEdit] = useState<AdminCategory | "new" | null>(null);
  const [f, setF] = useState({ code: "", name: "", description: "", is_visible: true, sort_order: "0" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const open = (c: AdminCategory | "new") => {
    setErr("");
    setF(c === "new" ? { code: "", name: "", description: "", is_visible: true, sort_order: "0" }
      : { code: c.code, name: c.name, description: c.description ?? "", is_visible: c.is_visible, sort_order: String(c.sort_order) });
    setEdit(c);
  };
  const save = async () => {
    const body = { name: f.name, description: f.description.trim() || null, is_visible: f.is_visible, sort_order: Number(f.sort_order) || 0 };
    setBusy(true); setErr("");
    try {
      if (edit === "new") await post("/api/admin/categories", { ...body, code: f.code });
      else if (edit) await patch(`/api/admin/categories/${edit.id}`, body);
      toast("分类已保存"); setEdit(null); onChange();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <div className="card">
      <div className="card-head"><h3>产品分类</h3>{manage && <Button size="sm" onClick={() => open("new")}>新建分类</Button>}</div>
      <div className="table-wrap"><table className="table">
        <thead><tr><th>分类</th><th>说明</th><th>官网</th><th className="right">产品数</th>{manage && <th className="right">操作</th>}</tr></thead>
        <tbody>{items.length === 0 ? <tr><td colSpan={5} className="muted small">暂无分类</td></tr> : items.map((c) => (
          <tr key={c.id}>
            <td><strong>{c.name}</strong><div className="mono tiny muted">{c.code}</div></td>
            <td className="small subtle">{c.description ?? "—"}</td>
            <td><span className={`badge ${c.is_visible ? "green" : ""}`}>{c.is_visible ? "展示" : "隐藏"}</span></td>
            <td className="right num">{c.plan_count}</td>
            {manage && <td className="right"><Button size="sm" variant="ghost" onClick={() => open(c)}>编辑</Button>
              {c.plan_count === 0 && <Button size="sm" variant="ghost" onClick={async () => { try { await del(`/api/admin/categories/${c.id}`); toast("分类已删除"); onChange(); } catch (e) { toast(errMsg(e), "error"); } }}>删除</Button>}</td>}
          </tr>
        ))}</tbody>
      </table></div>
      <Modal open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "新建分类" : "编辑分类"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>取消</Button><Button variant="primary" loading={busy} onClick={save}>保存</Button></>}>
        <div className="stack">
          <div className="grid c2">
            <Field label="代码" hint="小写字母、数字、- 或 _，创建后不可修改"><input className="input" value={f.code} disabled={edit !== "new"} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
            <Field label="名称"><input className="input" value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          </div>
          <Field label="说明（可选）"><input className="input" value={f.description} maxLength={400} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
          <div className="row wrap" style={{ ["--gap" as any]: "20px" }}>
            <label className="check"><input type="checkbox" checked={f.is_visible} onChange={(e) => setF({ ...f, is_visible: e.target.checked })} />在官网展示（隐藏后该分类下的产品不展示、不可购买）</label>
            <label className="row small">排序 <input className="input sm" style={{ width: 80 }} type="number" value={f.sort_order} onChange={(e) => setF({ ...f, sort_order: e.target.value })} /></label>
          </div>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ Launch promotion */
type PromoSettings = { launch_at: string | null; launch_promo_enabled: boolean; launch_promo_plan_code: string;
  launch_promo_price_cents: number; launch_promo_minutes: number; launch_promo_hold_minutes: number };
type PromoResp = { settings: PromoSettings; state: Promo; server_time: string; plan: AdminPlan | null;
  paid_orders_by_price_type: { launch_promo: number; intro: number; regular: number } };

const PROMO_STATUS: Record<string, [string, string]> = {
  not_scheduled: ["未安排上线", ""], scheduled: ["已安排", "amber"], active: ["优惠进行中", "accent"],
  ended: ["优惠已结束", "green"], disabled: ["已停用", ""],
};


export function LaunchPromotion({ plans }: { plans: AdminPlan[] }) {
  const { can } = useAuth();
  const toast = useToast();
  const cfg = useConfig();
  const manage = can("plans.manage");
  const q = useQuery({ queryKey: ["admin-promotion"], queryFn: () => api<PromoResp>("/api/admin/promotion"), refetchInterval: 30_000 });
  const st = q.data?.state;
  const target = st?.status === "active" ? st.ends_at : st?.status === "scheduled" ? st.starts_at : null;
  const left = useCountdown(target, q.data?.server_time, () => q.refetch());
  const [launchOpen, setLaunchOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [f, setF] = useState({ at: "", price: "", minutes: "", hold: "", plan: "", enabled: true });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  if (q.isLoading) return <div className="card"><LoadingBlock rows={3} /></div>;
  if (q.isError || !q.data || !st) return <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const s = q.data.settings;
  const plan = q.data.plan;
  const [label, tone] = PROMO_STATUS[st.status] ?? [st.status, ""];
  const launched = st.status === "active" || st.status === "ended";

  const openEdit = () => {
    setErr("");
    setF({ at: toLocalInput(s.launch_at), price: String(s.launch_promo_price_cents / 100), minutes: String(s.launch_promo_minutes),
      hold: String(s.launch_promo_hold_minutes), plan: s.launch_promo_plan_code, enabled: s.launch_promo_enabled });
    setEditOpen(true);
  };
  const save = async () => {
    if (!(toCents(f.price) > 0)) { setErr("请输入有效的优惠价"); return; }
    setBusy(true); setErr("");
    try {
      await patch("/api/admin/promotion", {
        launch_at: f.at ? fromLocalInput(f.at) : null, launch_promo_price_cents: toCents(f.price),
        launch_promo_minutes: Number(f.minutes), launch_promo_hold_minutes: Number(f.hold),
        launch_promo_plan_code: f.plan, launch_promo_enabled: f.enabled,
      });
      toast("上线优惠已保存"); setEditOpen(false); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <div className="card-head">
        <h3>正式上线限时优惠<span className="small muted" style={{ fontWeight: 400 }}>（独立活动）</span></h3>
        <span className={`badge ${tone}`}>{label}</span>
      </div>
      <div className="card-body stack" style={{ ["--gap" as any]: "16px" }}>
        {st.status === "active" && <Countdown seconds={left} label="距离优惠结束" />}
        {st.status === "scheduled" && <Countdown seconds={left} label="距离正式上线" />}
        <dl className="kv" style={{ gridTemplateColumns: "112px minmax(0,1fr)" }}>
          <dt>上线时间</dt><dd>{s.launch_at ? dateTime(s.launch_at) : "尚未设置（不会自动开始）"}</dd>
          <dt>优惠窗口</dt><dd>上线后 {s.launch_promo_minutes} 分钟{st.ends_at && `，至 ${dateTime(st.ends_at)}`}</dd>
          <dt>适用</dt><dd>{plan ? `${plan.name}（${plan.code}）` : s.launch_promo_plan_code} · 仅新用户首个周期</dd>
          <dt>价格</dt><dd>
            <strong className="num">{yuan(s.launch_promo_price_cents)}</strong>
            {plan && <span className="muted"> · 原首期价 {plan.intro_price_cents != null ? yuan(plan.intro_price_cents) : "—"} · 常规 {yuan(plan.price_cents)}</span>}
          </dd>
          <dt>支付时限</dt><dd>优惠订单 {s.launch_promo_hold_minutes} 分钟内需完成支付</dd>
          <dt>已付款订单</dt><dd className="num">上线价 {q.data.paid_orders_by_price_type.launch_promo} · 首期价 {q.data.paid_orders_by_price_type.intro} · 常规价 {q.data.paid_orders_by_price_type.regular}<span className="tiny muted">（不含演示数据）</span></dd>
        </dl>
        {cfg.data && cfg.data.environment !== "production" && !launched && (
          <Callout>当前为 {cfg.data.environment} 环境。上线时间不会自动设置，开发、预览和测试环境不会自行开始倒计时。</Callout>
        )}
        {manage && (
          <div className="row wrap">
            {!launched && <Button variant="primary" onClick={() => setLaunchOpen(true)} disabled={!s.launch_promo_enabled}>立即正式上线</Button>}
            <Button onClick={openEdit}>{launched ? "查看 / 编辑设置" : "安排上线时间与优惠"}</Button>
            {s.launch_at && <Button variant="ghost" onClick={() => setClearOpen(true)}>清除上线时间</Button>}
          </div>
        )}
      </div>

      <ConfirmDialog open={launchOpen} onClose={() => setLaunchOpen(false)} title="确认正式上线？" confirmText="正式上线"
        body={`上线时间将记为现在，所有新用户可在接下来 ${s.launch_promo_minutes} 分钟内以 ${yuan(s.launch_promo_price_cents)} 购买首月。上线优惠只能开始一次，此操作会记录在审计日志中。`}
        onConfirm={async () => { await post("/api/admin/promotion/launch"); toast("已正式上线，限时优惠开始"); q.refetch(); }} />
      <ConfirmDialog open={clearOpen} onClose={() => setClearOpen(false)} danger confirmText="清除"
        title="清除上线时间？"
        body={launched ? "优惠已经开始过。清除后可以重新安排上线时间，这会让优惠再次开放，请确认这是你的本意（会记录在审计日志中）。" : "清除后优惠不会开始，直到重新设置上线时间。"}
        onConfirm={async () => { await patch("/api/admin/promotion", { launch_at: null }); toast("已清除上线时间"); q.refetch(); }} />
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="上线时间与限时优惠"
        footer={<><Button variant="ghost" onClick={() => setEditOpen(false)}>取消</Button><Button variant="primary" loading={busy} onClick={save}>保存</Button></>}>
        <div className="stack">
          <Field label="正式上线时间（北京时间）" hint="留空表示尚未安排。优惠窗口从这一刻开始计算，对所有用户统一。">
            <input className="input" type="datetime-local" value={f.at} onChange={(e) => setF({ ...f, at: e.target.value })} />
          </Field>
          <div className="grid c2">
            <Field label="优惠价（元）" hint="需低于该套餐的首期价"><input className="input" type="text" inputMode="decimal" autoComplete="off" placeholder="例如 499" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
            <Field label="适用套餐">
              <select className="select" value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}>
                {plans.map((p) => <option key={p.code} value={p.code}>{p.name}（{p.code}）</option>)}
              </select>
            </Field>
            <Field label="优惠时长（分钟）"><input className="input" type="number" min={5} max={10080} value={f.minutes} onChange={(e) => setF({ ...f, minutes: e.target.value })} /></Field>
            <Field label="优惠订单支付时限（分钟）"><input className="input" type="number" min={5} max={120} value={f.hold} onChange={(e) => setF({ ...f, hold: e.target.value })} /></Field>
          </div>
          <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />启用上线优惠</label>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ Nodes */
type AdminNode = { id: number; code: string; name: string; region: string; status: string; simulated: boolean; last_checked_at: string | null;
  latency_ms: number | null; public_note: string | null; uptime_7d: number | null; host: string | null; port: number | null; check_method: string;
  simulated_state: string; maintenance: boolean; capacity: number; accepting_new: boolean; load: number;
  retired_at: string | null; archived_at: string | null; services_total: number; can_delete: boolean };
type NodeAction = "unpublish" | "restore" | "archive" | "delete";
const NODE_ACTION: Record<NodeAction, string> = { unpublish: "退役", restore: "恢复", archive: "归档", delete: "永久删除" };

export function Nodes() {
  const { can } = useAuth();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-nodes"], queryFn: () => api<{ items: AdminNode[] }>("/api/admin/nodes"), refetchInterval: 60_000 });
  const [edit, setEdit] = useState<AdminNode | "new" | null>(null);
  const [f, setF] = useState<any>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [checks, setChecks] = useState<{ node: AdminNode; items: any[] } | null>(null);
  const [act, setAct] = useState<{ node: AdminNode; action: NodeAction } | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const manage = can("nodes.manage");
  const runAction = async () => {
    if (!act) return;
    if (act.action === "delete") await del(`/api/admin/nodes/${act.node.id}`);
    else await post(`/api/admin/nodes/${act.node.id}/lifecycle`, { action: act.action, confirm: true });
    toast({ unpublish: "节点已退役", restore: "节点已恢复（暂停分配，确认后可在编辑中开启）", archive: "节点已归档", delete: "节点已删除" }[act.action]);
    q.refetch();
  };
  const nodeBody = (n: AdminNode, a: NodeAction) => {
    if (a === "unpublish") return <div className="stack" style={{ ["--gap" as any]: "10px" }}>
      <span>退役后该节点不再分配新订阅、不参与健康检测，也不会显示在公开状态页。</span>
      {n.load > 0 && <Callout tone="warn" title={`该节点上还有 ${n.load} 个服务`}>退役不会自动迁移这些服务，请先安排迁移或确认这些服务可以继续使用当前节点。</Callout>}
    </div>;
    if (a === "archive") return <>归档后节点从默认列表中隐藏，历史服务记录全部保留，可随时恢复。</>;
    if (a === "restore") return <>恢复后节点重新参与健康检测与状态页展示；为安全起见仍保持「暂停分配」，确认无误后在编辑中开启。</>;
    return <Callout tone="danger" title="此操作不可撤销">将永久删除该节点及其检测记录。只有从未分配过服务的节点可以删除。</Callout>;
  };

  const open = (n: AdminNode | "new") => {
    setErr("");
    setF(n === "new" ? { code: "", name: "", region: "", host: "", port: "", check_method: "simulated", capacity: "200", public_note: "" }
      : { name: n.name, region: n.region, host: n.host ?? "", port: n.port ?? "", check_method: n.check_method, capacity: String(n.capacity), public_note: n.public_note ?? "" });
    setEdit(n);
  };
  const save = async () => {
    const body: any = { name: f.name, region: f.region, host: f.host || null, port: f.port ? Number(f.port) : null, check_method: f.check_method, capacity: Number(f.capacity), public_note: f.public_note || null };
    if (body.check_method === "tcp" && (!body.host || !body.port)) { setErr("TCP 检测需要填写主机与端口"); return; }
    setBusy(true); setErr("");
    try {
      if (edit === "new") await post("/api/admin/nodes", { ...body, code: f.code });
      else if (edit) await patch(`/api/admin/nodes/${edit.id}`, body);
      toast("节点已保存"); setEdit(null); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const quick = async (n: AdminNode, body: object, ok: string) => {
    try { await patch(`/api/admin/nodes/${n.id}`, body); toast(ok); q.refetch(); } catch (e) { toast(errMsg(e), "error"); }
  };
  const check = async (n: AdminNode) => {
    try { const r = await post<{ check: { ok: boolean; latency_ms: number | null; error: string | null } }>(`/api/admin/nodes/${n.id}/check`); toast(r.check.ok ? `检测通过${r.check.latency_ms !== null ? ` · ${r.check.latency_ms} ms` : ""}` : `检测失败：${r.check.error ?? "不可用"}`, r.check.ok ? "ok" : "error"); q.refetch(); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  const history = async (n: AdminNode) => {
    const r = await api<{ items: any[] }>(`/api/admin/nodes/${n.id}/checks`);
    setChecks({ node: n, items: r.items });
  };

  return (
    <>
      <PageHead title="节点与健康" desc="节点每 5 分钟自动检测一次。TCP 节点为真实连通性检测；模拟节点的状态由你设定，用于演练故障流程。"
        actions={manage && <Button variant="primary" onClick={() => open("new")}>新增节点</Button>} />
      {q.isLoading && <div className="card"><LoadingBlock /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} /></div>}
      {q.data && (q.data.items.length === 0 ? <div className="card"><Empty title="还没有节点" icon={<IServer size={20} />}>新增节点后，新订阅会自动分配到负载较低的节点。</Empty></div> : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>节点</th><th>状态</th><th>检测</th><th>负载</th><th>7 日可用率</th><th>最近检测</th>{manage && <th className="right">操作</th>}</tr></thead>
              <tbody>
                {q.data.items.filter((n) => showArchived || !n.archived_at).map((n) => (
                  <tr key={n.id} style={{ opacity: n.retired_at ? 0.7 : 1 }}>
                    <td><div className="row nowrap" style={{ ["--gap" as any]: "8px" }}><strong>{n.name}</strong>{n.simulated && <SimTag />}</div><div className="tiny muted">{n.region} · <span className="mono">{n.code}</span>{!n.accepting_new && !n.retired_at && " · 暂停分配"}</div></td>
                    <td>{n.archived_at ? <span className="badge">已归档</span> : n.retired_at ? <span className="badge amber">已退役</span> : <StatusBadge map={NODE_STATUS} value={n.status} />}</td>
                    <td className="small">{n.check_method === "tcp" ? <>TCP<div className="tiny muted mono">{n.host}:{n.port}</div></> : <>模拟<div className="tiny muted">设定：{NODE_STATUS[n.simulated_state]?.[0]}</div></>}</td>
                    <td style={{ minWidth: 110 }}><div className="small num">{n.load} / {n.capacity}</div><div className={`progress ${n.load / n.capacity > 0.85 ? "red" : n.load / n.capacity > 0.6 ? "amber" : "green"}`} style={{ marginTop: 4 }}><span style={{ width: `${Math.min(100, (n.load / n.capacity) * 100)}%` }} /></div></td>
                    <td className="num small">{n.uptime_7d !== null ? `${n.uptime_7d}%` : "—"}</td>
                    <td className="small muted nowrap">{n.last_checked_at ? relative(n.last_checked_at) : "—"}{n.latency_ms !== null && <div className="tiny">{n.latency_ms} ms</div>}</td>
                    {manage && (
                      <td className="right">
                        <div className="row" style={{ justifyContent: "flex-end", ["--gap" as any]: "4px", flexWrap: "wrap" }}>
                          {!n.retired_at && <>
                            <Button size="sm" variant="ghost" onClick={() => check(n)}>检测</Button>
                            <Button size="sm" variant="ghost" onClick={() => quick(n, { maintenance: !n.maintenance }, n.maintenance ? "已结束维护" : "已进入维护")}>{n.maintenance ? "结束维护" : "维护"}</Button>
                            <Button size="sm" variant="ghost" onClick={() => open(n)}>编辑</Button>
                            <Button size="sm" variant="ghost" onClick={() => setAct({ node: n, action: "unpublish" })}>退役</Button>
                          </>}
                          <Button size="sm" variant="ghost" onClick={() => history(n)}>记录</Button>
                          {n.retired_at && <Button size="sm" variant="ghost" onClick={() => setAct({ node: n, action: "restore" })}>恢复</Button>}
                          {n.retired_at && !n.archived_at && <Button size="sm" variant="ghost" onClick={() => setAct({ node: n, action: "archive" })}>归档</Button>}
                          {n.can_delete && <Button size="sm" variant="danger" onClick={() => setAct({ node: n, action: "delete" })}>删除</Button>}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {q.data?.items.some((n) => n.archived_at) && <label className="check small" style={{ marginTop: 14 }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />显示已归档节点</label>}
      {act && <ConfirmDialog open onClose={() => setAct(null)} onConfirm={runAction} danger={act.action !== "restore"}
        title={`${NODE_ACTION[act.action]}节点「${act.node.name}」`} confirmText={NODE_ACTION[act.action]} body={nodeBody(act.node, act.action)} />}
      <Modal wide open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "新增节点" : "编辑节点"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>取消</Button><Button variant="primary" loading={busy} onClick={save}>保存</Button></>}>
        <div className="stack">
          <div className="grid c2">
            {edit === "new" && <Field label="代码" hint="例如 hk-02"><input className="input" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>}
            <Field label="名称"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="地区"><input className="input" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })} /></Field>
            <Field label="容量"><input className="input" type="number" min={1} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
            <Field label="检测方式">
              <select className="select" value={f.check_method} onChange={(e) => setF({ ...f, check_method: e.target.value })}><option value="simulated">模拟</option><option value="tcp">TCP 连通性检测</option></select>
            </Field>
            {f.check_method === "tcp" && <>
              <Field label="主机"><input className="input" value={f.host} onChange={(e) => setF({ ...f, host: e.target.value })} /></Field>
              <Field label="端口"><input className="input" type="number" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value })} /></Field>
            </>}
          </div>
          <Field label="公开备注（显示在状态页）"><input className="input" value={f.public_note} onChange={(e) => setF({ ...f, public_note: e.target.value })} maxLength={200} /></Field>
          {edit && edit !== "new" && (
            <div className="stack" style={{ ["--gap" as any]: "10px" }}>
              <hr className="divider" />
              {edit.check_method === "simulated" && (
                <Field label="模拟状态" hint="用于演练：切换后立即生效并写入检测记录">
                  <div className="segmented">
                    {(["online", "degraded", "offline"] as const).map((s) => <button key={s} type="button" aria-pressed={edit.simulated_state === s} onClick={async () => { await quick(edit, { simulated_state: s }, "模拟状态已更新"); setEdit({ ...edit, simulated_state: s }); }}>{NODE_STATUS[s][0]}</button>)}
                  </div>
                </Field>
              )}
              <label className="check"><input type="checkbox" checked={edit.accepting_new} onChange={async (e) => { await quick(edit, { accepting_new: e.target.checked }, "已更新"); setEdit({ ...edit, accepting_new: e.target.checked }); }} />允许分配新订阅</label>
            </div>
          )}
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
      <Modal wide open={!!checks} onClose={() => setChecks(null)} title={`${checks?.node.name ?? ""} · 检测记录`}>
        <div className="table-wrap" style={{ maxHeight: 420, overflow: "auto" }}>
          <table className="table"><thead><tr><th>时间</th><th>结果</th><th>延迟</th><th>说明</th></tr></thead><tbody>
            {checks?.items.map((c) => <tr key={c.id}><td className="small nowrap">{dateTime(c.created_at)}</td><td><StatusBadge map={NODE_STATUS} value={c.status} /></td><td className="small num">{c.latency_ms !== null ? `${c.latency_ms} ms` : "—"}</td><td className="small muted">{c.error ?? (c.method === "simulated" ? "模拟检测" : "")}</td></tr>)}
          </tbody></table>
        </div>
      </Modal>
    </>
  );
}

/* ------------------------------------------------------------------ Announcements */
const ANN_STATE: Record<string, [string, string]> = {
  draft: ["草稿", "outline"], scheduled: ["定时发布", "amber"], live: ["展示中", "green"], expired: ["已过期", ""],
};
const emptyAnn = { title: "", body: "", level: "info", is_published: true, show_on_status_page: true, notify_customers: false, starts: "", ends: "" };

export function Announcements() {
  const { can } = useAuth();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-anns"], queryFn: () => api<{ items: Announcement[] }>("/api/admin/announcements") });
  const [edit, setEdit] = useState<Announcement | "new" | null>(null);
  const [f, setF] = useState(emptyAnn);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState<Announcement | null>(null);
  const [withdrawing, setWithdrawing] = useState<Announcement | null>(null);
  const manage = can("announcements.manage");
  const openForm = (a: Announcement | "new") => {
    setErr("");
    setF(a === "new" ? emptyAnn : { title: a.title, body: a.body, level: a.level, is_published: a.is_published, show_on_status_page: a.show_on_status_page,
      notify_customers: false, starts: toLocalInput(a.starts_at), ends: toLocalInput(a.ends_at) });
    setEdit(a);
  };
  const future = !!f.starts && new Date(fromLocalInput(f.starts)!).getTime() > Date.now();
  const save = async () => {
    if (f.starts && f.ends && f.ends <= f.starts) { setErr("结束时间必须晚于开始时间"); return; }
    const body = { title: f.title, body: f.body, level: f.level, is_published: f.is_published, show_on_status_page: f.show_on_status_page,
      notify_customers: f.notify_customers, starts_at: fromLocalInput(f.starts), ends_at: fromLocalInput(f.ends) };
    setBusy(true); setErr("");
    try {
      const r = edit === "new" ? await post<{ notified: number }>("/api/admin/announcements", body)
        : await patch<{ notified: number }>(`/api/admin/announcements/${(edit as Announcement).id}`, body);
      toast(r.notified ? `已保存，并通知 ${r.notified} 位客户` : f.is_published && future ? `已保存，将于 ${f.starts.replace("T", " ")} 发布` : "已保存");
      setEdit(null); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const update = async (a: Announcement, body: object, ok: string) => {
    try { const r = await patch<{ notified: number }>(`/api/admin/announcements/${a.id}`, body); toast(r.notified ? `${ok}，已通知 ${r.notified} 位客户` : ok); q.refetch(); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  return (
    <>
      <PageHead title="公告" desc="发布维护与故障公告，可设置定时发布与自动过期。可同步到状态页，并通知所有有效订阅客户（维护与故障类同时发送邮件）。"
        actions={manage && <Button variant="primary" onClick={() => openForm("new")}>发布公告</Button>} />
      <div className="card">
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="暂无公告" icon={<IMegaphone size={20} />} /> : q.data.items.map((a, i) => {
          const st = a.state ?? (a.is_published ? "live" : "draft");
          return (
            <div key={a.id} style={{ padding: "18px 22px", borderTop: i ? "1px solid var(--line)" : 0, opacity: st === "expired" ? 0.7 : 1 }}>
              <div className="row between wrap">
                <div className="row wrap" style={{ ["--gap" as any]: "8px" }}>
                  <StatusBadge map={ANN_LEVEL} value={a.level} />
                  <strong>{a.title}</strong>
                  <span className={`badge ${ANN_STATE[st][1]}`}>{ANN_STATE[st][0]}</span>
                  {a.resolved_at && <span className="badge green">已恢复</span>}
                  {a.notified_at ? <span className="badge">已通知客户</span> : a.notify_on_publish && a.is_published && <span className="badge outline">发布时通知客户</span>}
                </div>
                <span className="tiny muted">{dateTime(a.created_at)}</span>
              </div>
              <p className="small subtle" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{a.body}</p>
              {(a.starts_at || a.ends_at) && <div className="tiny muted" style={{ marginTop: 6 }}>
                展示时间：{a.starts_at ? dateTime(a.starts_at) : "发布即展示"} → {a.ends_at ? dateTime(a.ends_at) : "不自动结束"}</div>}
              {manage && (
                <div className="row wrap" style={{ marginTop: 10, ["--gap" as any]: "6px" }}>
                  <Button size="sm" variant="ghost" onClick={() => openForm(a)}>编辑</Button>
                  {a.is_published ? <Button size="sm" variant="ghost" onClick={() => setWithdrawing(a)}>撤回</Button>
                    : <Button size="sm" variant="ghost" onClick={() => update(a, { is_published: true }, "已发布")}>发布</Button>}
                  {a.level !== "info" && !a.resolved_at && <Button size="sm" variant="ghost" onClick={() => update(a, { resolved: true }, "已标记为恢复")}>标记已恢复</Button>}
                  {st === "live" && !a.notified_at && <Button size="sm" variant="ghost" onClick={() => update(a, { notify_customers: true }, "已发送通知")}>通知客户</Button>}
                  <Button size="sm" variant="danger" onClick={() => setRemoving(a)}>删除</Button>
                </div>
              )}
            </div>
          );
        }))}
      </div>
      <ConfirmDialog open={!!withdrawing} onClose={() => setWithdrawing(null)} title="撤回公告？" confirmText="撤回"
        body={withdrawing && `「${withdrawing.title}」将立即从状态页与客户中心移除，并转为草稿；尚未发出的定时通知也会取消。之后可再次发布。已发送的通知无法收回。`}
        onConfirm={async () => { await patch(`/api/admin/announcements/${withdrawing!.id}`, { is_published: false }); toast("已撤回"); q.refetch(); }} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} danger title="删除公告？" confirmText="永久删除"
        body={removing && `将永久删除「${removing.title}」，此操作不可撤销。公告全文会保留在审计日志中；已发送给客户的通知不受影响。`}
        onConfirm={async () => { await del(`/api/admin/announcements/${removing!.id}`); toast("公告已删除"); q.refetch(); }} />
      <Modal wide open={edit !== null} onClose={() => setEdit(null)} title={edit === "new" ? "发布公告" : "编辑公告"}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>取消</Button><Button variant="primary" loading={busy} disabled={f.title.trim().length < 2 || f.body.trim().length < 2} onClick={save}>
          {!f.is_published ? "保存草稿" : future ? "定时发布" : edit === "new" ? "发布" : "保存"}</Button></>}>
        <div className="stack">
          <Field label="类型">
            <div className="segmented">{Object.entries(ANN_LEVEL).map(([k, [l]]) => <button key={k} type="button" aria-pressed={f.level === k} onClick={() => setF({ ...f, level: k })}>{l}</button>)}</div>
          </Field>
          <Field label="标题"><input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} /></Field>
          <Field label="内容"><textarea className="textarea" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={5000} /></Field>
          <div className="grid c2">
            <Field label="开始展示（北京时间，可选）" hint="留空表示发布后立即展示；填写将来时间即为定时发布"><input className="input" type="datetime-local" value={f.starts} onChange={(e) => setF({ ...f, starts: e.target.value })} /></Field>
            <Field label="结束展示（北京时间，可选）" hint="到点后自动从状态页与客户中心下线"><input className="input" type="datetime-local" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} /></Field>
          </div>
          <div className="row wrap" style={{ ["--gap" as any]: "18px" }}>
            <label className="check"><input type="checkbox" checked={f.is_published} onChange={(e) => setF({ ...f, is_published: e.target.checked })} />{future ? "到开始时间自动发布" : "发布"}</label>
            <label className="check"><input type="checkbox" checked={f.show_on_status_page} onChange={(e) => setF({ ...f, show_on_status_page: e.target.checked })} />显示在状态页</label>
            {!(edit && edit !== "new" && edit.notified_at) && <label className="check"><input type="checkbox" checked={f.notify_customers} disabled={!f.is_published} onChange={(e) => setF({ ...f, notify_customers: e.target.checked })} />
              {future ? "发布时通知所有有效订阅客户" : "通知所有有效订阅客户"}</label>}
          </div>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
    </>
  );
}
