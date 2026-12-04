import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ICart, IReceipt } from "../../components/icons";
import { Button, Empty, ErrorState, LoadingBlock, PageHead, Pagination, SimTag, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { dateTime, yuan } from "../../lib/format";
import { PRICE_TYPE } from "../../lib/pricing";
import { ORDER_KIND, ORDER_STATUS, PAY_METHOD } from "../../lib/labels";
import type { Order, Paged, Payment, Refund, Subscription } from "../../lib/types";
import { SubCard } from "./Overview";

export function Subscriptions() {
  const q = useQuery({ queryKey: ["my-subs"], queryFn: () => api<{ items: Subscription[] }>("/api/me/subscriptions") });
  return (
    <>
      <PageHead title="我的订阅" desc="每个订阅独立计费、独立到期，可分别续费。" actions={<Link to="/app/purchase" className="btn primary">新增订阅</Link>} />
      {q.isLoading && <div className="card"><LoadingBlock /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
      {q.data && (q.data.items.length === 0 ? (
        <div className="card"><Empty title="还没有订阅" icon={<ICart size={20} />} action={<Link to="/app/purchase" className="btn primary">选择套餐</Link>}>支付完成后，订阅会出现在这里。</Empty></div>
      ) : <div className="grid c2">{q.data.items.map((s) => <SubCard key={s.id} s={s} />)}</div>)}
    </>
  );
}

export function Orders() {
  const [page, setPage] = useState(1);
  const nav = useNavigate();
  const q = useQuery({ queryKey: ["my-orders", page], queryFn: () => api<Paged<Order>>(`/api/me/orders?page=${page}`), placeholderData: (p) => p });
  return (
    <>
      <PageHead title="订单" desc="所有新购与续费订单。待支付订单超时后会自动关闭。" />
      <div className="card">
        {q.isLoading && <LoadingBlock />}
        {q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
        {q.data && (q.data.items.length === 0 ? <Empty title="暂无订单" icon={<IReceipt size={20} />} action={<Link to="/app/purchase" className="btn primary">去下单</Link>} /> : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>订单号</th><th>内容</th><th>金额</th><th>状态</th><th>创建时间</th></tr></thead>
                <tbody>
                  {q.data.items.map((o) => (
                    <tr key={o.id} className="clickable" onClick={() => nav(`/app/orders/${o.id}`)}>
                      <td className="mono small"><Link to={`/app/orders/${o.id}`}>{o.order_no}</Link></td>
                      <td>{ORDER_KIND[o.kind]} · {o.plan_name}</td>
                      <td className="num">{yuan(o.amount_cents)}</td>
                      <td><StatusBadge map={ORDER_STATUS} value={o.status} /></td>
                      <td className="small muted nowrap">{dateTime(o.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} pageSize={q.data.page_size} total={q.data.total} onPage={setPage} />
          </>
        ))}
      </div>
    </>
  );
}

type BillingResp = {
  payments: (Payment & { order_no: string; order_id: number; plan_name: string })[];
  refunds: (Refund & { order_no: string })[];
  total_paid_cents: number; total_refunded_cents: number;
};

export function Billing() {
  const q = useQuery({ queryKey: ["billing"], queryFn: () => api<BillingResp>("/api/me/billing") });
  const d = q.data;
  return (
    <>
      <PageHead title="账单" desc="付款与退款的完整记录。每笔已支付订单都可以查看并打印收据。" />
      {q.isLoading && <div className="card"><LoadingBlock /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
      {d && (
        <div className="stack" style={{ ["--gap" as any]: "20px" }}>
          <div className="grid c3">
            <div className="card pad stat"><div className="stat-label">累计付款</div><div className="stat-value num">{yuan(d.total_paid_cents)}</div></div>
            <div className="card pad stat"><div className="stat-label">累计退款</div><div className="stat-value num">{yuan(d.total_refunded_cents)}</div></div>
            <div className="card pad stat"><div className="stat-label">净支出</div><div className="stat-value num">{yuan(d.total_paid_cents - d.total_refunded_cents)}</div></div>
          </div>
          <div className="card">
            <div className="card-head"><h3>付款记录</h3></div>
            {d.payments.length === 0 ? <Empty title="暂无付款记录" icon={<IReceipt size={20} />} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>时间</th><th>订单</th><th>内容</th><th>方式</th><th className="right">金额</th><th></th></tr></thead>
                  <tbody>
                    {d.payments.map((p) => (
                      <tr key={p.id}>
                        <td className="small nowrap">{dateTime(p.created_at)}</td>
                        <td className="mono small"><Link to={`/app/orders/${p.order_id}`}>{p.order_no}</Link></td>
                        <td>{p.plan_name}</td>
                        <td className="small">{PAY_METHOD[p.provider] ?? p.provider} {p.provider === "mock" && <SimTag />}</td>
                        <td className="right num">{yuan(p.amount_cents)}</td>
                        <td className="right"><Link className="linkish small" to={`/app/orders/${p.order_id}/receipt`}>收据</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          {d.refunds.length > 0 && (
            <div className="card">
              <div className="card-head"><h3>退款记录</h3></div>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>时间</th><th>退款单号</th><th>原订单</th><th>原因</th><th className="right">金额</th></tr></thead>
                  <tbody>
                    {d.refunds.map((r) => (
                      <tr key={r.id}>
                        <td className="small nowrap">{dateTime(r.created_at)}</td>
                        <td className="mono small">{r.refund_no}</td>
                        <td className="mono small"><Link to={`/app/orders/${r.order_id}`}>{r.order_no}</Link></td>
                        <td className="small">{r.reason}</td>
                        <td className="right num">-{yuan(r.amount_cents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}

type ReceiptResp = { order: Order; site_name: string; simulated: boolean;
  bill_to: { name: string; email: string; tax_id: string | null; address: string | null } };

export function Receipt() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["receipt", id], queryFn: () => api<ReceiptResp>(`/api/me/orders/${id}/receipt`) });
  if (q.isLoading) return <div className="card"><LoadingBlock /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} /></div>;
  const { order: o, site_name, bill_to, simulated } = q.data!;
  return (
    <>
      <div className="row between no-print" style={{ marginBottom: 20 }}>
        <Link to={`/app/orders/${o.id}`} className="linkish small">← 返回订单</Link>
        <Button onClick={() => window.print()}>打印 / 另存为 PDF</Button>
      </div>
      <div className="card" style={{ maxWidth: 720, margin: "0 auto", padding: "44px 48px" }}>
        <div className="row between top">
          <div>
            <div className="serif" style={{ fontSize: 28 }}>收据</div>
            <div className="small muted" style={{ marginTop: 4 }}>{site_name}</div>
          </div>
          <div style={{ textAlign: "right" }} className="small">
            <div className="mono">{o.order_no}</div>
            <div className="muted">支付于 {dateTime(o.paid_at)}</div>
          </div>
        </div>
        {simulated && <div style={{ marginTop: 18 }} className="callout warn small">此收据对应模拟支付，仅用于演示，不代表真实交易，不可作为报销凭证。</div>}
        <hr className="divider" style={{ margin: "28px 0" }} />
        <div className="grid c2">
          <div>
            <div className="tiny muted" style={{ marginBottom: 6 }}>付款方</div>
            <div style={{ fontWeight: 500 }}>{bill_to.name}</div>
            <div className="small subtle">{bill_to.email}</div>
            {bill_to.tax_id && <div className="small subtle">税号：{bill_to.tax_id}</div>}
            {bill_to.address && <div className="small subtle">{bill_to.address}</div>}
          </div>
          <div>
            <div className="tiny muted" style={{ marginBottom: 6 }}>付款方式</div>
            <div>{PAY_METHOD[o.payment_method ?? ""] ?? o.payment_method}</div>
          </div>
        </div>
        <table className="table" style={{ marginTop: 28 }}>
          <thead><tr><th>项目</th><th>周期</th><th className="right">金额</th></tr></thead>
          <tbody>
            <tr><td>{o.plan_name}订阅（{ORDER_KIND[o.kind]}{o.price_type !== "regular" ? ` · ${PRICE_TYPE[o.price_type]}` : ""}）</td><td>{o.period_months} 个月</td><td className="right num">{yuan(o.amount_cents, { decimals: true })}</td></tr>
            {o.refunded_cents > 0 && <tr><td>已退款</td><td></td><td className="right num">-{yuan(o.refunded_cents, { decimals: true })}</td></tr>}
          </tbody>
        </table>
        <div className="row between" style={{ marginTop: 18, alignItems: "baseline" }}>
          <span className="subtle">实收合计（人民币）</span>
          <span className="serif num" style={{ fontSize: 28 }}>{yuan(o.amount_cents - o.refunded_cents, { decimals: true })}</span>
        </div>
        <p className="tiny muted" style={{ marginTop: 32 }}>本收据为付款确认凭证。如需正式发票，请提交工单并提供开票信息。</p>
      </div>
    </>
  );
}
