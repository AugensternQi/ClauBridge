import { useConfig } from "../../components/brand";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { IUsers } from "../../components/icons";
import { Button, ConfirmDialog, CopyChip, Empty, ErrorState, Field, LoadingBlock, PageHead, Pagination, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, patch, qs } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative, yuan } from "../../lib/format";
import { AUDIT_ACTION, ORDER_STATUS, SUB_STATUS, TICKET_STATUS } from "../../lib/labels";
import type { Order, Paged, Subscription, Ticket } from "../../lib/types";
import { DemoMark, ExportLink, SearchBox, useUrlFilters } from "./common";

type Customer = { id: number; email: string; display_name: string; status: string; account_type: string; company_name: string | null;
  wechat_id: string | null; use_case: string | null; created_at: string; last_login_at: string | null; is_demo: boolean; admin_note: string | null;
  locked_until: string | null; active_subscriptions?: number; lifetime_value_cents?: number };

const USER_STATUS: Record<string, [string, string]> = { active: ["正常", "green"], disabled: ["已停用", "red"] };

export function Customers() {
  const production = useConfig().data?.environment === "production";
  const { values: f, page, set } = useUrlFilters({ q: "", status: "", account_type: "", demo: "1" });
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ["admin-customers", f, page],
    queryFn: () => api<Paged<Customer>>(`/api/admin/customers${qs({ q: f.q, status: f.status, account_type: f.account_type, include_demo: f.demo === "1", page })}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHead title="客户" desc="搜索、筛选并查看客户的订阅、订单与工单。" actions={<ExportLink kind="customers" includeDemo={f.demo === "1"} />} />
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
  return (
    <>
      <PageHead crumb={<><Link to="/admin/customers">客户</Link> / {c.display_name}</>}
        title={<span className="row" style={{ ["--gap" as any]: "10px" }}>{c.display_name}<StatusBadge map={USER_STATUS} value={c.status} /><DemoMark on={c.is_demo} /></span>}
        desc={<>{c.email} · 注册于 {dateTime(c.created_at)}</>}
        actions={can("customers.manage") && <>
          {locked && <Button size="sm" onClick={() => update({ unlock: true }, "已解除登录锁定")}>解除登录锁定</Button>}
          {c.status === "active" ? <Button size="sm" variant="danger" onClick={() => setDisableOpen(true)}>停用账号</Button>
            : <Button size="sm" onClick={() => update({ status: "active" }, "账号已启用")}>启用账号</Button>}
        </>} />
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
              <textarea className="textarea" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} disabled={!can("customers.manage")} />
            </Field>
            {can("customers.manage") && <div><Button size="sm" loading={saving} disabled={note === (c.admin_note ?? "")} onClick={() => update({ admin_note: note }, "备注已保存")}>保存备注</Button></div>}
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
        body="停用后客户将立即退出所有设备且无法登录。已有订阅不会被自动终止，如需终止请在订阅页操作。"
        onConfirm={async () => { await patch(`/api/admin/customers/${c.id}`, { status: "disabled" }); toast("账号已停用"); refresh(); }} />
      <style>{`@media (max-width: 1000px){ #cust-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </>
  );
}
