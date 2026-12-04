import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../lib/api";
import { IAlert, ICheck, IChevronLeft, IChevronRight, IInfo } from "./icons";

/* ------------------------------------------------------------------ Button */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "dark";
  size?: "sm" | "lg";
  loading?: boolean;
  block?: boolean;
};
export function Button({ variant = "secondary", size, loading, block, className = "", children, disabled, ...rest }: BtnProps) {
  return (
    <button
      className={`btn ${variant} ${size ?? ""} ${block ? "block" : ""} ${className}`}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading && <span className="spinner" />}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ Form fields */
export function Field({ label, hint, error, children, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {error ? <div className="error" role="alert">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  );
}

export function useFieldId() {
  return useId();
}

/* ------------------------------------------------------------------ Badge */
export function Badge({ tone = "", children, dot }: { tone?: string; children: ReactNode; dot?: boolean }) {
  return <span className={`badge ${tone}`}>{dot && <span className="dot" />}{children}</span>;
}

export function StatusBadge({ map, value }: { map: Record<string, [string, string]>; value: string }) {
  const [label, tone] = map[value] ?? [value, ""];
  return <Badge tone={tone} dot>{label}</Badge>;
}

export function SimTag({ title = "模拟环境：不涉及真实网络资源或资金" }: { title?: string }) {
  return <span className="sim-tag" title={title}>模拟</span>;
}

/* ------------------------------------------------------------------ Callout */
export function Callout({ tone = "", icon, children, title }: { tone?: "" | "warn" | "info" | "danger" | "accent"; icon?: ReactNode; title?: ReactNode; children?: ReactNode }) {
  const ic = icon ?? (tone === "warn" || tone === "danger" ? <IAlert size={17} /> : <IInfo size={17} />);
  return (
    <div className={`callout ${tone}`} role={tone === "danger" ? "alert" : undefined}>
      <span className="icon">{ic}</span>
      <div className="grow">
        {title && <div style={{ fontWeight: 600, marginBottom: children ? 2 : 0 }}>{title}</div>}
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Toasts */
type Toast = { id: number; text: string; kind: "ok" | "error" };
const ToastCtx = createContext<(text: string, kind?: Toast["kind"]) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = Date.now() + Math.random();
    setItems((xs) => [...xs.slice(-2), { id, text, kind }]);
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), kind === "error" ? 5000 : 2800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`}>
            <span className="t-icon">{t.kind === "error" ? <IAlert size={16} /> : <ICheck size={16} />}</span>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "操作失败，请稍后重试";
}

/* ------------------------------------------------------------------ Modal */
export function Modal({ open, onClose, title, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Callers pass a new onClose on every render. Reading it through a ref keeps the effect below tied to
  // `open` alone: re-running it on each keystroke used to pull focus back to the first field and break
  // Chinese IME composition in every dialog form.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.isComposing) onCloseRef.current(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => {
      // Only move focus in if the user hasn't already put it inside the dialog.
      if (!ref.current?.contains(document.activeElement)) {
        ref.current?.querySelector<HTMLElement>("input,textarea,select,button.primary,button.danger")?.focus();
      }
    }, 30);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
      prev?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? "wide" : ""}`} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} ref={ref}>
        <div className="modal-head"><h3>{title}</h3></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmation dialog with an optional required reason field. */
export function ConfirmDialog(props: {
  open: boolean; onClose: () => void; title: string; body?: ReactNode; confirmText?: string; danger?: boolean;
  reasonLabel?: string; reasonRequired?: boolean; onConfirm: (reason: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (props.open) { setReason(""); setErr(""); } }, [props.open]);
  const submit = async () => {
    if (props.reasonRequired && reason.trim().length < 2) { setErr("请填写原因（至少 2 个字）"); return; }
    setBusy(true); setErr("");
    try { await props.onConfirm(reason.trim()); props.onClose(); } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={props.open} onClose={props.onClose} title={props.title}
      footer={<>
        <Button variant="ghost" onClick={props.onClose}>取消</Button>
        <Button variant={props.danger ? "danger" : "primary"} className={props.danger ? "solid" : ""} loading={busy} onClick={submit}>{props.confirmText ?? "确认"}</Button>
      </>}>
      <div className="stack" style={{ ["--gap" as any]: "14px" }}>
        {props.body && <div className="subtle">{props.body}</div>}
        {props.reasonLabel && (
          <Field label={props.reasonLabel}>
            <textarea className="textarea" style={{ minHeight: 80 }} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
        )}
        {err && <Callout tone="danger">{err}</Callout>}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ States */
export function Empty({ title, children, icon, action }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-mark">{icon ?? <IInfo size={20} />}</div>
      <h4>{title}</h4>
      {children && <p className="small" style={{ maxWidth: 360, margin: "0 auto" }}>{children}</p>}
      {action && <div style={{ marginTop: 18 }}>{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="empty">
      <div className="empty-mark" style={{ background: "var(--brick-soft)", color: "var(--brick)" }}><IAlert size={20} /></div>
      <h4>加载失败</h4>
      <p className="small">{errMsg(error)}</p>
      {onRetry && <div style={{ marginTop: 16 }}><Button size="sm" onClick={onRetry}>重试</Button></div>}
    </div>
  );
}

export function Skeleton({ h = 16, w = "100%", style }: { h?: number; w?: number | string; style?: React.CSSProperties }) {
  return <div className="skeleton" style={{ height: h, width: w, ...style }} />;
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="stack" style={{ padding: 22, ["--gap" as any]: "12px" }} aria-busy="true" aria-label="加载中">
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} h={14} w={`${90 - i * 15}%`} />)}
    </div>
  );
}

/* ------------------------------------------------------------------ Copy */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function CopyChip({ value, label, display }: { value: string; label?: string; display?: string }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  return (
    <span className="copy-chip">
      <span style={{ overflowWrap: "anywhere" }}>{display ?? value}</span>
      <button type="button" className={done ? "done" : ""} aria-label={`复制${label ?? ""}`}
        onClick={async () => {
          const ok = await copyText(value);
          if (ok) { setDone(true); toast(`已复制${label ? label : ""}`); setTimeout(() => setDone(false), 1800); }
          else toast("复制失败，请手动选择复制", "error");
        }}>
        {done ? "已复制" : "复制"}
      </button>
    </span>
  );
}

/* ------------------------------------------------------------------ Pagination */
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pagination">
      <span>共 {total} 条{pages > 1 && ` · 第 ${page} / ${pages} 页`}</span>
      {pages > 1 && (
        <div className="row" style={{ ["--gap" as any]: "6px" }}>
          <Button size="sm" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="上一页"><IChevronLeft size={15} /></Button>
          <Button size="sm" variant="ghost" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="下一页"><IChevronRight size={15} /></Button>
        </div>
      )}
    </div>
  );
}

export function PageHead({ title, desc, actions, crumb }: { title: ReactNode; desc?: ReactNode; actions?: ReactNode; crumb?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        {crumb && <div className="crumb">{crumb}</div>}
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {actions && <div className="row wrap">{actions}</div>}
    </div>
  );
}

/** Ticks once a second; used for payment countdowns. */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(t); }, [intervalMs]);
  return now;
}
