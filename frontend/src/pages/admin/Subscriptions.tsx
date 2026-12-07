import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ILayers } from "../../components/icons";
import { Button, Callout, ConfirmDialog, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, Pagination, SimTag, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, post, qs } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { date, dateTime, relative, yuan } from "../../lib/format";
import { EVENT, NODE_STATUS, ORDER_STATUS, SERVICE_STATUS, SUB_STATUS } from "../../lib/labels";
import type { Order, Paged, SubEvent, Subscription } from "../../lib/types";
import { DemoMark, ExportLink, SearchBox, useUrlFilters } from "./common";
import { GRANT_TYPE, GrantModal } from "./OwnerActions";

export function AdminSubscriptions() {
  const { values: f, page, set } = useUrlFilters({ q: "", status: "", expiring: "", service_status: "" });
  const { can } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulk, setBulk] = useState({ days: "3", reason: "" });
  const [busy, setBusy] = useState(false);
  const [granting, setGranting] = useState(false);
  const q = useQuery({
    queryKey: ["admin-subs", f, page],
    queryFn: () => api<Paged<Subscription>>(`/api/admin/subscriptions${qs({ q: f.q, status: f.status, expiring_days: f.expiring, service_status: f.service_status, page })}`),
    placeholderData: (p) => p,
  });
  const items = q.data?.items ?? [];
  const toggle = (id: number) => { const s = new Set(selected); s.has(id) ? s.delete(id) : s.add(id); setSelected(s); };
  const allOn = items.length > 0 && items.every((s) => selected.has(s.id));

  const doBulk = async () => {
    setBusy(true);
    try {
      const r = await post<{ extended: number[]; skipped: { id: number; reason: string }[] }>("/api/admin/subscriptions/bulk-extend", { ids: [...selected], days: Number(bulk.days), reason: bulk.reason });
      toast(`已补偿 ${r.extended.length} 个订阅${r.skipped.length ? `，跳过 ${r.skipped.length} 个` : ""}`);
      setBulkOpen(false); setSelected(new Set()); q.refetch();
    } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHead title="订阅" desc="管理订阅生命周期：发放、暂停、恢复、补偿时长、终止。" actions={<>
        {can("subscriptions.grant") && <Button size="sm" onClick={() => setGranting(true)}>发放订阅</Button>}
        {can("subscriptions.manage") && selected.size > 0 && <Button size="sm" variant="primary" onClick={() => setBulkOpen(true)}>批量补偿时长（{selected.size}）</Button>}
        <ExportLink kind="subscriptions" includeDemo />
      </>} />
      <GrantModal open={granting} onClose={() => setGranting(false)} onDone={(s) => { toast(`已发放订阅 ${s.sub_no}`); nav(`/admin/subscriptions/${s.id}`); }} />
      <div className="card">
        <div className="toolbar">
          <SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="搜索订阅号、邮箱、名称" />
          <select className="select sm" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="订阅状态">
            <option value="">全部状态</option>{Object.entries(SUB_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select className="select sm" value={f.expiring} onChange={(e) => set({ expiring: e.target.value })} aria-label="到期筛选">
            <option value="">到期时间不限</option><option value="3">3 天内到期</option><option value="7">7 天内到期</option><option value="30">30 天内到期</option>
          </select>
          <select className="select sm" value={f.service_status} onChange={(e) => set({ service_status: e.target.value })} aria-label="服务状态">
            <option value="">服务状态不限</option>{Object.entries(SERVICE_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (items.length === 0 ? <Empty title="没有符合条件的订阅" icon={<ILayers size={20} />} /> : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr>
                  {can("subscriptions.manage") && <th style={{ width: 36 }}><input type="checkbox" aria-label="全选" checked={allOn} onChange={() => { const s = new Set(selected); items.forEach((i) => allOn ? s.delete(i.id) : s.add(i.id)); setSelected(s); }} /></th>}
                  <th>订阅</th><th>客户</th><th>方案</th><th>状态</th><th>服务</th><th>到期</th>
                </tr></thead>
                <tbody>
                  {items.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => nav(`/admin/subscriptions/${s.id}`)}>
                      {can("subscriptions.manage") && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`选择 ${s.sub_no}`} checked={selected.has(s.id)} onChange={() => toggle(s.id)} /></td>}
                      <td><Link to={`/admin/subscriptions/${s.id}`} className="mono small">{s.sub_no}</Link> <DemoMark on={s.is_demo} />{s.grant_type && <span className="badge outline" style={{ marginLeft: 4 }}>{GRANT_TYPE[s.grant_type][0]}</span>}{s.label && <div className="tiny muted">{s.label}</div>}</td>
                      <td className="small">{s.user?.display_name}<div className="tiny muted">{s.user?.email}</div></td>
                      <td className="small nowrap">{s.plan.name}</td>
                      <td><StatusBadge map={SUB_STATUS} value={s.status} /></td>
                      <td>{s.service ? <StatusBadge map={SERVICE_STATUS} value={s.service.status} /> : "—"}</td>
                      <td className="small nowrap" title={dateTime(s.current_period_end)}>{date(s.current_period_end)}<div className="tiny muted">{s.status === "active" ? `剩 ${s.days_left} 天` : relative(s.current_period_end)}</div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={(p) => set({ page: p })} />
          </>
        ))}
      </div>
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title={`为 ${selected.size} 个订阅补偿时长`}
        footer={<><Button variant="ghost" onClick={() => setBulkOpen(false)}>取消</Button><Button variant="primary" loading={busy} disabled={bulk.reason.trim().length < 2 || !Number(bulk.days)} onClick={doBulk}>确认补偿</Button></>}>
        <div className="stack">
          <p className="small subtle">适用于故障或维护后的统一补偿。每个订阅会收到一条站内通知，已终止的订阅会被自动跳过。</p>
          <Field label="补偿天数"><input className="input" type="number" min={1} max={366} value={bulk.days} onChange={(e) => setBulk({ ...bulk, days: e.target.value })} /></Field>
          <Field label="原因（客户可见）"><input className="input" value={bulk.reason} onChange={(e) => setBulk({ ...bulk, reason: e.target.value })} placeholder="例如：12 月 3 日香港节点故障补偿" maxLength={300} /></Field>
        </div>
      </Modal>
    </>
  );
}

export function AdminSubscriptionDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-sub", id], queryFn: () => api<{ subscription: Subscription; events: SubEvent[]; orders: Order[] }>(`/api/admin/subscriptions/${id}`) });
  const [dlg, setDlg] = useState<null | "suspend" | "cancel" | "restore" | "extend">(null);
  const [days, setDays] = useState("0");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [credOpen, setCredOpen] = useState(false);
  const [credText, setCredText] = useState("");
  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const { subscription: s, events, orders } = q.data!;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["admin-sub", id] }); qc.invalidateQueries({ queryKey: ["admin-subs"] }); };
  const act = async (path: string, body: object, ok: string) => {
    await post(`/api/admin/subscriptions/${s.id}/${path}`, body); toast(ok); refresh();
  };
  const manage = can("subscriptions.manage");
  const svc = s.service;
  const saveCred = async () => {
    setBusy(true);
    try { await act("credential", { credential: credText }, svc?.status === "active" ? "接入信息已更新，已通知客户" : "已开通并通知客户"); setCredOpen(false); setCredText(""); }
    catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHead crumb={<><Link to="/admin/subscriptions">订阅</Link> / {s.sub_no}</>}
        title={<span className="row" style={{ ["--gap" as any]: "10px" }}><span className="mono">{s.sub_no}</span><StatusBadge map={SUB_STATUS} value={s.status} /><DemoMark on={s.is_demo} /></span>}
        desc={<>客户 <Link className="linkish" to={`/admin/customers/${s.user?.id}`}>{s.user?.display_name}（{s.user?.email}）</Link></>}
        actions={manage && <>
          {s.status === "active" && <Button size="sm" onClick={() => setDlg("suspend")}>暂停</Button>}
          {s.status === "suspended" && <Button size="sm" variant="primary" onClick={() => { setDays("0"); setDlg("restore"); }}>恢复</Button>}
          {s.status !== "cancelled" && <Button size="sm" onClick={() => { setDays("3"); setReason(""); setDlg("extend"); }}>补偿时长</Button>}
          {s.status !== "cancelled" && <Button size="sm" variant="danger" onClick={() => setDlg("cancel")}>终止</Button>}
        </>} />
      <div className="stack" style={{ ["--gap" as any]: "20px" }}>
        {s.status === "suspended" && <Callout tone="warn" title="暂停原因">{s.suspended_reason}</Callout>}
        <div className="grid c2" style={{ alignItems: "start" }}>
          <div className="card pad">
            <dl className="kv">
              <dt>方案</dt><dd>{s.plan.name}</dd>
              <dt>来源</dt><dd>{s.grant_type ? <>员工发放 · {GRANT_TYPE[s.grant_type][0]}<span className="muted small">（无订单、不计收入）</span></> : "付费订单"}</dd>
              <dt>开始时间</dt><dd>{dateTime(s.started_at)}</dd>
              <dt>到期时间</dt><dd>{dateTime(s.current_period_end)} <span className="muted small">（{s.status === "active" ? `剩 ${s.days_left} 天` : relative(s.current_period_end)}）</span></dd>
              <dt>续费提醒</dt><dd>{s.renewal_reminders ? "开启" : "客户已关闭"}</dd>
              {s.cancelled_at && <><dt>终止时间</dt><dd>{dateTime(s.cancelled_at)}</dd></>}
            </dl>
          </div>
          <div className="card pad stack" style={{ ["--gap" as any]: "12px" }}>
            <div className="row between"><strong className="row" style={{ ["--gap" as any]: "8px" }}>服务 {svc?.simulated && <SimTag />}</strong>{svc && <StatusBadge map={SERVICE_STATUS} value={svc.status} />}</div>
            {svc ? (
              <dl className="kv">
                <dt>节点</dt><dd>{svc.node ? <span className="row" style={{ ["--gap" as any]: "8px" }}>{svc.node.name}<StatusBadge map={NODE_STATUS} value={svc.node.status} /></span> : "—"}</dd>
                <dt>外部标识</dt><dd className="mono small">{svc.external_ref ?? "—"}</dd>
                <dt>凭据更新</dt><dd>{dateTime(svc.credential_rotated_at)}</dd>
                {svc.last_error && <><dt>错误</dt><dd style={{ color: "var(--brick)" }}>{svc.last_error}</dd></>}
              </dl>
            ) : <p className="small muted">未分配</p>}
            {manage && s.status === "active" && svc?.provider === "manual" && ["provisioning", "active", "failed"].includes(svc.status) && (
              <div><Button size="sm" variant={svc.status === "active" ? "secondary" : "primary"} onClick={() => setCredOpen(true)}>{svc.status === "active" ? "更新接入信息" : "录入接入信息并开通"}</Button></div>
            )}
            {manage && s.status === "active" && svc?.provider !== "manual" && svc?.status !== "active" && (
              <div><Button size="sm" variant="primary" loading={busy} onClick={async () => { setBusy(true); try { await act("retry-provision", {}, "已重新尝试开通"); } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); } }}>重新开通服务</Button></div>
            )}
          </div>
        </div>
        <Modal open={credOpen} onClose={() => setCredOpen(false)} title={svc?.status === "active" ? "更新接入信息" : "录入接入信息并开通"}
          footer={<><Button variant="ghost" onClick={() => setCredOpen(false)}>取消</Button><Button variant="primary" loading={busy} disabled={credText.trim().length < 4} onClick={saveCred}>保存并通知客户</Button></>}>
          <Field label="接入信息" hint="客户在订阅详情页查看。加密保存，不写入日志；保存后客户会收到站内通知和邮件。">
            <textarea className="input" rows={5} value={credText} onChange={(e) => setCredText(e.target.value)} maxLength={2000} style={{ fontFamily: "var(--mono, monospace)" }} />
          </Field>
        </Modal>
        <div className="grid c2" style={{ alignItems: "start" }}>
          <div className="card">
            <div className="card-head"><h3>生命周期记录</h3></div>
            <div className="card-body">
              <ul className="timeline">
                {events.map((e) => (
                  <li key={e.id}>
                    <div className="small" style={{ fontWeight: 500 }}>{EVENT[e.event] ?? e.event}{e.actor && <span className="muted">（{e.actor}）</span>}</div>
                    <div className="tiny muted">{dateTime(e.created_at)}{e.detail?.reason ? ` · ${e.detail.reason}` : ""}{e.detail?.days ? ` · ${e.detail.days} 天` : ""}{e.detail?.error ? ` · ${e.detail.error}` : ""}{e.detail?.order_no ? ` · ${e.detail.order_no}` : ""}</div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h3>订单</h3></div>
            {orders.map((o, i) => (
              <Link key={o.id} to={`/admin/orders/${o.id}`} className="row between" style={{ padding: "12px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                <div><div className="mono small">{o.order_no}</div><div className="tiny muted">{o.kind === "renewal" ? "续费" : "新购"} · {dateTime(o.created_at)}</div></div>
                <div className="row"><span className="num small">{yuan(o.amount_cents)}</span><StatusBadge map={ORDER_STATUS} value={o.status} /></div>
              </Link>
            ))}
          </div>
        </div>
      </div>

      <ConfirmDialog open={dlg === "suspend"} onClose={() => setDlg(null)} title="暂停订阅" confirmText="暂停" danger reasonLabel="暂停原因（客户可见）" reasonRequired
        body="暂停后服务立即停止，有效期继续计算。续费不会解除暂停，需手动恢复。"
        onConfirm={(r) => act("suspend", { reason: r }, "订阅已暂停")} />
      <ConfirmDialog open={dlg === "cancel"} onClose={() => setDlg(null)} title="终止订阅" confirmText="终止" danger reasonLabel="终止原因（客户可见）" reasonRequired
        body="终止后服务立即注销且无法恢复，客户也无法再为此订阅续费。如需退款，请在对应订单中办理。"
        onConfirm={(r) => act("cancel", { reason: r }, "订阅已终止")} />
      <Modal open={dlg === "restore"} onClose={() => setDlg(null)} title="恢复订阅"
        footer={<><Button variant="ghost" onClick={() => setDlg(null)}>取消</Button><Button variant="primary" loading={busy} onClick={async () => { setBusy(true); try { await act("restore", { compensate_days: Number(days) || 0 }, "订阅已恢复"); setDlg(null); } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); } }}>恢复</Button></>}>
        <Field label="同时补偿天数（可选）" hint="用于抵扣暂停期间损失的时长。若恢复时已过到期日，订阅将变为已到期。">
          <input className="input" type="number" min={0} max={366} value={days} onChange={(e) => setDays(e.target.value)} />
        </Field>
      </Modal>
      <Modal open={dlg === "extend"} onClose={() => setDlg(null)} title="补偿时长"
        footer={<><Button variant="ghost" onClick={() => setDlg(null)}>取消</Button><Button variant="primary" loading={busy} disabled={reason.trim().length < 2 || !Number(days)} onClick={async () => { setBusy(true); try { await act("extend", { days: Number(days), reason }, "已补偿时长"); setDlg(null); } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); } }}>确认</Button></>}>
        <div className="stack">
          <Field label="天数"><input className="input" type="number" min={1} max={366} value={days} onChange={(e) => setDays(e.target.value)} /></Field>
          <Field label="原因（客户可见）"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
          {s.status === "expired" && <Callout tone="info">该订阅已到期，补偿后将从现在起计算并重新生效。</Callout>}
        </div>
      </Modal>
    </>
  );
}
