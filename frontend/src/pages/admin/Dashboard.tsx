import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useConfig } from "../../components/brand";
import { BarList, ColumnChart } from "../../components/charts";
import { IArrowRight } from "../../components/icons";
import { Button, Callout, ErrorState, LoadingBlock, PageHead, errMsg, useToast } from "../../components/ui";
import { api, post } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, yuan } from "../../lib/format";

type Dash = {
  include_demo: boolean; generated_at: string;
  revenue: null | { total_gross_cents: number; total_refund_cents: number; total_net_cents: number; this_month_net_cents: number; last_month_net_cents: number;
    series: { month: string; gross_cents: number; refund_cents: number; net_cents: number }[] };
  mrr_cents: number | null;
  subscriptions: { active: number; suspended: number; expired: number; expiring_7d: number; churned_30d: number; plan_mix: { plan: string; count: number }[] };
  customers: { total: number; new_30d: number; paying: number; conversion_rate: number | null };
  todo: { transfers_to_confirm: number; open_tickets: number; failed_services: number; nodes_unhealthy: number; renewals_30d: number };
};

export default function Dashboard() {
  const [demo, setDemo] = useState(false);
  const production = useConfig().data?.environment === "production";
  const { can } = useAuth();
  const toast = useToast();
  const [running, setRunning] = useState(false);
  const q = useQuery({ queryKey: ["dash", demo], queryFn: () => api<Dash>(`/api/admin/dashboard?include_demo=${demo}`), refetchInterval: 120_000 });
  const d = q.data;

  const runJobs = async () => {
    setRunning(true);
    try {
      const r = await post<{ result: Record<string, number> }>("/api/admin/jobs/run");
      const x = r.result;
      toast("skipped" in x ? "另一实例正在执行任务" : `已执行：到期 ${x.subscriptions_expired} · 提醒 ${x.reminders_sent} · 关闭订单 ${x.orders_expired}`);
      q.refetch();
    } catch (e) { toast(errMsg(e), "error"); } finally { setRunning(false); }
  };

  const todos = d ? [
    { n: d.todo.transfers_to_confirm, label: "笔转账待确认", to: "/admin/orders?awaiting_transfer=1" },
    { n: d.todo.open_tickets, label: "个工单待处理", to: "/admin/tickets" },
    { n: d.todo.failed_services, label: "个服务开通异常", to: "/admin/subscriptions?service_status=failed" },
    { n: d.subscriptions.expiring_7d, label: "个订阅 7 天内到期", to: "/admin/subscriptions?expiring=7" },
    { n: d.todo.nodes_unhealthy, label: "个节点状态异常", to: "/admin/nodes" },
  ] : [];

  return (
    <>
      <PageHead title="经营概览" desc={d ? `数据更新于 ${dateTime(d.generated_at)}` : undefined}
        actions={<>
          {!production && (
            <div className="segmented" role="group" aria-label="数据范围">
              <button aria-pressed={!demo} onClick={() => setDemo(false)}>真实数据</button>
              <button aria-pressed={demo} onClick={() => setDemo(true)}>含演示数据</button>
            </div>
          )}
          {can("system.run_jobs") && <Button size="sm" loading={running} onClick={runJobs}>立即执行后台任务</Button>}
        </>} />
      {q.isLoading && <div className="card"><LoadingBlock rows={6} /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
      {d && (
        <div className="stack" style={{ ["--gap" as any]: "22px" }}>
          {demo ? <Callout tone="warn">当前统计包含演示数据，仅用于查看界面效果，请勿用于经营决策。</Callout>
            : !production && <Callout tone="info">以下指标仅统计真实记录，已排除所有标记为演示的数据。开发环境中模拟支付产生的订单也会计入，请留意区分。</Callout>}

          <div className="card">
            <div className="card-head"><h3>待办</h3></div>
            <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 0 }}>
              {todos.map((t, i) => (
                <Link key={i} to={t.to} className="row between" style={{ padding: "16px 20px", borderLeft: i ? "1px solid var(--line)" : 0 }}>
                  <span><span className="serif num" style={{ fontSize: 26, color: t.n ? "var(--accent-ink)" : "var(--ink-4)" }}>{t.n}</span> <span className="small subtle">{t.label}</span></span>
                  <IArrowRight size={15} />
                </Link>
              ))}
            </div>
          </div>

          <div className="grid c4">
            {d.revenue && <Stat label="本月净收入" value={yuan(d.revenue.this_month_net_cents)} sub={`上月 ${yuan(d.revenue.last_month_net_cents)}`} />}
            {d.mrr_cents !== null && <Stat label="月经常性收入 (MRR)" value={yuan(d.mrr_cents)} sub="按生效订阅实付金额折算" />}
            <Stat label="生效中订阅" value={String(d.subscriptions.active)} sub={`暂停 ${d.subscriptions.suspended} · 已到期 ${d.subscriptions.expired}`} />
            <Stat label="付费客户" value={String(d.customers.paying)} sub={`共 ${d.customers.total} 位客户${d.customers.conversion_rate !== null ? ` · 转化 ${d.customers.conversion_rate}%` : ""}`} />
          </div>

          <div className="grid" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr)", gap: 20 }} id="dash-grid">
            {d.revenue ? (
              <div className="card">
                <div className="card-head"><h3>近 12 个月净收入</h3><span className="tiny muted">累计净收入 {yuan(d.revenue.total_net_cents)} · 退款 {yuan(d.revenue.total_refund_cents)}</span></div>
                <div className="card-body">
                  <ColumnChart ariaLabel="近 12 个月净收入柱状图" format={(v) => yuan(v)}
                    data={d.revenue.series.map((s) => ({ label: s.month, value: s.net_cents, detail: s.refund_cents ? `收入 ${yuan(s.gross_cents)}，退款 ${yuan(s.refund_cents)}` : undefined }))} />
                </div>
              </div>
            ) : <div className="card pad"><p className="muted small">你的角色无权查看财务数据。</p></div>}
            <div className="stack" style={{ ["--gap" as any]: "20px" }}>
              <div className="card">
                <div className="card-head"><h3>生效订阅构成</h3></div>
                <div className="card-body"><BarList items={d.subscriptions.plan_mix.map((p) => ({ label: p.plan, value: p.count }))} total={d.subscriptions.active} /></div>
              </div>
              <div className="card pad stack" style={{ ["--gap" as any]: "10px" }}>
                <div className="row between small"><span className="muted">近 30 天新客户</span><strong className="num">{d.customers.new_30d}</strong></div>
                <div className="row between small"><span className="muted">近 30 天续费订单</span><strong className="num">{d.todo.renewals_30d}</strong></div>
                <div className="row between small"><span className="muted">近 30 天到期未续</span><strong className="num">{d.subscriptions.churned_30d}</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}
      <style>{`@media (max-width: 1000px){ #dash-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="card pad stat"><div className="stat-label">{label}</div><div className="stat-value num">{value}</div>{sub && <div className="stat-sub">{sub}</div>}</div>;
}
