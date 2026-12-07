import { useConfig } from "../../components/brand";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { IUsers } from "../../components/icons";
import { Button, Callout, ConfirmDialog, CopyChip, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, Pagination, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, patch, post, qs } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative, yuan } from "../../lib/format";
import { AUDIT_ACTION, ORDER_STATUS, SUB_STATUS, TICKET_STATUS } from "../../lib/labels";
import type { Order, Paged, Subscription, Ticket } from "../../lib/types";
import { DemoMark, ExportLink, SearchBox, useUrlFilters } from "./common";
import { CreateOrderModal, GrantModal } from "./OwnerActions";

type Customer = { id: number; email: string; display_name: string; status: string; account_type: string; company_name: string | null;
  wechat_id: string | null; use_case: string | null; created_at: string; last_login_at: string | null; is_demo: boolean; admin_note: string | null;
  locked_until: string | null; active_subscriptions?: number; lifetime_value_cents?: number; anonymized_at?: string | null; email_verified?: boolean };
const blankCustomer = { email: "", display_name: "", account_type: "individual", company_name: "", wechat_id: "", admin_note: "", send_setup_email: true };

const USER_STATUS: Record<string, [string, string]> = { active: ["正常", "green"], disabled: ["已停用", "red"] };

export function Customers() {
  const production = useConfig().data?.environment === "production";
  const { values: f, page, set } = useUrlFilters({ q: "", status: "", account_type: "", demo: "1" });
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [nf, setNf] = useState(blankCustomer);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const create = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nf.email.trim())) { setErr("请输入有效的邮箱"); return; }
    if (!nf.display_name.trim()) { setErr("请填写称呼"); return; }
    setBusy(true); setErr("");
    try {
      const r = await post<{ customer: Customer; setup_email_sent: boolean }>("/api/admin/customers", { ...nf, company_name: nf.company_name || null, wechat_id: nf.wechat_id || null, admin_note: nf.admin_note || null });
      toast(r.setup_email_sent ? "客户已创建，密码设置邮件已发送" : nf.send_setup_email ? "客户已创建，但邮件发送失败，可在客户详情页重新发送" : "客户已创建");
      setCreating(false); nav(`/admin/customers/${r.customer.id}`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const q = useQuery({
    queryKey: ["admin-customers", f, page],
    queryFn: () => api<Paged<Customer>>(`/api/admin/customers${qs({ q: f.q, status: f.status, account_type: f.account_type, include_demo: f.demo === "1", page })}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHead title="客户" desc="新建客户、搜索、筛选并查看客户的订阅、订单与工单。" actions={<>
        {can("customers.manage") && <Button variant="primary" onClick={() => { setNf(blankCustomer); setErr(""); setCreating(true); }}>新建客户</Button>}
        <ExportLink kind="customers" includeDemo={f.demo === "1"} />
      </>} />
      <Modal open={creating} onClose={() => setCreating(false)} title="新建客户"
        footer={<><Button variant="ghost" onClick={() => setCreating(false)}>取消</Button><Button variant="primary" loading={busy} onClick={create}>创建</Button></>}>
        <div className="stack">
          <div className="grid c2">
            <Field label="登录邮箱"><input className="input" type="email" value={nf.email} onChange={(e) => setNf({ ...nf, email: e.target.value })} maxLength={254} /></Field>
            <Field label="称呼"><input className="input" value={nf.display_name} onChange={(e) => setNf({ ...nf, display_name: e.target.value })} maxLength={60} /></Field>
            <Field label="账号类型"><select className="select" value={nf.account_type} onChange={(e) => setNf({ ...nf, account_type: e.target.value })}><option value="individual">个人</option><option value="enterprise">企业</option></select></Field>
            {nf.account_type === "enterprise" ? <Field label="公司名称"><input className="input" value={nf.company_name} onChange={(e) => setNf({ ...nf, company_name: e.target.value })} maxLength={120} /></Field>
              : <Field label="微信（可选）"><input className="input" value={nf.wechat_id} onChange={(e) => setNf({ ...nf, wechat_id: e.target.value })} maxLength={64} /></Field>}
          </div>
          <Field label="内部备注（可选）"><input className="input" value={nf.admin_note} onChange={(e) => setNf({ ...nf, admin_note: e.target.value })} maxLength={2000} /></Field>
          <label className="check"><input type="checkbox" checked={nf.send_setup_email} onChange={(e) => setNf({ ...nf, send_setup_email: e.target.checked })} />立即发送密码设置邮件</label>
          <p className="tiny muted">系统不会为客户生成或显示密码。客户通过邮件中的验证码自行设置密码（24 小时内有效，过期可在登录页「忘记密码」重新获取）。</p>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
      <div className="card">
        <div className="toolbar">
          <SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="搜索邮箱、称呼、公司、微信" />
          <select className="select sm" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="状态"><option value="">全部状态</option><option value="active">正常</option><option value="disabled">已停用</option></select>
          <select className="select sm" value={f.account_type} onChange={(e) => set({ account_type: e.target.value })} aria-label="类型"><option value="">全部类型</option><option value="individual">个人</option><option value="enterprise">企业</option></select>
          {!production && <label className="check small"><input type="checkbox" checked={f.demo === "1"} onChange={(e) => set({ demo: e.target.checked ? "1" : "0" })} />显示演示数据</label>}
        </div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="没有符合条件的客户" icon={<IUsers size={20} />} /> : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>客户</th><th>类型</th><th>生效订阅</th><th className="right">累计实付</th><th>状态</th><th>注册</th><th>最近登录</th></tr></thead>
                <tbody>
                  {q.data.items.map((c) => (
                    <tr key={c.id} className="clickable" onClick={() => nav(`/admin/customers/${c.id}`)}>
                      <td><Link to={`/admin/customers/${c.id}`} style={{ fontWeight: 500 }}>{c.display_name}</Link> <DemoMark on={c.is_demo} /><div className="tiny muted">{c.email}</div></td>
                      <td className="small">{c.account_type === "enterprise" ? <>企业<div className="tiny muted">{c.company_name}</div></> : "个人"}</td>
                      <td className="num">{c.active_subscriptions}</td>
                      <td className="right num">{yuan(c.lifetime_value_cents ?? 0)}</td>
                      <td><StatusBadge map={USER_STATUS} value={c.status} /></td>
                      <td className="small muted nowrap">{relative(c.created_at)}</td>
                      <td className="small muted nowrap">{c.last_login_at ? relative(c.last_login_at) : "从未"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => set({ page: p })} />
          </>
        ))}
      </div>
    </>
  );
}

type Detail = { customer: Customer & { organization: { name: string; billing_email: string | null; tax_id: string | null } | null };
  subscriptions: Subscription[]; orders: Order[]; tickets: Ticket[];
  activity: { id: number; actor: string; action: string; detail: any; ip: string | null; created_at: string }[] };

export function CustomerDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-customer", id], queryFn: () => api<Detail>(`/api/admin/customers/${id}`) });
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pf, setPf] = useState({ email: "", display_name: "", wechat_id: "", use_case: "", account_type: "individual", company_name: "" });
  const [pfErr, setPfErr] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [anonOpen, setAnonOpen] = useState(false);
  const [anon, setAnon] = useState({ reason: "", confirm_email: "" });
  const [anonErr, setAnonErr] = useState("");
  const [blockers, setBlockers] = useState<{ live_subscriptions: number; pending_orders: number } | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [granting, setGranting] = useState(false);
  const nav = useNavigate();
  useEffect(() => { if (q.data) setNote(q.data.customer.admin_note ?? ""); }, [q.data]);
  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const { customer: c, subscriptions, orders, tickets, activity } = q.data!;
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin-customer", id] });
  const update = async (body: object, ok: string) => {
    setSaving(true);
    try { await patch(`/api/admin/customers/${c.id}`, body); toast(ok); refresh(); } catch (e) { toast(errMsg(e), "error"); } finally { setSaving(false); }
  };
  const locked = c.locked_until && new Date(c.locked_until) > new Date();
  const gone = !!c.anonymized_at;
  const manage = can("customers.manage") && !gone;
  const openEdit = () => {
    setPfErr("");
    setPf({ email: c.email, display_name: c.display_name, wechat_id: c.wechat_id ?? "", use_case: c.use_case ?? "", account_type: c.account_type, company_name: c.organization?.name ?? "" });
    setEditing(true);
  };
  const saveProfile = async () => {
    setSaving(true); setPfErr("");
    try {
      await patch(`/api/admin/customers/${c.id}`, { ...pf, company_name: pf.company_name || null });
      toast("资料已保存"); setEditing(false); refresh();
    } catch (e) { setPfErr(errMsg(e)); } finally { setSaving(false); }
  };
  const openAnon = async () => {
    setAnon({ reason: "", confirm_email: "" }); setAnonErr(""); setBlockers(null); setAnonOpen(true);
    try { setBlockers(await api(`/api/admin/customers/${c.id}/anonymize-check`)); } catch (e) { setAnonErr(errMsg(e)); }
  };
  const doAnon = async () => {
    setSaving(true); setAnonErr("");
    try { await post(`/api/admin/customers/${c.id}/anonymize`, anon); toast("账号已注销并匿名化"); setAnonOpen(false); refresh(); }
    catch (e) { setAnonErr(errMsg(e)); } finally { setSaving(false); }
  };
  const picked = { id: c.id, email: c.email, display_name: c.display_name };
  return (
    <>
      <PageHead crumb={<><Link to="/admin/customers">客户</Link> / {c.display_name}</>}
        title={<span className="row" style={{ ["--gap" as any]: "10px" }}>{c.display_name}{gone ? <span className="badge">已注销</span> : <StatusBadge map={USER_STATUS} value={c.status} />}<DemoMark on={c.is_demo} /></span>}
        desc={<>{c.email} · 注册于 {dateTime(c.created_at)}{!gone && !c.email_verified && <span className="muted">（邮箱未验证）</span>}</>}
        actions={manage && <div className="row wrap" style={{ ["--gap" as any]: "6px", justifyContent: "flex-end" }}>
          {can("orders.manage") && c.status === "active" && <Button size="sm" onClick={() => setOrdering(true)}>代客下单</Button>}
          {can("subscriptions.grant") && c.status === "active" && <Button size="sm" onClick={() => setGranting(true)}>发放订阅</Button>}
          <Button size="sm" onClick={openEdit}>编辑资料</Button>
          {c.status === "active" && <Button size="sm" onClick={() => setSetupOpen(true)}>发送密码设置邮件</Button>}
          {locked && <Button size="sm" onClick={() => update({ unlock: true }, "已解除登录锁定")}>解除登录锁定</Button>}
          {c.status === "active" ? <Button size="sm" variant="danger" onClick={() => setDisableOpen(true)}>停用账号</Button>
            : <Button size="sm" onClick={() => update({ status: "active" }, "账号已启用")}>启用账号</Button>}
          <Button size="sm" variant="danger" onClick={openAnon}>注销并匿名化</Button>
        </div>} />
      {gone && <div style={{ marginBottom: 20 }}><Callout tone="info" title={`该账号已于 ${dateTime(c.anonymized_at)} 注销`}>个人信息已删除；订单、付款、退款、订阅与审计记录按法规要求保留。该账号无法再登录或恢复。</Callout></div>}
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,2fr)", gap: 20, alignItems: "start" }} id="cust-grid">
        <div className="stack" style={{ ["--gap" as any]: "20px" }}>
          <div className="card pad">
            <dl className="kv" style={{ gridTemplateColumns: "84px minmax(0,1fr)" }}>
              <dt>账号类型</dt><dd>{c.account_type === "enterprise" ? "企业" : "个人"}</dd>
              {c.organization && <><dt>公司</dt><dd>{c.organization.name}</dd><dt>账单邮箱</dt><dd>{c.organization.billing_email ?? "—"}</dd><dt>税号</dt><dd>{c.organization.tax_id ?? "—"}</dd></>}
              <dt>微信</dt><dd>{c.wechat_id ? <CopyChip value={c.wechat_id} label="微信号" /> : "—"}</dd>
              <dt>使用场景</dt><dd>{c.use_case ?? "—"}</dd>
              <dt>最近登录</dt><dd>{dateTime(c.last_login_at)}</dd>
            </dl>
          </div>
          <div className="card pad stack" style={{ ["--gap" as any]: "10px" }}>
            <Field label="内部备注" hint="仅员工可见">
              <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} disabled={!manage} />
            </Field>
            {manage && <div><Button size="sm" loading={saving} disabled={note === (c.admin_note ?? "")} onClick={() => update({ admin_note: note }, "备注已保存")}>保存备注</Button></div>}
          </div>
          <div className="card">
            <div className="card-head"><h3>近期活动</h3></div>
            <div className="card-body">
              {activity.length === 0 ? <p className="small muted">暂无</p> : (
                <ul className="timeline">{activity.map((a) => <li key={a.id}><div className="small">{AUDIT_ACTION[a.action] ?? a.action}{a.actor !== c.email && <span className="muted">（{a.actor}）</span>}</div><div className="tiny muted">{dateTime(a.created_at)}{a.ip ? ` · ${a.ip}` : ""}</div></li>)}</ul>
              )}
            </div>
          </div>
        </div>
        <div className="stack" style={{ ["--gap" as any]: "20px" }}>
          <div className="card">
            <div className="card-head"><h3>订阅（{subscriptions.length}）</h3></div>
            {subscriptions.length === 0 ? <p className="small muted" style={{ padding: 22 }}>暂无订阅</p> : (
              <div className="table-wrap"><table className="table"><thead><tr><th>订阅号</th><th>方案</th><th>状态</th><th>到期</th></tr></thead><tbody>
                {subscriptions.map((s) => <tr key={s.id}><td className="mono small"><Link to={`/admin/subscriptions/${s.id}`} className="linkish">{s.sub_no}</Link></td><td>{s.plan.name}</td><td><StatusBadge map={SUB_STATUS} value={s.status} /></td><td className="small">{dateTime(s.current_period_end)}</td></tr>)}
              </tbody></table></div>
            )}
          </div>
          <div className="card">
            <div className="card-head"><h3>订单（{orders.length}）</h3></div>
            {orders.length === 0 ? <p className="small muted" style={{ padding: 22 }}>暂无订单</p> : (
              <div className="table-wrap"><table className="table"><thead><tr><th>订单号</th><th>内容</th><th className="right">金额</th><th>状态</th><th>时间</th></tr></thead><tbody>
                {orders.map((o) => <tr key={o.id}><td className="mono small"><Link to={`/admin/orders/${o.id}`} className="linkish">{o.order_no}</Link></td><td className="small">{o.kind === "renewal" ? "续费" : "新购"} · {o.plan_name}</td><td className="right num">{yuan(o.amount_cents)}</td><td><StatusBadge map={ORDER_STATUS} value={o.status} /></td><td className="small muted nowrap">{dateTime(o.created_at)}</td></tr>)}
              </tbody></table></div>
            )}
          </div>
          <div className="card">
            <div className="card-head"><h3>工单（{tickets.length}）</h3></div>
            {tickets.length === 0 ? <p className="small muted" style={{ padding: 22 }}>暂无工单</p> : tickets.map((t, i) => (
              <Link key={t.id} to={`/admin/tickets/${t.id}`} className="row between" style={{ padding: "12px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                <span className="small">{t.subject}</span><StatusBadge map={TICKET_STATUS} value={t.status} />
              </Link>
            ))}
          </div>
        </div>
      </div>
      <ConfirmDialog open={disableOpen} onClose={() => setDisableOpen(false)} title="停用该账号？" danger confirmText="停用"
        body="停用后客户将立即退出所有设备且无法登录。已有订阅不会被自动终止，如需终止请在订阅页操作。可随时重新启用。"
        reasonLabel="停用原因（仅内部可见，记录在审计日志）" reasonRequired
        onConfirm={async (reason) => { await patch(`/api/admin/customers/${c.id}`, { status: "disabled", status_reason: reason }); toast("账号已停用"); refresh(); }} />
      <ConfirmDialog open={setupOpen} onClose={() => setSetupOpen(false)} title="发送密码设置 / 重置邮件？" confirmText="发送"
        body={<>将向 {c.email} 发送一封含 6 位验证码的邮件，客户凭验证码自行设置新密码（24 小时内有效）。员工不会看到或设定密码；客户当前的密码在其完成设置前仍然有效。</>}
        onConfirm={async () => { await post(`/api/admin/customers/${c.id}/password-setup`); toast("邮件已发送"); refresh(); }} />
      <CreateOrderModal open={ordering} onClose={() => setOrdering(false)} customer={picked} onDone={(o) => { toast(`已创建待支付订单 ${o.order_no}`); nav(`/admin/orders/${o.id}`); }} />
      <GrantModal open={granting} onClose={() => setGranting(false)} customer={picked} onDone={(s) => { toast(`已发放订阅 ${s.sub_no}`); nav(`/admin/subscriptions/${s.id}`); }} />
      <Modal open={editing} onClose={() => setEditing(false)} title="编辑客户资料"
        footer={<><Button variant="ghost" onClick={() => setEditing(false)}>取消</Button><Button variant="primary" loading={saving} onClick={saveProfile}>保存</Button></>}>
        <div className="stack">
          <div className="grid c2">
            <Field label="登录邮箱" hint="修改后客户需用新邮箱登录，邮箱需重新验证"><input className="input" type="email" value={pf.email} onChange={(e) => setPf({ ...pf, email: e.target.value })} maxLength={254} /></Field>
            <Field label="称呼"><input className="input" value={pf.display_name} onChange={(e) => setPf({ ...pf, display_name: e.target.value })} maxLength={60} /></Field>
            <Field label="账号类型"><select className="select" value={pf.account_type} onChange={(e) => setPf({ ...pf, account_type: e.target.value })}><option value="individual">个人</option><option value="enterprise">企业</option></select></Field>
            <Field label="公司名称"><input className="input" value={pf.company_name} onChange={(e) => setPf({ ...pf, company_name: e.target.value })} maxLength={120} /></Field>
            <Field label="微信"><input className="input" value={pf.wechat_id} onChange={(e) => setPf({ ...pf, wechat_id: e.target.value })} maxLength={64} /></Field>
            <Field label="使用场景"><input className="input" value={pf.use_case} onChange={(e) => setPf({ ...pf, use_case: e.target.value })} maxLength={300} /></Field>
          </div>
          <p className="tiny muted">所有修改记入审计日志（含修改前后的值）。</p>
          {pfErr && <Callout tone="danger">{pfErr}</Callout>}
        </div>
      </Modal>
      <Modal open={anonOpen} onClose={() => setAnonOpen(false)} title="注销并匿名化账号"
        footer={<><Button variant="ghost" onClick={() => setAnonOpen(false)}>取消</Button>
          <Button variant="danger" className="solid" loading={saving} disabled={!blockers || blockers.live_subscriptions + blockers.pending_orders > 0 || anon.reason.trim().length < 2 || anon.confirm_email.trim().toLowerCase() !== c.email} onClick={doAnon}>永久注销</Button></>}>
        <div className="stack">
          <Callout tone="danger" title="此操作不可撤销">将删除该客户的邮箱、称呼、微信、使用场景与内部备注，退出所有登录并永久停用账号。订单、付款、退款、订阅、工单与审计记录会保留（企业名称与税号因开票与财务记录需要保留）。</Callout>
          {blockers && blockers.live_subscriptions + blockers.pending_orders > 0 && <Callout tone="warn" title="暂时不能注销">该客户还有 {blockers.live_subscriptions} 个生效或暂停中的订阅、{blockers.pending_orders} 个待支付订单。请先终止订阅、取消未付款订单（已付款订单按需退款）。</Callout>}
          <Field label="注销原因（记录在审计日志）"><input className="input" value={anon.reason} onChange={(e) => setAnon({ ...anon, reason: e.target.value })} maxLength={300} placeholder="例如：客户书面申请注销" /></Field>
          <Field label={<>请输入该客户的邮箱 <span className="mono">{c.email}</span> 以确认</>}><input className="input" value={anon.confirm_email} onChange={(e) => setAnon({ ...anon, confirm_email: e.target.value })} autoComplete="off" /></Field>
          {anonErr && <Callout tone="danger">{anonErr}</Callout>}
        </div>
      </Modal>
      <style>{`@media (max-width: 1000px){ #cust-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </>
  );
}
