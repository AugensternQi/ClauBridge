import { useQuery } from "@tanstack/react-query";
import { Callout, ErrorState, LoadingBlock, SimTag, StatusBadge } from "../../components/ui";
import { api } from "../../lib/api";
import { dateTime, relative } from "../../lib/format";
import { ANN_LEVEL, NODE_STATUS } from "../../lib/labels";

type StatusResp = {
  overall: "operational" | "degraded" | "partial_outage" | "unknown";
  simulated: boolean;
  generated_at: string;
  nodes: { id: number; name: string; region: string; status: string; simulated: boolean; last_checked_at: string | null;
    latency_ms: number | null; uptime_7d: number | null; public_note: string | null }[];
  announcements: { id: number; title: string; body: string; level: string; created_at: string; resolved_at: string | null }[];
};

const OVERALL: Record<string, [string, string, string]> = {
  operational: ["所有服务运行正常", "var(--moss)", "var(--moss-soft)"],
  degraded: ["部分服务性能下降或维护中", "var(--ochre)", "var(--ochre-soft)"],
  partial_outage: ["部分服务出现故障", "var(--brick)", "var(--brick-soft)"],
  unknown: ["暂无监测数据", "var(--ink-3)", "var(--bg-sunk)"],
};

export default function Status() {
  const q = useQuery({ queryKey: ["status"], queryFn: () => api<StatusResp>("/api/public/status"), refetchInterval: 60_000 });
  const d = q.data;
  return (
    <section className="section" style={{ paddingTop: 56 }}>
      <div className="container narrow stack" style={{ ["--gap" as any]: "24px" }}>
        <div>
          <div className="eyebrow">服务状态</div>
          <h1 className="serif" style={{ fontSize: 38, letterSpacing: "-0.02em" }}>实时服务状态</h1>
          <p className="subtle" style={{ marginTop: 10 }}>节点每 5 分钟自动检测一次，页面每分钟自动刷新。维护与故障信息会第一时间在此公布。</p>
        </div>
        {q.isLoading && <div className="card"><LoadingBlock rows={4} /></div>}
        {q.isError && <div className="card"><ErrorState error={q.error} onRetry={() => q.refetch()} /></div>}
        {d && (
          <>
            {d.simulated && (
              <Callout tone="warn" title="当前为模拟环境">
                以下节点为模拟节点，状态由系统模拟器产生，用于演示与演练；不代表真实网络设施的运行情况。
              </Callout>
            )}
            <div className="card pad row" style={{ background: OVERALL[d.overall][2], borderColor: "transparent", ["--gap" as any]: "14px" }}>
              <span style={{ width: 12, height: 12, borderRadius: "50%", background: OVERALL[d.overall][1], boxShadow: `0 0 0 5px color-mix(in srgb, ${OVERALL[d.overall][1]} 20%, transparent)` }} />
              <div className="grow">
                <div style={{ fontWeight: 600, fontSize: 17 }}>{OVERALL[d.overall][0]}</div>
                <div className="tiny muted">更新于 {dateTime(d.generated_at)}</div>
              </div>
            </div>

            {d.announcements.length > 0 && (
              <div className="stack" style={{ ["--gap" as any]: "12px" }}>
                <h2 style={{ fontSize: 17 }}>公告</h2>
                {d.announcements.map((a) => (
                  <div key={a.id} className="card pad-sm">
                    <div className="row wrap" style={{ ["--gap" as any]: "8px" }}>
                      <StatusBadge map={ANN_LEVEL} value={a.level} />
                      {a.resolved_at && <span className="badge green">已恢复</span>}
                      <strong>{a.title}</strong>
                      <span className="tiny muted" style={{ marginLeft: "auto" }}>{relative(a.created_at)}</span>
                    </div>
                    <p className="small subtle" style={{ marginTop: 8, whiteSpace: "pre-wrap" }}>{a.body}</p>
                  </div>
                ))}
              </div>
            )}

            <div className="card">
              <div className="card-head"><h3>节点</h3><span className="tiny muted">近 7 日可用率根据自动检测记录计算</span></div>
              {d.nodes.length === 0 ? (
                <p className="muted" style={{ padding: 22 }}>服务节点接入监测后，将在这里实时显示运行状态。</p>
              ) : (
                d.nodes.map((n, i) => (
                  <div key={n.id} className="row between wrap" style={{ padding: "16px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
                    <div>
                      <div className="row" style={{ ["--gap" as any]: "8px" }}><strong>{n.name}</strong>{n.simulated && <SimTag />}</div>
                      <div className="tiny muted">{n.region}{n.public_note ? ` · ${n.public_note}` : ""}</div>
                    </div>
                    <div className="row" style={{ ["--gap" as any]: "18px" }}>
                      <span className="small muted num">{n.uptime_7d !== null ? `可用率 ${n.uptime_7d}%` : "暂无记录"}</span>
                      {n.latency_ms !== null && <span className="small muted num">{n.latency_ms} ms</span>}
                      <StatusBadge map={NODE_STATUS} value={n.status} />
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
