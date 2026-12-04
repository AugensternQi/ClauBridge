import { useEffect, useRef, useState } from "react";

/** Width of an element in CSS pixels, so SVG text renders at its true size. */
function useWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { const cw = Math.round(e.contentRect.width); if (cw > 0) setW(cw); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / exp;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return step * exp;
}

function compact(v: number): string {
  if (v >= 10000) return `${(v / 10000).toLocaleString("zh-CN", { maximumFractionDigits: 1 })}万`;
  return v.toLocaleString("zh-CN");
}

/** Single-series column chart: thin rounded columns from one baseline, hairline grid,
 *  per-column hover tooltip, only the latest value labelled, and a table view. */
export function ColumnChart({ data, format, ariaLabel, height = 220 }: {
  data: { label: string; value: number; detail?: string }[];
  format: (v: number) => string;
  ariaLabel: string;
  height?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [boxRef, boxW] = useWidth<HTMLDivElement>(720);
  const W = Math.max(280, boxW), H = height, padL = 44, padR = 8, padT = 22, padB = 26;
  const max = niceMax(Math.max(...data.map((d) => Math.max(0, d.value)), 0));
  const innerW = W - padL - padR, innerH = H - padT - padB;
  const band = innerW / data.length;
  const bw = Math.min(24, band * 0.6);
  const y = (v: number) => padT + innerH - (Math.max(0, v) / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * max);

  // On narrow cards, label every other month so axis text never collides.
  const labelStep = band < 34 ? 2 : 1;

  return (
    <div ref={boxRef}>
      <div className="row" style={{ justifyContent: "flex-end", marginBottom: 6 }}>
        <button className="linkish tiny" onClick={() => setTable(!table)}>{table ? "查看图表" : "查看数据表"}</button>
      </div>
      {table ? (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>月份</th><th className="right">数值</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td className="right num">{format(d.value)}{d.detail ? <span className="muted tiny">（{d.detail}）</span> : null}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div style={{ position: "relative" }}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} style={{ display: "block", maxWidth: "100%" }} role="img" aria-label={ariaLabel}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
                <text x={padL - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-3)">{compact(t / 100)}</text>
              </g>
            ))}
            {data.map((d, i) => {
              const cx = padL + band * i + band / 2;
              const top = y(d.value);
              const h = padT + innerH - top;
              const r = Math.min(4, h);
              const x = cx - bw / 2;
              const path = h <= 0 ? "" : `M${x},${padT + innerH} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${padT + innerH} Z`;
              const last = i === data.length - 1;
              return (
                <g key={d.label} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={padL + band * i} y={padT} width={band} height={innerH + padB} fill="transparent" />
                  {hover === i && <rect x={padL + band * i + 2} y={padT} width={band - 4} height={innerH} fill="var(--bg-sunk)" opacity="0.6" />}
                  {path && <path d={path} fill="var(--accent)" opacity={hover === null || hover === i ? 1 : 0.55} />}
                  {(last || (data.length - 1 - i) % labelStep === 0) && <text x={cx} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--ink-3)">{d.label.slice(5)}月</text>}
                  {last && d.value > 0 && <text x={cx} y={top - 7} textAnchor="middle" fontSize="11.5" fill="var(--ink-2)" fontWeight="600">{format(d.value)}</text>}
                </g>
              );
            })}
            <line x1={padL} x2={W - padR} y1={padT + innerH} y2={padT + innerH} stroke="var(--line-strong)" strokeWidth="1" />
          </svg>
          {hover !== null && (
            <div className="chart-tip" style={{ left: `${((padL + band * hover + band / 2) / W) * 100}%`, top: `${(y(data[hover].value) / H) * 100}%` }}>
              <div style={{ opacity: 0.7 }}>{data[hover].label}</div>
              <div style={{ fontWeight: 600 }}>{format(data[hover].value)}</div>
              {data[hover].detail && <div style={{ opacity: 0.7 }}>{data[hover].detail}</div>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Horizontal bars with labels: share of a whole, single hue. */
export function BarList({ items, total }: { items: { label: string; value: number }[]; total: number }) {
  if (!items.length) return <p className="small muted">暂无数据</p>;
  return (
    <div className="stack" style={{ ["--gap" as any]: "12px" }}>
      {items.map((it) => {
        const pct = total ? (it.value / total) * 100 : 0;
        return (
          <div key={it.label} title={`${it.label}：${it.value}（${pct.toFixed(0)}%）`}>
            <div className="row between small"><span>{it.label}</span><span className="num muted">{it.value} · {pct.toFixed(0)}%</span></div>
            <div className="progress" style={{ height: 8, marginTop: 6 }}><span style={{ width: `${Math.max(2, pct)}%` }} /></div>
          </div>
        );
      })}
    </div>
  );
}
