import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { IEye, IKey, IRefresh } from "../../components/icons";
import { Button, Callout, ConfirmDialog, CopyChip, ErrorState, LoadingBlock, Modal, PageHead, SimTag, StatusBadge, errMsg, useToast } from "../../components/ui";
import { api, patch, post, put } from "../../lib/api";
import { date, dateTime, relative, yuan } from "../../lib/format";
import { EVENT, NODE_STATUS, ORDER_STATUS, SERVICE_STATUS, SUB_STATUS } from "../../lib/labels";
import type { Order, SubEvent, Subscription } from "../../lib/types";
import { periodUnit } from "../../lib/pricing";
import { SubProgress } from "./Overview";

export default function SubscriptionDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["sub", Number(id)], queryFn: () => api<{ subscription: Subscription; events: SubEvent[]; orders: Order[] }>(`/api/me/subscriptions/${id}`) });
  const [cred, setCred] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);

  if (q.isLoading) return <div className="card"><LoadingBlock rows={6} /></div>;
  if (q.isError) return <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>;
  const { subscription: s, events, orders } = q.data!;
  const svc = s.service;
  const refresh = () => { qc.invalidateQueries({ queryKey: ["sub", Number(id)] }); qc.invalidateQueries({ queryKey: ["overview"] }); };
  const canRenew = s.status !== "cancelled";

  const reveal = async () => {
    setRevealing(true);
    try { const r = await post<{ credential: string }>(`/api/me/subscriptions/${s.id}/credential/reveal`); setCred(r.credential); }
    catch (e) { toast(errMsg(e), "error"); } finally { setRevealing(false); }
  };
  const toggleReminders = async () => {
    try { await put(`/api/me/subscriptions/${s.id}/reminders`, { enabled: !s.renewal_reminders }); toast(s.renewal_reminders ? "已关闭续费提醒" : "已开启续费提醒"); refresh(); }
    catch (e) { toast(errMsg(e), "error"); }
  };
  const saveLabel = async () => {
    setBusy(true);
    try { await patch(`/api/me/subscriptions/${s.id}/label`, { label }); toast("名称已更新"); setLabelOpen(false); refresh(); }
    catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };

  return (
    <>
      <PageHead
        crumb={<><Link to="/app/subscriptions">订阅</Link> / {s.sub_no}</>}
        title={<span className="row" style={{ ["--gap" as any]: "12px" }}>{s.label || `${s.plan.name}订阅`}<button className="linkish small" onClick={() => { setLabel(s.label ?? ""); setLabelOpen(true); }}>重命名</button></span>}
        desc={<>订阅号 <span className="mono">{s.sub_no}</span> · 开始于 {date(s.started_at)}</>}
        actions={canRenew && <Link to={`/app/purchase?renew=${s.id}`} className="btn primary">{s.status === "expired" ? "续费并恢复服务" : "续费"}</Link>}
      />

      <div className="stack" style={{ ["--gap" as any]: "20px" }}>
        {s.status === "suspended" && <Callout tone="warn" title="订阅已被暂停">{s.suspended_reason}。如有疑问，请 <Link to={`/app/tickets/new?subscription=${s.id}`} className="linkish">提交工单</Link>。</Callout>}
        {s.status === "expired" && <Callout tone="danger" title="订阅已到期，服务已暂停">续费后立即恢复。{svc?.status === "terminated" ? "由于超出保留期，续费后将重新分配服务与接入凭据。" : "在保留期内续费，原有配置保持不变。"}</Callout>}
        {s.status === "cancelled" && <Callout title="订阅已终止">该订阅已于 {dateTime(s.cancelled_at)} 终止，服务已停止。如需继续使用，请购买新的订阅。</Callout>}

        <div className="grid c2" style={{ alignItems: "stretch" }}>
          <div className="sub-hero stack" style={{ ["--gap" as any]: "16px" }}>
            <div className="row between">
              <span className="small muted">有效期</span>
              <StatusBadge map={SUB_STATUS} value={s.status} />
            </div>
            <div className="row" style={{ alignItems: "baseline", ["--gap" as any]: "8px" }}>
              {s.status === "active" ? (
                <><span className="big num">{s.days_left < 1 ? s.hours_left : s.days_left}</span><span className="muted">{s.days_left < 1 ? "小时后到期" : "天后到期"}</span></>
              ) : <span className="big" style={{ fontSize: 30 }}>{SUB_STATUS[s.status]?.[0]}</span>}
            </div>
            <SubProgress s={s} />
            <dl className="kv" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
              <dt>当前方案</dt><dd>{s.plan.name}</dd>
              <dt>续费价格</dt><dd>{yuan(s.plan.price_cents)} / {periodUnit(s.plan.period_months)}<div className="tiny muted">首月优惠不适用于续费</div></dd>
              <dt>到期时间</dt><dd>{dateTime(s.current_period_end)}</dd>
              <dt>续费提醒</dt>
              <dd className="row" style={{ ["--gap" as any]: "10px" }}>
                <span>{s.renewal_reminders ? "已开启" : "已关闭"}</span>
                {s.status === "active" && <button className="linkish small nowrap" onClick={toggleReminders}>{s.renewal_reminders ? "关闭提醒" : "开启提醒"}</button>}
              </dd>
            </dl>
          </div>

          <div className="card pad stack" style={{ ["--gap" as any]: "16px" }}>
            <div className="row between">
              <span className="row" style={{ ["--gap" as any]: "8px" }}><strong>服务</strong>{svc?.simulated && <SimTag />}</span>
              {svc && <StatusBadge map={SERVICE_STATUS} value={svc.status} />}
            </div>
            {!svc ? <p className="muted small">尚未分配服务。</p> : (
              <>
                <dl className="kv" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
                  <dt>节点</dt>
                  <dd>{svc.node ? <span className="row" style={{ ["--gap" as any]: "8px" }}>{svc.node.name} · {svc.node.region}<StatusBadge map={NODE_STATUS} value={svc.node.status} /></span> : "—"}</dd>
                  <dt>凭据更新</dt><dd>{svc.credential_rotated_at ? relative(svc.credential_rotated_at) : "—"}</dd>
                </dl>
                {svc.status === "failed" && <Callout tone="warn">{svc.last_error}</Callout>}
                {svc.status === "provisioning" && s.status === "active" && (
                  <Callout tone="info">付款已确认，我们正在为你开通服务。开通完成后会通过站内通知和邮件告诉你，接入信息将显示在这里。</Callout>
                )}
                {svc.status === "active" && s.status === "active" && (
                  <div className="stack" style={{ ["--gap" as any]: "10px" }}>
                    <div className="label row" style={{ ["--gap" as any]: "6px" }}><IKey size={15} />接入凭据</div>
                    {cred ? (
                      <div className="stack" style={{ ["--gap" as any]: "8px" }}>
                        <CopyChip value={cred} label="接入凭据" />
                        <p className="tiny muted">请勿分享给他人。{svc.simulated && "模拟环境中的凭据仅用于演示，无法用于真实连接。"}</p>
                      </div>
                    ) : (
                      <div><Button size="sm" loading={revealing} onClick={reveal}><IEye size={15} />查看凭据</Button></div>
                    )}
                    <div><button className="linkish small row" style={{ ["--gap" as any]: "5px" }} onClick={() => setRotateOpen(true)}><IRefresh size={14} />{svc.provider === "manual" ? "申请重置凭据" : "重置凭据"}</button></div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        <div className="grid c2" style={{ alignItems: "start" }}>
          <div className="card">
            <div className="card-head"><h3>订阅记录</h3></div>
            <div className="card-body">
              {events.length === 0 ? <p className="muted small">暂无记录。</p> : (
                <ul className="timeline">
                  {events.map((e) => (
                    <li key={e.id}>
                      <div style={{ fontWeight: 500 }}>{EVENT[e.event] ?? e.event}{e.by_staff && <span className="tiny muted">（由客服操作）</span>}</div>
                      <div className="tiny muted">{dateTime(e.created_at)}{e.detail?.days ? ` · ${e.detail.days} 天` : ""}{e.detail?.reason ? ` · ${e.detail.reason}` : ""}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
          <div className="card">
            <div className="card-head"><h3>相关订单</h3></div>
            {orders.length === 0 ? <p className="muted small" style={{ padding: 22 }}>暂无订单。</p> : orders.map((o, i) => (
              <Link key={o.id} to={`/app/orders/${o.id}`} className="row between" style={{ padding: "13px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                <div><div className="small" style={{ fontWeight: 500 }}>{o.kind === "renewal" ? "续费" : "新购"} · {o.plan_name}</div><div className="tiny muted">{dateTime(o.created_at)}</div></div>
                <div className="row"><span className="num small">{yuan(o.amount_cents)}</span><StatusBadge map={ORDER_STATUS} value={o.status} /></div>
              </Link>
            ))}
          </div>
        </div>
        <p className="small muted">遇到问题？<Link to={`/app/tickets/new?subscription=${s.id}`} className="linkish">就这个订阅提交工单</Link></p>
      </div>

      {svc?.provider === "manual" ? (
        <ConfirmDialog open={rotateOpen} onClose={() => setRotateOpen(false)} title="申请重置接入凭据？" confirmText="提交申请"
          body="提交后客服会为你重新签发接入信息，录入后会通知你。新信息生效前，当前凭据仍可正常使用。"
          onConfirm={async () => { await post(`/api/me/subscriptions/${s.id}/credential/rotate`); toast("已提交重置申请"); refresh(); }} />
      ) : (
        <ConfirmDialog open={rotateOpen} onClose={() => setRotateOpen(false)} title="重置接入凭据？" confirmText="确认重置" danger
          body="重置后旧凭据会立即失效，所有使用旧凭据的设备需要更新配置。"
          onConfirm={async () => { await post(`/api/me/subscriptions/${s.id}/credential/rotate`); setCred(null); toast("凭据已重置"); refresh(); }} />
      )}
      <Modal open={labelOpen} onClose={() => setLabelOpen(false)} title="重命名订阅"
        footer={<><Button variant="ghost" onClick={() => setLabelOpen(false)}>取消</Button><Button variant="primary" loading={busy} onClick={saveLabel}>保存</Button></>}>
        <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="例如：研发团队 · 北京" aria-label="订阅名称" />
        <p className="tiny muted" style={{ marginTop: 8 }}>名称只对你可见，方便区分多个订阅。留空则恢复默认名称。</p>
      </Modal>
    </>
  );
}
