import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useConfig } from "../../components/brand";
import { IBell, IChat } from "../../components/icons";
import { Button, Callout, CopyChip, Empty, ErrorState, Field, LoadingBlock, PageHead, Pagination, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative } from "../../lib/format";
import { TICKET_CATEGORY, TICKET_STATUS_CUSTOMER } from "../../lib/labels";
import type { Notification, Paged, Subscription, Ticket } from "../../lib/types";

/* ------------------------------------------------------------------ Notifications (shared by portal & admin) */
export function Notifications() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const qc = useQueryClient();
  const nav = useNavigate();
  const toast = useToast();
  const q = useQuery({
    queryKey: ["notifications", page, unreadOnly],
    queryFn: () => api<Paged<Notification> & { unread: number }>(`/api/me/notifications?page=${page}${unreadOnly ? "&unread_only=true" : ""}`),
    placeholderData: (p) => p,
  });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["notifications"] }); qc.invalidateQueries({ queryKey: ["unread"] }); };
  const open = async (n: Notification) => {
    if (!n.read) { await post(`/api/me/notifications/${n.id}/read`); refresh(); }
    if (n.link) nav(n.link);
  };
  return (
    <>
      <PageHead title="通知" desc="订阅、账单、工单与服务公告的提醒都会出现在这里。"
        actions={<>
          <div className="segmented">
            <button aria-pressed={!unreadOnly} onClick={() => { setUnreadOnly(false); setPage(1); }}>全部</button>
            <button aria-pressed={unreadOnly} onClick={() => { setUnreadOnly(true); setPage(1); }}>未读 {q.data?.unread ? `(${q.data.unread})` : ""}</button>
          </div>
          <Button size="sm" disabled={!q.data?.unread} onClick={async () => { await post("/api/me/notifications/read-all"); toast("已全部标为已读"); refresh(); }}>全部已读</Button>
        </>} />
      <div className="card">
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (q.data.items.length === 0 ? <Empty title={unreadOnly ? "没有未读通知" : "暂无通知"} icon={<IBell size={20} />} /> : (
          <>
            {q.data.items.map((n, i) => (
              <button key={n.id} onClick={() => open(n)} className="row top" style={{ width: "100%", textAlign: "left", border: 0, borderTop: i ? "1px solid var(--line)" : 0, background: n.read ? "transparent" : "var(--accent-wash)", padding: "16px 22px", cursor: n.link || !n.read ? "pointer" : "default", ["--gap" as any]: "14px" }}>
                <span style={{ width: 8, height: 8, borderRadius: "50%", marginTop: 8, flexShrink: 0, background: n.read ? "transparent" : "var(--accent)" }} />
                <div className="grow">
                  <div className="row between"><strong style={{ fontWeight: n.read ? 500 : 600 }}>{n.title}</strong><span className="tiny muted nowrap">{relative(n.created_at)}</span></div>
                  <div className="small subtle" style={{ marginTop: 2 }}>{n.body}</div>
                </div>
              </button>
            ))}
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={setPage} />
          </>
        ))}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ Tickets */
export function Tickets() {
  const q = useQuery({ queryKey: ["my-tickets"], queryFn: () => api<{ items: Ticket[] }>("/api/me/tickets") });
  const { data: cfg } = useConfig();
  const nav = useNavigate();
  return (
    <>
      <PageHead title="工单" desc={`问题与回复完整留档。客服服务时间：${cfg?.support_hours ?? ""}`} actions={<Link to="/app/tickets/new" className="btn primary">提交工单</Link>} />
      <div className="stack" style={{ ["--gap" as any]: "20px" }}>
        <div className="card">
          {q.isLoading && <LoadingBlock />}
          {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
          {q.data && (q.data.items.length === 0 ? (
            <Empty title="还没有工单" icon={<IChat size={20} />} action={<Link to="/app/tickets/new" className="btn secondary">提交第一个工单</Link>}>遇到问题时提交工单，客服会尽快回复。</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>主题</th><th>分类</th><th>状态</th><th>最近更新</th></tr></thead>
                <tbody>
                  {q.data.items.map((t) => (
                    <tr key={t.id} className="clickable" onClick={() => nav(`/app/tickets/${t.id}`)}>
                      <td><Link to={`/app/tickets/${t.id}`} style={{ fontWeight: 500 }}>{t.subject}</Link><div className="tiny muted mono">{t.ticket_no}</div></td>
                      <td className="small">{TICKET_CATEGORY[t.category]}</td>
                      <td><StatusBadge map={TICKET_STATUS_CUSTOMER} value={t.status} /></td>
                      <td className="small muted nowrap">{relative(t.updated_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
        {cfg && (
          <div className="card pad row wrap between">
            <div><strong>着急？直接联系客服微信</strong><div className="small muted">添加时请备注账号邮箱</div></div>
            <div className="row wrap">{cfg.support_contacts.map((c) => <span key={c.wechat} className="row small" style={{ ["--gap" as any]: "8px" }}>{c.label}<CopyChip value={c.wechat} label="微信号" /></span>)}</div>
          </div>
        )}
      </div>
    </>
  );
}

export function TicketNew() {
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const subs = useQuery({ queryKey: ["my-subs"], queryFn: () => api<{ items: Subscription[] }>("/api/me/subscriptions") });
  const [f, setF] = useState({
    subject: "", category: sp.get("order") ? "billing" : "technical", body: "",
    subscription_id: sp.get("subscription") ?? "", order_id: sp.get("order") ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const submit = async () => {
    setBusy(true); setErr("");
    try {
      const r = await post<{ ticket: Ticket }>("/api/me/tickets", {
        subject: f.subject, category: f.category, body: f.body,
        subscription_id: f.subscription_id ? Number(f.subscription_id) : null, order_id: f.order_id ? Number(f.order_id) : null,
      });
      toast("工单已提交");
      qc.invalidateQueries({ queryKey: ["my-tickets"] });
      nav(`/app/tickets/${r.ticket.id}`);
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead crumb={<><Link to="/app/tickets">工单</Link> / 新建</>} title="提交工单" desc="描述越具体，我们越能快速帮到你。" />
      <div className="card pad stack" style={{ maxWidth: 720 }}>
        <Callout tone="info">请勿在工单中填写任何第三方平台的密码、验证码或登录凭证，我们永远不会索要这些信息。</Callout>
        <div className="grid c2">
          <Field label="问题分类">
            <select className="select" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {Object.entries(TICKET_CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="关联订阅（可选）">
            <select className="select" value={f.subscription_id} onChange={(e) => setF({ ...f, subscription_id: e.target.value })}>
              <option value="">不关联</option>
              {subs.data?.items.map((s) => <option key={s.id} value={s.id}>{s.label || s.plan.name} · {s.sub_no}</option>)}
            </select>
          </Field>
        </div>
        {f.order_id && <div className="small muted">已关联订单 #{f.order_id}</div>}
        <Field label="主题"><input className="input" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={120} placeholder="一句话概括问题" /></Field>
        <Field label="详细描述" hint="可以包括：发生时间、操作步骤、看到的提示等">
          <textarea className="textarea" style={{ minHeight: 160 }} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={5000} />
        </Field>
        {err && <Callout tone="danger">{err}</Callout>}
        <div className="row"><Button variant="primary" loading={busy} onClick={submit} disabled={f.subject.trim().length < 2 || f.body.trim().length < 5}>提交</Button><Link to="/app/tickets" className="btn ghost">取消</Link></div>
      </div>
    </>
  );
}

export function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["ticket", id], queryFn: () => api<{ ticket: Ticket }>(`/api/me/tickets/${id}`), refetchInterval: 30_000 });
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  if (q.isLoading) return <div className="card"><LoadingBlock /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const t = q.data!.ticket;
  const send = async () => {
    setBusy(true);
    try { const r = await post<{ ticket: Ticket }>(`/api/me/tickets/${t.id}/reply`, { body }); qc.setQueryData(["ticket", id], r); setBody(""); qc.invalidateQueries({ queryKey: ["my-tickets"] }); }
    catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };
  const close = async () => {
    try { const r = await post<{ ticket: Ticket }>(`/api/me/tickets/${t.id}/close`); qc.setQueryData(["ticket", id], r); toast("工单已关闭"); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  return (
    <>
      <PageHead crumb={<><Link to="/app/tickets">工单</Link> / {t.ticket_no}</>} title={t.subject}
        desc={<>{TICKET_CATEGORY[t.category]} · 创建于 {dateTime(t.created_at)}{t.subscription_id && <> · <Link className="linkish" to={`/app/subscriptions/${t.subscription_id}`}>关联订阅</Link></>}</>}
        actions={<><StatusBadge map={TICKET_STATUS_CUSTOMER} value={t.status} />{t.status !== "closed" && <Button size="sm" variant="ghost" onClick={close}>关闭工单</Button>}</>} />
      <div className="card pad stack" style={{ maxWidth: 820, ["--gap" as any]: "22px" }}>
        <div className="chat">
          {t.messages!.map((m) => (
            <div key={m.id} className={`msg ${m.from_staff ? "them" : "me"}`}>
              <div className="meta">{m.from_staff ? m.author_name : m.author_name === user?.display_name ? "我" : m.author_name} · {dateTime(m.created_at)}</div>
              {m.body}
            </div>
          ))}
        </div>
        {t.status === "closed" ? (
          <Callout>工单已关闭。如有新问题，请 <Link to="/app/tickets/new" className="linkish">提交新工单</Link>。</Callout>
        ) : (
          <div className="stack" style={{ ["--gap" as any]: "10px" }}>
            <textarea className="textarea" value={body} onChange={(e) => setBody(e.target.value)} placeholder={t.status === "resolved" ? "问题仍未解决？回复将重新打开工单" : "补充信息或回复客服…"} maxLength={5000} aria-label="回复内容" />
            <div><Button variant="primary" loading={busy} disabled={!body.trim()} onClick={send}>发送回复</Button></div>
          </div>
        )}
      </div>
    </>
  );
}
