import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { IChat, IMail, IScroll } from "../../components/icons";
import { Button, Callout, ConfirmDialog, CopyChip, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, Pagination, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, patch, post, put, qs } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative } from "../../lib/format";
import { AUDIT_ACTION, PRIORITY, ROLE, TICKET_CATEGORY, TICKET_STATUS } from "../../lib/labels";
import type { Paged, Ticket } from "../../lib/types";
import { DemoMark, SearchBox, useUrlFilters } from "./common";

/* ------------------------------------------------------------------ Tickets */
export function AdminTickets() {
  const { values: f, page, set } = useUrlFilters({ q: "", status: "active", category: "", mine: "", unassigned: "" });
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sel, setSel] = useState<Set<number>>(new Set());
  const q = useQuery({
    queryKey: ["admin-tickets", f, page],
    queryFn: () => api<Paged<Ticket>>(`/api/admin/tickets${qs({ q: f.q, status: f.status === "all" ? "" : f.status, category: f.category, mine: f.mine === "1", unassigned: f.unassigned === "1", page })}`),
    placeholderData: (p) => p, refetchInterval: 60_000,
  });
  const bulk = async (status: "resolved" | "closed") => {
    try { const r = await post<{ updated: number }>("/api/admin/tickets/bulk-status", { ids: [...sel], status }); toast(`已更新 ${r.updated} 个工单`); setSel(new Set()); q.refetch(); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  return (
    <>
      <PageHead title="工单" desc="待处理的工单排在最前；年付客户与账单类工单自动标记为优先。"
        actions={can("tickets.reply") && sel.size > 0 && <><Button size="sm" onClick={() => bulk("resolved")}>标为已解决（{sel.size}）</Button><Button size="sm" onClick={() => bulk("closed")}>关闭（{sel.size}）</Button></>} />
      <div className="card">
        <div className="toolbar">
          <SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="搜索工单号、主题、邮箱" />
          <select className="select sm" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="状态">
            <option value="active">进行中</option><option value="all">全部</option>{Object.entries(TICKET_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select className="select sm" value={f.category} onChange={(e) => set({ category: e.target.value })} aria-label="分类"><option value="">全部分类</option>{Object.entries(TICKET_CATEGORY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          <label className="check small"><input type="checkbox" checked={f.mine === "1"} onChange={(e) => set({ mine: e.target.checked ? "1" : "" })} />分配给我</label>
          <label className="check small"><input type="checkbox" checked={f.unassigned === "1"} onChange={(e) => set({ unassigned: e.target.checked ? "1" : "" })} />未分配</label>
        </div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="没有工单" icon={<IChat size={20} />}>当前筛选条件下没有工单。</Empty> : (
          <>
            <div className="table-wrap"><table className="table">
              <thead><tr>{can("tickets.reply") && <th style={{ width: 36 }}></th>}<th>主题</th><th>客户</th><th>状态</th><th>优先级</th><th>负责人</th><th>更新</th></tr></thead>
              <tbody>
                {q.data.items.map((t) => (
                  <tr key={t.id} className="clickable" onClick={() => nav(`/admin/tickets/${t.id}`)}>
                    {can("tickets.reply") && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`选择 ${t.ticket_no}`} checked={sel.has(t.id)} onChange={() => { const s = new Set(sel); s.has(t.id) ? s.delete(t.id) : s.add(t.id); setSel(s); }} /></td>}
                    <td><Link to={`/admin/tickets/${t.id}`} style={{ fontWeight: 500 }}>{t.subject}</Link> <DemoMark on={t.is_demo} /><div className="tiny muted"><span className="mono">{t.ticket_no}</span> · {TICKET_CATEGORY[t.category]}</div></td>
                    <td className="small">{t.user?.display_name}<div className="tiny muted">{t.user?.email}</div></td>
                    <td><StatusBadge map={TICKET_STATUS} value={t.status} /></td>
                    <td><StatusBadge map={PRIORITY} value={t.priority} /></td>
                    <td className="small">{t.assignee?.display_name ?? <span className="muted">未分配</span>}</td>
                    <td className="small muted nowrap">{relative(t.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => set({ page: p })} />
          </>
        ))}
      </div>
    </>
  );
}

const REPLY_TEMPLATES = [
  ["问候", "你好，感谢你的反馈。"],
  ["请求更多信息", "为了更快定位问题，麻烦提供以下信息：\n1. 问题发生的大致时间\n2. 你使用的设备与网络环境\n3. 看到的具体提示或截图"],
  ["已处理", "已为你处理完成，请再试一下。如果仍有问题，直接回复这个工单即可。"],
  ["转账核对", "我们已收到你的付款备注，正在核对到账情况，确认后会第一时间为你开通。"],
];

export function AdminTicketDetail() {
  const { id } = useParams();
  const { can, user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-ticket", id], queryFn: () => api<{ ticket: Ticket }>(`/api/admin/tickets/${id}`) });
  const staff = useQuery({ queryKey: ["staff"], queryFn: () => api<{ items: { id: number; display_name: string; status: string }[] }>("/api/admin/staff") });
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const [nextStatus, setNextStatus] = useState("pending_customer");
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const t = q.data!.ticket;
  const canReply = can("tickets.reply");
  const set = (r: { ticket: Ticket }) => { qc.setQueryData(["admin-ticket", id], r); qc.invalidateQueries({ queryKey: ["admin-tickets"] }); };
  const send = async () => {
    setBusy(true);
    try { set(await post(`/api/admin/tickets/${t.id}/reply`, { body, internal, status: internal ? null : nextStatus })); setBody(""); toast(internal ? "内部备注已保存" : "回复已发送，客户会收到通知"); }
    catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };
  const update = async (b: object) => {
    try { set(await patch(`/api/admin/tickets/${t.id}`, b)); toast("已更新"); } catch (e) { toast(errMsg(e), "error"); }
  };
  return (
    <>
      <PageHead crumb={<><Link to="/admin/tickets">工单</Link> / {t.ticket_no}</>} title={t.subject}
        desc={<>{TICKET_CATEGORY[t.category]} · <Link className="linkish" to={`/admin/customers/${t.user?.id}`}>{t.user?.display_name}（{t.user?.email}）</Link> · 创建于 {dateTime(t.created_at)}</>} />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(240px,1fr)", gap: 20, alignItems: "start" }} id="tk-grid">
        <div className="card pad stack" style={{ ["--gap" as any]: "20px" }}>
          <div className="chat">
            {t.messages!.map((m) => (
              <div key={m.id} className={`msg ${m.is_internal ? "internal" : m.from_staff ? "me" : "them"}`}>
                <div className="meta">{m.is_internal && "🔒 内部备注 · "}{m.author_name}{m.from_staff && !m.is_internal ? "（客服）" : ""} · {dateTime(m.created_at)}</div>
                {m.body}
              </div>
            ))}
          </div>
          {canReply && (
            <div className="stack" style={{ ["--gap" as any]: "10px" }}>
              <div className="row wrap" style={{ ["--gap" as any]: "6px" }}>
                <span className="tiny muted">快捷回复：</span>
                {REPLY_TEMPLATES.map(([l, v]) => <button key={l} className="badge" style={{ cursor: "pointer", border: 0 }} onClick={() => setBody((b) => (b ? b + "\n\n" : "") + v)}>{l}</button>)}
              </div>
              <textarea className="textarea" style={internal ? { background: "var(--ochre-soft)" } : undefined} value={body} onChange={(e) => setBody(e.target.value)} placeholder={internal ? "内部备注，仅员工可见" : `回复 ${t.user?.display_name}…`} aria-label="回复内容" />
              <div className="row between wrap">
                <div className="row wrap" style={{ ["--gap" as any]: "14px" }}>
                  <label className="check small"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />内部备注</label>
                  {!internal && <label className="row small" style={{ ["--gap" as any]: "6px" }}>发送后设为
                    <select className="select sm" style={{ width: "auto" }} value={nextStatus} onChange={(e) => setNextStatus(e.target.value)}><option value="pending_customer">待客户回复</option><option value="resolved">已解决</option><option value="open">待处理</option></select>
                  </label>}
                </div>
                <Button variant="primary" loading={busy} disabled={!body.trim()} onClick={send}>{internal ? "保存备注" : "发送回复"}</Button>
              </div>
            </div>
          )}
        </div>
        <div className="card pad stack" style={{ ["--gap" as any]: "14px" }}>
          <Field label="状态">
            <select className="select" value={t.status} disabled={!canReply} onChange={(e) => update({ status: e.target.value })}>{Object.entries(TICKET_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <Field label="优先级">
            <select className="select" value={t.priority} disabled={!canReply} onChange={(e) => update({ priority: e.target.value })}>{Object.entries(PRIORITY).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select>
          </Field>
          <Field label="负责人">
            <select className="select" value={t.assignee?.id ?? ""} disabled={!canReply} onChange={(e) => update(e.target.value ? { assignee_id: Number(e.target.value) } : { unassign: true })}>
              <option value="">未分配</option>
              {staff.data?.items.filter((s) => s.status === "active").map((s) => <option key={s.id} value={s.id}>{s.display_name}{s.id === user?.id ? "（我）" : ""}</option>)}
            </select>
          </Field>
          <hr className="divider" />
          <dl className="kv" style={{ gridTemplateColumns: "80px minmax(0,1fr)" }}>
            {t.subscription_id && <><dt>关联订阅</dt><dd><Link className="linkish" to={`/admin/subscriptions/${t.subscription_id}`}>查看</Link></dd></>}
            {t.order_id && <><dt>关联订单</dt><dd><Link className="linkish" to={`/admin/orders/${t.order_id}`}>查看</Link></dd></>}
            <dt>客户最后回复</dt><dd className="small">{dateTime(t.last_customer_message_at)}</dd>
            <dt>客服最后回复</dt><dd className="small">{dateTime(t.last_staff_message_at)}</dd>
          </dl>
        </div>
      </div>
      <style>{`@media (max-width: 1000px){ #tk-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </>
  );
}

/* ------------------------------------------------------------------ Staff */
type StaffResp = { items: { id: number; email: string; display_name: string; role: string; status: string; last_login_at: string | null }[];
  roles: { role: string; label: string; permissions: string[] }[]; permissions: Record<string, string> };

export function Staff() {
  const { can, user } = useAuth();
  const toast = useToast();
  const q = useQuery({ queryKey: ["staff"], queryFn: () => api<StaffResp>("/api/admin/staff") });
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ email: "", display_name: "", role: "owner", password: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [roleChange, setRoleChange] = useState<{ id: number; name: string; role: string } | null>(null);
  const manage = can("staff.manage");
  const create = async () => {
    setBusy(true); setErr("");
    try { await post("/api/admin/staff", f); toast("所有者账号已添加，请将初始密码安全地告知对方"); setOpen(false); q.refetch(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title="所有者账号" desc="后台只有「所有者」一种角色，拥有全部管理权限；其余账号均为客户。修改角色或停用账号后，对方需重新登录。"
        actions={manage && <Button variant="primary" onClick={() => { setF({ email: "", display_name: "", role: "owner", password: "" }); setErr(""); setOpen(true); }}>添加所有者</Button>} />
      {q.isLoading && <div className="card"><LoadingBlock /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} /></div>}
      {q.data && (
        <div className="stack" style={{ ["--gap" as any]: "20px" }}>
          <div className="card"><div className="table-wrap"><table className="table">
            <thead><tr><th>账号</th><th>角色</th><th>状态</th><th>最近登录</th>{manage && <th className="right">操作</th>}</tr></thead>
            <tbody>{q.data.items.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.display_name}</strong>{s.id === user?.id && <span className="tiny muted">（我）</span>}<div className="tiny muted">{s.email}</div></td>
                <td>
                  {manage && s.id !== user?.id ? (
                    <select className="select sm" style={{ width: "auto" }} value={s.role} onChange={(e) => setRoleChange({ id: s.id, name: s.display_name, role: e.target.value })}>
                      {[...new Set([s.role, "owner", "customer"])].map((r) => <option key={r} value={r}>{ROLE[r]}{r === "customer" ? "（移出后台）" : ""}</option>)}
                    </select>
                  ) : ROLE[s.role]}
                </td>
                <td><span className={`badge ${s.status === "active" ? "green" : "red"}`}>{s.status === "active" ? "正常" : "已停用"}</span></td>
                <td className="small muted">{s.last_login_at ? relative(s.last_login_at) : "从未"}</td>
                {manage && <td className="right">{s.id !== user?.id && <Button size="sm" variant="ghost" onClick={async () => { try { await put(`/api/admin/staff/${s.id}/status`, { status: s.status === "active" ? "disabled" : "active" }); toast("已更新"); q.refetch(); } catch (e) { toast(errMsg(e), "error"); } }}>{s.status === "active" ? "停用" : "启用"}</Button>}</td>}
              </tr>
            ))}</tbody>
          </table></div></div>
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="添加所有者"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>取消</Button><Button variant="primary" loading={busy} onClick={create}>添加</Button></>}>
        <div className="stack">
          <Field label="邮箱"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="称呼"><input className="input" value={f.display_name} onChange={(e) => setF({ ...f, display_name: e.target.value })} /></Field>
          <Field label="初始密码" hint="至少 10 位。请通过安全渠道告知对方，并提醒其登录后修改。"><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
      <ConfirmDialog open={!!roleChange} onClose={() => setRoleChange(null)} title="修改角色" confirmText="确认修改"
        body={roleChange && `将 ${roleChange.name} 的角色改为「${ROLE[roleChange.role]}」。对方会被强制退出登录。`}
        onConfirm={async () => { await put(`/api/admin/users/${roleChange!.id}/role`, { role: roleChange!.role }); toast("角色已更新"); q.refetch(); }} />
    </>
  );
}

/* ------------------------------------------------------------------ Audit */
export function Audit() {
  const { values: f, page, set } = useUrlFilters({ q: "", action: "" });
  const q = useQuery({ queryKey: ["audit", f, page], queryFn: () => api<Paged<any>>(`/api/admin/audit${qs({ q: f.q, action: f.action, page })}`), placeholderData: (p) => p });
  const [detail, setDetail] = useState<any>(null);
  return (
    <>
      <PageHead title="审计日志" desc="所有登录、资金、订阅与配置变更都会记录，日志只增不改。" />
      <div className="card">
        <div className="toolbar">
          <SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="搜索操作人、对象 ID、动作" />
          <select className="select sm" value={f.action} onChange={(e) => set({ action: e.target.value })} aria-label="类别">
            <option value="">全部类别</option><option value="auth.">登录与账号</option><option value="payment.">收款</option><option value="refund.">退款</option><option value="order.">订单</option><option value="subscription.">订阅</option><option value="service.">服务凭据</option><option value="settings.">系统设置</option><option value="plan.">套餐</option><option value="staff.">员工</option><option value="data.">数据导出</option>
          </select>
        </div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="没有记录" icon={<IScroll size={20} />} /> : (
          <>
            <div className="table-wrap"><table className="table">
              <thead><tr><th>时间</th><th>操作人</th><th>动作</th><th>对象</th><th>IP</th><th></th></tr></thead>
              <tbody>{q.data.items.map((a) => (
                <tr key={a.id}>
                  <td className="small nowrap">{dateTime(a.created_at)}</td>
                  <td className="small">{a.actor === "system" ? <span className="muted">系统</span> : a.actor}</td>
                  <td className="small">{AUDIT_ACTION[a.action] ?? a.action}<div className="tiny muted mono">{a.action}</div></td>
                  <td className="small mono">{a.target_type ? `${a.target_type}#${a.target_id ?? ""}` : "—"}</td>
                  <td className="small mono muted">{a.ip ?? "—"}</td>
                  <td className="right">{a.detail && <button className="linkish small" onClick={() => setDetail(a)}>详情</button>}</td>
                </tr>
              ))}</tbody>
            </table></div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => set({ page: p })} />
          </>
        ))}
      </div>
      <Modal wide open={!!detail} onClose={() => setDetail(null)} title={detail ? AUDIT_ACTION[detail.action] ?? detail.action : ""}>
        <pre className="mono small" style={{ background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 10, padding: 14, overflow: "auto", maxHeight: 400, whiteSpace: "pre-wrap" }}>{JSON.stringify(detail?.detail, null, 2)}</pre>
      </Modal>
    </>
  );
}

/* ------------------------------------------------------------------ Outbox */
export function Outbox() {
  const { values: f, page, set } = useUrlFilters({ q: "" });
  const q = useQuery({ queryKey: ["outbox", f, page], queryFn: () => api<Paged<any>>(`/api/admin/outbox${qs({ q: f.q, page })}`), placeholderData: (p) => p });
  const [open, setOpen] = useState<any>(null);
  return (
    <>
      <PageHead title="邮件发件箱" desc="尚未接入邮件服务（SMTP），所有系统邮件会保存在这里而不会真正发出。可用于核对通知内容或协助客户找回密码。" />
      <div className="card">
        <div className="toolbar"><SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="按收件人搜索" /></div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="发件箱为空" icon={<IMail size={20} />} /> : (
          <>
            {q.data.items.map((m, i) => (
              <button key={m.id} onClick={() => setOpen(m)} className="row between" style={{ width: "100%", textAlign: "left", border: 0, background: "none", cursor: "pointer", padding: "13px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                <div className="grow"><div className="small" style={{ fontWeight: 500 }}>{m.subject}</div><div className="tiny muted">{m.to}</div></div>
                <span className="tiny muted nowrap"><OutboxStatus m={m} /> · {relative(m.created_at)}</span>
              </button>
            ))}
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => set({ page: p })} />
          </>
        ))}
      </div>
      <Modal wide open={!!open} onClose={() => setOpen(null)} title={open?.subject ?? ""}>
        <div className="stack" style={{ ["--gap" as any]: "10px" }}>
          <div className="small muted">收件人：{open?.to} · {dateTime(open?.created_at)} · <OutboxStatus m={open} /></div>
          <pre style={{ whiteSpace: "pre-wrap", fontFamily: "var(--font-sans)", fontSize: 14, background: "var(--surface-2)", border: "1px solid var(--line)", borderRadius: 10, padding: 16, margin: 0 }}>{open?.body}</pre>
        </div>
      </Modal>
    </>
  );
}

const OUTBOX_STATUS: Record<string, [string, string]> = {
  sent: ["已发送", "green"], queued: ["发送中", "blue"], failed: ["发送失败", "red"],
  unsent: ["未发送（邮件服务未配置）", "amber"], simulated: ["未发送（开发环境）", "amber"],
};
function OutboxStatus({ m }: { m: any }) {
  if (!m) return null;
  const [label, tone] = OUTBOX_STATUS[m.status] ?? [m.status, ""];
  return <><span className={`badge ${tone}`}>{label}</span>{m.last_error && m.status !== "sent" && <span className="tiny muted"> · {m.last_error}</span>}</>;
}

/* ------------------------------------------------------------------ Settings */
type Cfg = { site_name: string; site_tagline: string; support_contacts: { label: string; wechat: string }[]; support_hours: string; support_email: string;
  registration_open: boolean; sales_open: boolean; product_claims_verified: boolean; payment_window_minutes: number; reminder_days: number[]; retention_days: number; max_subscriptions_per_user: number;
  refund_window_days: number; manual_payment_instructions: string; maintenance_banner: string };

export function SiteSettings() {
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-settings"], queryFn: () => api<{ settings: Cfg; runtime: Record<string, any> }>("/api/admin/settings") });
  const [f, setF] = useState<Cfg | null>(null);
  const [days, setDays] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  useEffect(() => { if (q.data) { setF(q.data.settings); setDays(q.data.settings.reminder_days.join(", ")); } }, [q.data]);
  if (q.isLoading || !f) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const rt = q.data!.runtime;
  const opening = !!f && !!q.data && !q.data.settings.sales_open && f.sales_open;
  const save = async () => {
    if (f.support_email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.support_email.trim())) { setErr("客服邮箱格式不正确"); return; }
    if (opening && !confirmOpen) { setConfirmOpen(true); return; }
    setBusy(true); setErr("");
    const reminder_days = days.split(/[,，\s]+/).map(Number).filter((n) => n > 0);
    try {
      const r = await patch<{ changed: string[] }>("/api/admin/settings", { ...f, reminder_days });
      toast(r.changed.length ? `已保存 ${r.changed.length} 项修改` : "没有变化");
      qc.invalidateQueries({ queryKey: ["public-config"] }); q.refetch();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const setC = (i: number, k: "label" | "wechat", v: string) => setF({ ...f, support_contacts: f.support_contacts.map((c, j) => j === i ? { ...c, [k]: v } : c) });
  return (
    <>
      <PageHead title="系统设置" desc="修改即时生效，所有变更记录在审计日志中。官网文案、法律文本与邮件模板在「内容管理」中编辑。" actions={<Button variant="primary" loading={busy} onClick={save}>保存设置</Button>} />
      <ConfirmDialog open={confirmOpen} onClose={() => setConfirmOpen(false)} title="开放购买？" confirmText="确认开放购买" danger
        body="开放后，客户可以在官网与客户中心对已上架产品下单与续费。请确认价格、产品描述、法律文本与收款流程均已就绪。"
        onConfirm={async () => { await save(); }} />
      <div className="stack" style={{ ["--gap" as any]: "20px", maxWidth: 860 }}>
        {err && <Callout tone="danger">{err}</Callout>}
        <div className="card">
          <div className="card-head"><h3>运行环境</h3><span className="tiny muted">由服务器环境变量控制，无法在此修改</span></div>
          <div className="card-body">
            <dl className="kv">
              <dt>环境</dt><dd>{rt.environment}</dd>
              <dt>支付模式</dt><dd>{rt.payment_mode === "mock" ? "模拟支付 + 人工确认" : rt.payment_mode === "manual" ? "对公转账（人工确认到账）" : "在线支付"}</dd>
              <dt>服务开通</dt><dd>{rt.provisioner === "mock" ? "模拟开通（不分配真实资源）" : rt.provisioner === "manual" ? "人工开通（付款确认后由员工录入接入信息）" : "自动开通"}</dd>
              <dt>邮件服务</dt><dd>{rt.email_ready ? <>已配置（SMTP，发件人 {rt.email_from}）</> : <span style={{ color: "var(--brick)" }}>未配置：无法发送注册验证码与找回密码邮件</span>}</dd>
              <dt>后台任务</dt><dd>{rt.scheduler ? `每 ${rt.scheduler_interval_seconds} 秒执行一次` : "已关闭"}</dd>
            </dl>
            <p className="tiny muted" style={{ marginTop: 12 }}>真实支付与真实开通需在完成资质、上游授权与合规审查后，由技术人员接入并修改环境变量启用。</p>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>品牌与联系方式</h3></div>
          <div className="card-body stack">
            <div className="grid c2">
              <Field label="站点名称"><input className="input" value={f.site_name} onChange={(e) => setF({ ...f, site_name: e.target.value })} maxLength={40} /></Field>
              <Field label="服务时间"><input className="input" value={f.support_hours} onChange={(e) => setF({ ...f, support_hours: e.target.value })} maxLength={60} /></Field>
            </div>
            <Field label="一句话介绍"><input className="input" value={f.site_tagline} onChange={(e) => setF({ ...f, site_tagline: e.target.value })} maxLength={80} /></Field>
            <Field label="客服邮箱（可选）" hint="展示在官网联系方式、页脚与法律文本中；留空则不展示。请填写能及时回复的邮箱。">
              <input className="input" type="email" value={f.support_email} onChange={(e) => setF({ ...f, support_email: e.target.value })} maxLength={120} placeholder="例如 support@example.com" />
            </Field>
            <div className="label">客服微信</div>
            {f.support_contacts.map((c, i) => (
              <div key={i} className="row wrap">
                <input className="input" style={{ width: 140 }} value={c.label} onChange={(e) => setC(i, "label", e.target.value)} aria-label="名称" maxLength={20} />
                <input className="input grow" value={c.wechat} onChange={(e) => setC(i, "wechat", e.target.value)} aria-label="微信号" maxLength={64} />
                <CopyChip value={c.wechat} label="微信号" display="预览" />
                <Button size="sm" variant="ghost" disabled={f.support_contacts.length <= 1} onClick={() => setF({ ...f, support_contacts: f.support_contacts.filter((_, j) => j !== i) })}>移除</Button>
              </div>
            ))}
            <div><Button size="sm" disabled={f.support_contacts.length >= 5} onClick={() => setF({ ...f, support_contacts: [...f.support_contacts, { label: `小助手 ${f.support_contacts.length + 1}`, wechat: "" }] })}>添加联系人</Button></div>
            <Field label="全站横幅（可选）" hint="例如计划维护通知，留空则不显示"><input className="input" value={f.maintenance_banner} onChange={(e) => setF({ ...f, maintenance_banner: e.target.value })} maxLength={200} /></Field>
          </div>
        </div>
        <div className="card">
          <div className="card-head"><h3>业务规则</h3></div>
          <div className="card-body stack">
            <div className="grid c3">
              <Field label="支付窗口（分钟）"><input className="input" type="number" min={5} max={1440} value={f.payment_window_minutes} onChange={(e) => setF({ ...f, payment_window_minutes: Number(e.target.value) })} /></Field>
              <Field label="到期保留期（天）" hint="到期后保留配置的天数"><input className="input" type="number" min={0} max={90} value={f.retention_days} onChange={(e) => setF({ ...f, retention_days: Number(e.target.value) })} /></Field>
              <Field label="每账号订阅上限"><input className="input" type="number" min={1} max={100} value={f.max_subscriptions_per_user} onChange={(e) => setF({ ...f, max_subscriptions_per_user: Number(e.target.value) })} /></Field>
              <Field label="续费提醒（提前天数）" hint="逗号分隔，如 7, 3, 1"><input className="input" value={days} onChange={(e) => setDays(e.target.value)} /></Field>
              <Field label="无理由退款期（天）" hint="显示在 FAQ 与退款政策中"><input className="input" type="number" min={0} max={30} value={f.refund_window_days} onChange={(e) => setF({ ...f, refund_window_days: Number(e.target.value) })} /></Field>
            </div>
            <label className="check"><input type="checkbox" checked={f.registration_open} onChange={(e) => setF({ ...f, registration_open: e.target.checked })} />开放新用户注册</label>
            <label className="check"><input type="checkbox" checked={f.sales_open} onChange={(e) => setF({ ...f, sales_open: e.target.checked })} />开放购买（关闭时客户无法新购或续费，已有订单与订阅不受影响）</label>
            <label className="check"><input type="checkbox" checked={f.product_claims_verified} onChange={(e) => setF({ ...f, product_claims_verified: e.target.checked })} />首页产品规格已核实（美国机房、独享物理设备、独立 macOS 环境、一客一机）。未勾选时首页会注明「产品规划，以开售公告为准」</label>
            <Field label="对公转账说明" hint="展示在收银台"><textarea className="textarea" value={f.manual_payment_instructions} onChange={(e) => setF({ ...f, manual_payment_instructions: e.target.value })} maxLength={600} /></Field>
          </div>
        </div>
      </div>
    </>
  );
}
