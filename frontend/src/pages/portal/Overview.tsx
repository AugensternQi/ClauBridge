import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { IAlert, IArrowRight, IBell, ICart, IChat, IInfo, ISpark } from "../../components/icons";
import { Callout, Empty, ErrorState, LoadingBlock, PageHead, SimTag, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { countdown, date, yuan } from "../../lib/format";
import { ANN_LEVEL, SERVICE_STATUS, SUB_STATUS } from "../../lib/labels";
import type { Announcement, Order, Subscription } from "../../lib/types";

type Overview = {
  subscriptions: Subscription[]; pending_orders: Order[]; open_tickets: number; unread_notifications: number;
  actions: { kind: string; title: string; detail: string; link: string }[]; announcements: Announcement[];
};

const ACTION_ICON: Record<string, JSX.Element> = {
  pay: <ICart size={17} />, renew: <IAlert size={17} />, support: <IChat size={17} />, onboarding: <ISpark size={17} />,
  buy: <ICart size={17} />, info: <IInfo size={17} />,
};

function greeting() {
  const h = Number(new Date().toLocaleString("en-US", { timeZone: "Asia/Shanghai", hour: "numeric", hour12: false }));
  if (h < 6) return "夜深了";
  if (h < 12) return "早上好";
  if (h < 18) return "下午好";
  return "晚上好";
}

export function SubProgress({ s }: { s: Subscription }) {
  // Share of one billing period remaining (renewals can push it past 100%, so cap it).
  const periodDays = s.plan.period_months * 30.4;
  const pct = s.status === "active" ? Math.max(2, Math.min(100, (s.hours_left / 24 / periodDays) * 100)) : 0;
  const tone = s.status !== "active" ? "red" : s.days_left < 3 ? "red" : s.days_left < 7 ? "amber" : "green";
  return <div className={`progress ${tone}`} aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>;
}

export function SubCard({ s }: { s: Subscription }) {
  return (
    <Link to={`/app/subscriptions/${s.id}`} className="card pad" style={{ display: "block", transition: "border-color .15s" }}>
      <div className="row between">
        <div>
          <div style={{ fontWeight: 600 }}>{s.label || `${s.plan.name}订阅`}</div>
          <div className="tiny muted mono">{s.sub_no}</div>
        </div>
        <StatusBadge map={SUB_STATUS} value={s.status} />
      </div>
      <div className="row" style={{ alignItems: "baseline", marginTop: 20, ["--gap" as any]: "6px" }}>
        {s.status === "active" ? (
          <>
            <span className="serif num" style={{ fontSize: 34, lineHeight: 1 }}>{s.days_left < 1 ? s.hours_left : s.days_left}</span>
            <span className="muted small">{s.days_left < 1 ? "小时后到期" : "天后到期"}</span>
          </>
        ) : (
          <span className="subtle small">{s.status === "expired" ? "已到期，续费后立即恢复" : s.status === "suspended" ? "已暂停" : "已终止"}</span>
        )}
      </div>
      <div style={{ margin: "12px 0 14px" }}><SubProgress s={s} /></div>
      <div className="row between small muted">
        <span>到期 {date(s.current_period_end)}</span>
        {s.service && <span className="row" style={{ ["--gap" as any]: "6px" }}>服务 <StatusBadge map={SERVICE_STATUS} value={s.service.status} /></span>}
      </div>
    </Link>
  );
}

export default function Overview() {
  const { user } = useAuth();
  const q = useQuery({ queryKey: ["overview"], queryFn: () => api<Overview>("/api/me/overview"), refetchInterval: 60_000 });
  const d = q.data;
  return (
    <>
      <PageHead title={`${greeting()}，${user?.display_name}`} desc="这里是你的订阅、订单与支持请求的总览。" />
      {q.isLoading && <div className="card"><LoadingBlock rows={5} /></div>}
      {q.isError && <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
      {d && (
        <div className="stack" style={{ ["--gap" as any]: "28px" }}>
          {d.announcements.map((a) => (
            <Callout key={a.id} tone={a.level === "incident" ? "danger" : a.level === "maintenance" ? "warn" : "info"}
              title={<span className="row" style={{ ["--gap" as any]: "8px" }}><StatusBadge map={ANN_LEVEL} value={a.level} />{a.title}</span>}>
              <span style={{ whiteSpace: "pre-wrap" }}>{a.body}</span>
            </Callout>
          ))}

          {d.actions.length > 0 && (
            <section>
              <h2 style={{ fontSize: 16, marginBottom: 12 }}>接下来要做的</h2>
              <div className="card">
                {d.actions.map((a, i) => (
                  <Link key={i} to={a.link} className="row" style={{ padding: "16px 20px", borderTop: i ? "1px solid var(--line)" : 0, ["--gap" as any]: "14px" }}>
                    <span style={{ width: 34, height: 34, borderRadius: 10, display: "grid", placeItems: "center", background: "var(--accent-wash)", color: "var(--accent)", flexShrink: 0 }}>
                      {ACTION_ICON[a.kind] ?? <IInfo size={17} />}
                    </span>
                    <div className="grow">
                      <div style={{ fontWeight: 500 }}>{a.title}</div>
                      <div className="small muted">{a.detail}</div>
                    </div>
                    <IArrowRight size={16} />
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section>
            <div className="row between" style={{ marginBottom: 12 }}>
              <h2 style={{ fontSize: 16 }}>我的订阅</h2>
              {d.subscriptions.length > 0 && <Link to="/app/purchase" className="btn sm secondary">新增订阅</Link>}
            </div>
            {d.subscriptions.length === 0 ? (
              <div className="card">
                <Empty title="还没有订阅" icon={<ICart size={20} />} action={<Link to="/app/purchase" className="btn primary">选择套餐</Link>}>
                  选择月付或年付方案，支付完成后系统会自动为你开通服务。
                </Empty>
              </div>
            ) : (
              <div className="grid c2">{d.subscriptions.map((s) => <SubCard key={s.id} s={s} />)}</div>
            )}
          </section>

          {d.pending_orders.length > 0 && (
            <section>
              <h2 style={{ fontSize: 16, marginBottom: 12 }}>待支付订单</h2>
              <div className="card">
                {d.pending_orders.map((o, i) => (
                  <Link key={o.id} to={`/app/orders/${o.id}`} className="row between wrap" style={{ padding: "14px 20px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                    <div>
                      <div style={{ fontWeight: 500 }}>{o.plan_name} · {o.kind === "renewal" ? "续费" : "新购"}</div>
                      <div className="tiny muted mono">{o.order_no}</div>
                    </div>
                    <div className="row">
                      <span className="num" style={{ fontWeight: 600 }}>{yuan(o.amount_cents)}</span>
                      <span className="badge amber">{o.customer_note ? "等待确认到账" : `剩余 ${countdown(o.seconds_to_expiry)}`}</span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}

          <section className="grid c3">
            <Link to="/app/notifications" className="card pad stat">
              <div className="row between"><span className="stat-label">未读通知</span><IBell size={16} /></div>
              <div className="stat-value num">{d.unread_notifications}</div>
            </Link>
            <Link to="/app/tickets" className="card pad stat">
              <div className="row between"><span className="stat-label">进行中的工单</span><IChat size={16} /></div>
              <div className="stat-value num">{d.open_tickets}</div>
            </Link>
            <Link to="/status" className="card pad stat">
              <div className="row between"><span className="stat-label">服务状态</span><SimTag /></div>
              <div className="small subtle" style={{ marginTop: 10 }}>查看节点运行与维护公告 →</div>
            </Link>
          </section>
        </div>
      )}
    </>
  );
}
