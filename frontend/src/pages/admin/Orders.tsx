import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { IReceipt } from "../../components/icons";
import { Button, Callout, Empty, ErrorState, Field, LoadingBlock, Modal, PageHead, Pagination, SimTag, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, newIdempotencyKey, post, qs } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative, yuan } from "../../lib/format";
import { PRICE_TYPE } from "../../lib/pricing";
import { ORDER_KIND, ORDER_STATUS, PAY_METHOD } from "../../lib/labels";
import type { Order, Paged, Refund } from "../../lib/types";
import { DemoMark, ExportLink, SearchBox, useUrlFilters } from "./common";

export function AdminOrders() {
  const { values: f, page, set } = useUrlFilters({ q: "", status: "", kind: "", awaiting_transfer: "" });
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ["admin-orders", f, page],
    queryFn: () => api<Paged<Order>>(`/api/admin/orders${qs({ q: f.q, status: f.status, kind: f.kind, awaiting_transfer: f.awaiting_transfer === "1", page })}`),
    placeholderData: (p) => p,
  });
  return (
    <>
      <PageHead title="订单与收款" desc="确认对公转账、查看付款记录、办理退款。" actions={<ExportLink kind="orders" includeDemo />} />
      <div className="card">
        <div className="toolbar">
          <SearchBox value={f.q} onChange={(v) => set({ q: v })} placeholder="搜索订单号或邮箱" />
          <select className="select sm" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="订单状态">
            <option value="">全部状态</option>{Object.entries(ORDER_STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select className="select sm" value={f.kind} onChange={(e) => set({ kind: e.target.value })} aria-label="订单类型"><option value="">全部类型</option><option value="new">新购</option><option value="renewal">续费</option></select>
          <label className="check small"><input type="checkbox" checked={f.awaiting_transfer === "1"} onChange={(e) => set({ awaiting_transfer: e.target.checked ? "1" : "" })} />只看待确认转账</label>
        </div>
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="没有符合条件的订单" icon={<IReceipt size={20} />} /> : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>订单号</th><th>客户</th><th>内容</th><th className="right">金额</th><th>状态</th><th>付款备注</th><th>创建</th></tr></thead>
                <tbody>
                  {q.data.items.map((o) => (
                    <tr key={o.id} className="clickable" onClick={() => nav(`/admin/orders/${o.id}`)}>
                      <td><Link to={`/admin/orders/${o.id}`} className="mono small">{o.order_no}</Link> <DemoMark on={o.is_demo} /></td>
                      <td className="small">{o.user?.display_name}<div className="tiny muted">{o.user?.email}</div></td>
                      <td className="small nowrap">{ORDER_KIND[o.kind]} · {o.plan_name}</td>
                      <td className="right num">{yuan(o.amount_cents)}{o.refunded_cents > 0 && <div className="tiny muted">退 {yuan(o.refunded_cents)}</div>}</td>
                      <td><StatusBadge map={ORDER_STATUS} value={o.status} /></td>
                      <td className="small" style={{ maxWidth: 200 }}>{o.customer_note ?? <span className="muted">—</span>}</td>
                      <td className="small muted nowrap">{relative(o.created_at)}</td>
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

export function AdminOrderDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-order", id], queryFn: () => api<{ order: Order }>(`/api/admin/orders/${id}`) });
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [note, setNote] = useState("");
  const [rf, setRf] = useState({ amount: "", reason: "", terminate: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const refundKey = useRef(newIdempotencyKey());
  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const o = q.data!.order;
  const refundable = o.amount_cents - o.refunded_cents;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["admin-order", id] }); qc.invalidateQueries({ queryKey: ["admin-orders"] }); };

  const confirmPay = async () => {
    setBusy(true); setErr("");
    try { const r = await post<{ outcome: string }>(`/api/admin/orders/${o.id}/confirm-payment`, { note }); toast(r.outcome === "applied" ? "已确认收款，服务已自动开通" : "已记录"); setConfirmOpen(false); refresh(); }
    catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const doRefund = async () => {
    const cents = Math.round(Number(rf.amount) * 100);
    if (!cents || cents <= 0 || cents > refundable) { setErr(`退款金额需在 ¥0.01 – ${yuan(refundable)} 之间`); return; }
    setBusy(true); setErr("");
    try {
      await post(`/api/admin/orders/${o.id}/refund`, { amount_cents: cents, reason: rf.reason, terminate_subscription: rf.terminate }, { "Idempotency-Key": refundKey.current });
      toast("退款已办理"); setRefundOpen(false); refundKey.current = newIdempotencyKey(); refresh();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  const flagged = o.payments?.filter((p) => p.note);

  return (
    <>
      <PageHead crumb={<><Link to="/admin/orders">订单</Link> / {o.order_no}</>}
        title={<span className="row" style={{ ["--gap" as any]: "10px" }}><span className="mono">{o.order_no}</span><StatusBadge map={ORDER_STATUS} value={o.status} /><DemoMark on={o.is_demo} /></span>}
        desc={<>客户 <Link className="linkish" to={`/admin/customers/${o.user?.id}`}>{o.user?.display_name}（{o.user?.email}）</Link></>}
        actions={<>
          {can("orders.confirm_payment") && ["pending", "expired", "cancelled"].includes(o.status) && <Button variant="primary" onClick={() => { setNote(o.customer_note ? `核对客户备注：${o.customer_note}` : ""); setErr(""); setConfirmOpen(true); }}>确认收款</Button>}
          {can("refunds.manage") && ["paid", "partially_refunded"].includes(o.status) && <Button variant="danger" onClick={() => { setRf({ amount: (refundable / 100).toFixed(2), reason: "", terminate: false }); setErr(""); setRefundOpen(true); }}>办理退款</Button>}
        </>} />
      <div className="stack" style={{ ["--gap" as any]: "20px" }}>
        {o.customer_note && o.status === "pending" && <Callout tone="accent" title="客户已提交付款备注">{o.customer_note}。请核对到账后点击“确认收款”。</Callout>}
        {flagged?.map((p) => <Callout key={p.id} tone="danger" title="支付异常">{p.note}（{p.provider_txn_id}）</Callout>)}
        <div className="grid c2-ledger" style={{ alignItems: "start" }}>
          <div className="card pad">
            <dl className="kv">
              <dt>类型</dt><dd>{ORDER_KIND[o.kind]}</dd>
              <dt>方案</dt><dd>{o.plan_name} · {o.period_months} 个月</dd>
              <dt>计价</dt><dd>{PRICE_TYPE[o.price_type] ?? o.price_type}{o.regular_price_cents != null && o.price_type !== "regular" && <span className="muted">（常规价 {yuan(o.regular_price_cents)}）</span>}</dd>
              <dt>金额</dt><dd className="num">{yuan(o.amount_cents)}{o.refunded_cents > 0 && <span className="muted">（已退 {yuan(o.refunded_cents)}）</span>}</dd>
              <dt>创建</dt><dd>{dateTime(o.created_at)}</dd>
              <dt>支付期限</dt><dd>{dateTime(o.expires_at)}</dd>
              <dt>支付时间</dt><dd>{dateTime(o.paid_at)}</dd>
              <dt>付款方式</dt><dd>{o.payment_method ? PAY_METHOD[o.payment_method] ?? o.payment_method : "—"}</dd>
              {o.subscription_id && <><dt>订阅</dt><dd><Link className="linkish" to={`/admin/subscriptions/${o.subscription_id}`}>查看订阅</Link></dd></>}
            </dl>
          </div>
          <div className="card">
            <div className="card-head"><h3>资金流水</h3></div>
            {!o.payments?.length && !o.refunds?.length ? <p className="small muted" style={{ padding: 22 }}>暂无资金记录</p> : (
              <div className="table-wrap"><table className="table"><thead><tr><th>时间</th><th>类型</th><th>渠道 / 流水</th><th className="right">金额</th></tr></thead><tbody>
                {o.payments?.map((p) => <tr key={"p" + p.id}><td className="small nowrap">{dateTime(p.created_at)}</td><td className="small nowrap">{p.status === "succeeded" ? "收款" : "失败"}</td><td className="small">{PAY_METHOD[p.provider] ?? p.provider} {p.provider === "mock" && <SimTag />}<div className="tiny muted mono" style={{ wordBreak: "break-all" }}>{p.provider_txn_id}</div></td><td className="right num nowrap">{yuan(p.amount_cents)}</td></tr>)}
                {o.refunds?.map((r) => <tr key={"r" + r.id}><td className="small nowrap">{dateTime(r.created_at)}</td><td className="small nowrap">退款</td><td className="small">{r.reason}<div className="tiny muted mono">{r.refund_no}</div></td><td className="right num nowrap">-{yuan(r.amount_cents)}</td></tr>)}
              </tbody></table></div>
            )}
          </div>
        </div>
      </div>

      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="确认收款"
        footer={<><Button variant="ghost" onClick={() => setConfirmOpen(false)}>取消</Button><Button variant="primary" loading={busy} disabled={note.trim().length < 2} onClick={confirmPay}>确认已到账 {yuan(o.amount_cents)}</Button></>}>
        <div className="stack">
          <p className="small subtle">请确认已在收款账户核对到账，金额与订单一致。确认后系统会自动{o.kind === "renewal" ? "为订阅续期" : "开通订阅与服务"}，此操作会记录在审计日志中。</p>
          {o.status !== "pending" && <Callout tone="warn">该订单当前为「{ORDER_STATUS[o.status][0]}」状态。若客户确已付款，确认后仍会正常开通。</Callout>}
          <Field label="核对说明"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：工行到账，流水尾号 4821" maxLength={300} /></Field>
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
      <Modal open={refundOpen} onClose={() => setRefundOpen(false)} title="办理退款"
        footer={<><Button variant="ghost" onClick={() => setRefundOpen(false)}>取消</Button><Button variant="danger" className="solid" loading={busy} disabled={rf.reason.trim().length < 2} onClick={doRefund}>确认退款</Button></>}>
        <div className="stack">
          <p className="small subtle">可退金额 {yuan(refundable)}。{o.payment_method === "manual" ? "对公转账订单需线下打款，系统仅记录。" : "将通过原支付渠道退回（模拟）。"}</p>
          <Field label="退款金额（元）"><input className="input" type="number" min={0.01} step={0.01} max={refundable / 100} value={rf.amount} onChange={(e) => setRf({ ...rf, amount: e.target.value })} /></Field>
          <Field label="原因（客户可见）"><input className="input" value={rf.reason} onChange={(e) => setRf({ ...rf, reason: e.target.value })} maxLength={300} /></Field>
          {o.subscription_id && <label className="check"><input type="checkbox" checked={rf.terminate} onChange={(e) => setRf({ ...rf, terminate: e.target.checked })} />同时终止对应订阅（服务立即停止）</label>}
          {err && <Callout tone="danger">{err}</Callout>}
        </div>
      </Modal>
    </>
  );
}

export function AdminRefunds() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ["admin-refunds", page], queryFn: () => api<Paged<Refund & { order_no: string; user_email: string }>>(`/api/admin/refunds?page=${page}`), placeholderData: (p) => p });
  return (
    <>
      <PageHead title="退款记录" desc="所有已办理的退款。退款在订单详情页发起。" />
      <div className="card">
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="暂无退款" /> : (
          <>
            <div className="table-wrap"><table className="table"><thead><tr><th>退款单号</th><th>订单</th><th>客户</th><th>原因</th><th className="right">金额</th><th>状态</th><th>时间</th></tr></thead><tbody>
              {q.data.items.map((r) => <tr key={r.id}><td className="mono small">{r.refund_no}</td><td className="mono small"><Link className="linkish" to={`/admin/orders/${r.order_id}`}>{r.order_no}</Link></td><td className="small">{r.user_email}</td><td className="small">{r.reason}{r.terminate_subscription && <span className="badge" style={{ marginLeft: 6 }}>已终止订阅</span>}</td><td className="right num">{yuan(r.amount_cents)}</td><td><span className={`badge ${r.status === "completed" ? "green" : "red"}`}>{r.status === "completed" ? "已完成" : "失败"}</span></td><td className="small muted nowrap">{dateTime(r.created_at)}</td></tr>)}
            </tbody></table></div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={setPage} />
          </>
        ))}
      </div>
    </>
  );
}
