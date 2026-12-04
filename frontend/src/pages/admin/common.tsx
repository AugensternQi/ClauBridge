import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { IDownload } from "../../components/icons";
import { useAuth } from "../../lib/auth";

/** Filters live in the URL so lists are linkable, shareable and survive refresh. */
export function useUrlFilters<T extends Record<string, string>>(defaults: T) {
  const [sp, setSp] = useSearchParams();
  const values = Object.fromEntries(Object.keys(defaults).map((k) => [k, sp.get(k) ?? defaults[k]])) as T;
  const page = Number(sp.get("page") ?? 1);
  const set = (patch: Partial<T> & { page?: number }) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(patch)) {
      if (v === "" || v === undefined || v === null || (k !== "page" && v === defaults[k])) next.delete(k);
      else next.set(k, String(v));
    }
    if (!("page" in patch)) next.delete("page");
    setSp(next, { replace: true });
  };
  return { values, page, set };
}

/** Debounced text search bound to a URL filter. */
export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  useEffect(() => {
    if (v === value) return;
    const t = setTimeout(() => onChange(v), 350);
    return () => clearTimeout(t);
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input className="input sm search" type="search" placeholder={placeholder} value={v} onChange={(e) => setV(e.target.value)} aria-label={placeholder} />;
}

export function ExportLink({ kind, includeDemo }: { kind: string; includeDemo?: boolean }) {
  const { can } = useAuth();
  if (!can("data.export")) return null;
  return (
    <a className="btn sm secondary" href={`/api/admin/export/${kind}.csv${includeDemo ? "?include_demo=true" : ""}`} download>
      <IDownload size={15} />导出 CSV
    </a>
  );
}

export function DemoMark({ on }: { on?: boolean }) {
  return on ? <span className="badge outline" title="演示数据">演示</span> : null;
}
