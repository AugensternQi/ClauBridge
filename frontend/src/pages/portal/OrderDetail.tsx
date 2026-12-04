import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ICheck, IClock } from "../../components/icons";
import { Button, Callout, ConfirmDialog, CopyChip, ErrorState, Field, LoadingBlock, PageHead, SimTag, StatusBadge, errMsg, useNow, useToast } from "../../components/ui";
import { api, post } from "../../lib/api";
import { countdown, dateTime, yuan } from "../../lib/format";
import { ORDER_KIND, ORDER_STATUS, PAY_METHOD } from "../../lib/labels";
import { PRICE_TYPE, periodUnit } from "../../lib/pricing";
import type { Order } from "../../lib/types";

type Resp = { order: Order; payment_mode: "mock" | "manual" | "live"; manual_instructions: string; support_contacts: { label: string; wechat: string }[] };

export default function OrderDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const nav = useNavigate();
  const q = useQuery({
    queryKey: ["order", id],
    queryFn: () => api<Resp>(`/api/me/orders/${id}`),
    // While waiting for a bank-transfer confirmation, poll so the page flips to "paid" by itself.
    refetchInterval: (query) => (query.state.data?.order.status === "pending" ? 8000 : false),
  });
  const [loadedAt, setLoadedAt] = useState(Date.now());
  useEffect(() => { if (q.data) setLoadedAt(Date.now()); }, [q.data]);
  const now = useNow();
  const [method, setMethod] = useState<"online" | "transfer">("online");
  const [paying, setPaying] = useState<"ok" | "fail" | null>(null);
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [payErr, setPayErr] = useState("");

  useEffect(() => { if (q.data && q.data.payment_mode !== "mock") setMethod("transfer"); }, [q.data?.payment_mode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q.data?.order.customer_note) setMethod("transfer"); }, [q.data?.order.customer_note]);

  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const { order: o, payment_mode, manual_instructions, support_contacts } = q.data!;
  const left = Math.max(0, o.seconds_to_expiry - Math.floor((now - loadedAt) / 1000));
  const refresh = () => { qc.invalidateQueries({ queryKey: ["order", id] }); qc.invalidateQueries({ queryKey: ["overview"] }); qc.invalidateQueries({ queryKey: ["unread"] }); };

  const mockPay = async (succeed: boolean) => {
    setPaying(succeed ? "ok" : "fail"); setPayErr("");
    try {
      const r = await post<{ order: Order; outcome: string }>(`/api/me/orders/${o.id}/mock-pay`, { succeed });
      if (r.outcome === "failed_recorded") setPayErr("支付未成功（模拟）。订单仍保留，你可以重新支付。");
      else toast("支付成功，服务已开通");
      refresh();
    } catch (e) { setPayErr(errMsg(e)); refresh(); } finally { setPaying(null); }
  };

  const submitNote = async () => {
    setNoteBusy(true);
    try { await post(`/api/me/orders/${o.id}/transfer-note`, { note }); toast("已提交，客服核对到账后会为你确认"); setNote(""); refresh(); }
    catch (e) { toast(errMsg(e), "error"); } finally { setNoteBusy(false); }
  };

  const pending = o.status === "pending" && left > 0;

  return (
    <>
      <PageHead
        crumb={<><Link to="/app/orders">订单</Link> / {o.order_no}</>}
        title={pending ? "完成支付" : o.status === "paid" ? "支付成功" : "订单详情"}
        actions={<StatusBadge map={ORDER_STATUS} value={o.status === "pending" && left === 0 ? "expired" : o.status} />}
      />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0,1.4fr) minmax(280px,1fr)", gap: 24, alignItems: "start" }} id="order-grid">
        <div className="stack" style={{ ["--gap" as any]: "20px" }}>
          {o.status === "paid" && (
            <div className="card pad" style={{ textAlign: "center", padding: "40px 24px" }}>
              <div style={{ width: 52, height: 52, borderRadius: "50%", background: "var(--moss-soft)", color: "var(--moss)", display: "grid", placeItems: "center", margin: "0 auto 16px" }}><ICheck size={26} /></div>
              <h2 className="serif" style={{ fontSize: 24 }}>{o.kind === "renewal" ? "续费成功" : "订阅已开通"}</h2>
              <p className="subtle" style={{ marginTop: 8 }}>支付于 {dateTime(o.paid_at)} 确认。{o.kind === "renewal" ? "有效期已自动顺延。" : "现在可以查看接入配置。"}</p>
              <div className="row" style={{ justifyContent: "center", marginTop: 22 }}>
                {o.subscription_id && <Link to={`/app/subscriptions/${o.subscription_id}`} className="btn primary">查看订阅</Link>}
                <Link to={`/app/orders/${o.id}/receipt`} className="btn secondary">查看收据</Link>
              </div>
            </div>
          )}

          {pending && (
            <div className="card">
              <div className="card-head">
                <h3>选择付款方式</h3>
                <span className="row small muted" style={{ ["--gap" as any]: "6px" }}><IClock size={15} />{o.customer_note ? "等待客服确认到账" : <>剩余 <strong className="num" style={{ color: left < 300 ? "var(--brick)" : "var(--ink)" }}>{countdown(left)}</strong></>}</span>
              </div>
              <div className="card-body stack">
                <div className="segmented" role="tablist">
                  {payment_mode === "mock" && <button role="tab" aria-pressed={method === "online"} onClick={() => setMethod("online")}>在线支付</button>}
                  <button role="tab" aria-pressed={method === "transfer"} onClick={() => setMethod("transfer")}>对公转账</button>
                </div>

                {method === "online" && payment_mode === "mock" && (
                  <div className="stack" style={{ ["--gap" as any]: "14px" }}>
                    <div style={{ border: "1px dashed #dcc48c", borderRadius: 14, padding: 22, background: "var(--ochre-soft)" }}>
                      <div className="row between" style={{ marginBottom: 10 }}>
                        <strong>模拟收银台</strong><SimTag />
                      </div>
                      <p className="small" style={{ color: "#6b4e14" }}>
                        当前为模拟环境，不会产生任何真实扣款。点击下方按钮将模拟支付渠道向系统发送一条签名回调，
                        与正式接入支付后的处理流程完全一致。
                      </p>
                      <div className="row wrap" style={{ marginTop: 16 }}>
                        <Button variant="primary" loading={paying === "ok"} disabled={!!paying} onClick={() => mockPay(true)}>模拟支付 {yuan(o.amount_cents)}</Button>
                        <Button variant="ghost" loading={paying === "fail"} disabled={!!paying} onClick={() => mockPay(false)}>模拟支付失败</Button>
                      </div>
                    </div>
                    {payErr && <Callout tone="danger">{payErr}</Callout>}
                  </div>
                )}

                {method === "transfer" && (
                  <div className="stack" style={{ ["--gap" as any]: "14px" }}>
                    <p className="subtle small" style={{ whiteSpace: "pre-wrap" }}>{manual_instructions}</p>
                    <div className="row wrap">
                      {support_contacts.map((c) => <span key={c.wechat} className="row small" style={{ ["--gap" as any]: "8px" }}>{c.label} <CopyChip value={c.wechat} label="微信号" /></span>)}
                    </div>
                    {o.customer_note ? (
                      <Callout tone="accent" title="已提交付款备注">
                        “{o.customer_note}”。客服核对到账后会立即确认订单，本页面会自动更新。订单将为你保留 72 小时。
                      </Callout>
                    ) : null}
                    <Field label={o.customer_note ? "更新付款备注" : "付款备注"} hint="例如：转账流水号后四位、付款账户名称">
                      <textarea className="textarea" style={{ minHeight: 76 }} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                    </Field>
                    <div><Button variant="primary" loading={noteBusy} disabled={note.trim().length < 2} onClick={submitNote}>我已转账，提交备注</Button></div>
                  </div>
                )}
              </div>
            </div>
          )}

          {!pending && o.status !== "paid" && (
            <Callout tone={o.status === "refunded" || o.status === "partially_refunded" ? "info" : "warn"}
              title={o.status === "cancelled" ? "订单已取消" : o.status === "pending" || o.status === "expired" ? "订单已超时关闭" : "订单已退款"}>
              {o.status === "refunded" || o.status === "partially_refunded"
                ? `已退款 ${yuan(o.refunded_cents)}，详情见账单页。`
                : <>如需继续购买，请 <Link className="linkish" to={o.subscription_id ? `/app/purchase?renew=${o.subscription_id}` : "/app/purchase"}>重新下单</Link>。如果你已经付款，请 <Link className="linkish" to={`/app/tickets/new?order=${o.id}`}>提交工单</Link>，我们会为你核实。</>}
            </Callout>
          )}

          {(o.payments?.length || o.refunds?.length) ? (
            <div className="card">
              <div className="card-head"><h3>资金记录</h3></div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>时间</th><th>类型</th><th>渠道 / 说明</th><th className="right">金额</th></tr></thead>
                  <tbody>
                    {o.payments?.map((p) => <tr key={"p" + p.id}><td>{dateTime(p.created_at)}</td><td>付款</td><td>{PAY_METHOD[p.provider] ?? p.provider}</td><td className="right num">{yuan(p.amount_cents)}</td></tr>)}
                    {o.refunds?.map((r) => <tr key={"r" + r.id}><td>{dateTime(r.created_at)}</td><td>退款</td><td>{r.reason}</td><td className="right num">-{yuan(r.amount_cents)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        <div className="card">
          <div className="card-head"><h3>订单信息</h3></div>
          <div className="card-body stack" style={{ ["--gap" as any]: "14px" }}>
            <dl className="kv" style={{ gridTemplateColumns: "80px minmax(0,1fr)" }}>
              <dt>订单号</dt><dd className="mono">{o.order_no}</dd>
              <dt>类型</dt><dd>{ORDER_KIND[o.kind]}</dd>
              <dt>方案</dt><dd>{o.plan_name} · {o.period_months} 个月</dd>
              <dt>计价</dt><dd>{PRICE_TYPE[o.price_type] ?? o.price_type}{o.price_type !== "regular" && <span className="tiny muted">（已锁定）</span>}</dd>
              {o.regular_price_cents != null && <><dt>续费价格</dt><dd>{yuan(o.regular_price_cents)} / {periodUnit(o.period_months)}<div className="tiny muted">之后续费按此价格，需手动确认，不会自动扣款</div></dd></>}
              <dt>创建时间</dt><dd>{dateTime(o.created_at)}</dd>
              {o.payment_method && <><dt>付款方式</dt><dd>{PAY_METHOD[o.payment_method] ?? o.payment_method}</dd></>}
            </dl>
            <hr className="divider" />
            <div className="row between" style={{ alignItems: "baseline" }}>
              <span className="subtle">金额</span>
              <span className="serif num" style={{ fontSize: 28 }}>{yuan(o.amount_cents)}</span>
            </div>
            {pending && <Button variant="ghost" onClick={() => setCancelOpen(true)}>取消订单</Button>}
          </div>
        </div>
      </div>
      <ConfirmDialog open={cancelOpen} onClose={() => setCancelOpen(false)} title="取消这个订单？" danger confirmText="取消订单"
        body="取消后订单无法恢复。如果你已经完成转账，请不要取消，客服会为你确认。"
        onConfirm={async () => { await post(`/api/me/orders/${o.id}/cancel`); toast("订单已取消"); refresh(); nav("/app/orders"); }} />
      <style>{`@media (max-width: 900px){ #order-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </>
  );
}
