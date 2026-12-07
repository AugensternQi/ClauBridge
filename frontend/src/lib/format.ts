const TZ = "Asia/Shanghai";

export function yuan(cents: number | null | undefined, opts: { decimals?: boolean } = {}): string {
  if (cents === null || cents === undefined) return "—";
  const v = cents / 100;
  const hasFen = cents % 100 !== 0;
  return (
    "¥" +
    v.toLocaleString("zh-CN", {
      minimumFractionDigits: opts.decimals || hasFen ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("zh-CN", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

export function date(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("zh-CN", { timeZone: TZ, year: "numeric", month: "long", day: "numeric" });
}

export function relative(iso: string | null | undefined): string {
  if (!iso) return "—";
  const diff = (Date.now() - new Date(iso).getTime()) / 1000;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? "前" : "后";
  if (abs < 60) return diff >= 0 ? "刚刚" : "即将";
  if (abs < 3600) return `${Math.round(abs / 60)} 分钟${suffix}`;
  if (abs < 86400) return `${Math.round(abs / 3600)} 小时${suffix}`;
  if (abs < 86400 * 30) return `${Math.round(abs / 86400)} 天${suffix}`;
  return date(iso);
}

export function countdown(seconds: number): string {
  if (seconds <= 0) return "已超时";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function periodLabel(months: number): string {
  if (months === 1) return "月";
  if (months === 12) return "年";
  return `${months} 个月`;
}

export function initials(name: string): string {
  return (name || "?").trim().slice(0, 1).toUpperCase();
}

/**
 * Normalise a typed amount: full-width digits and punctuation from a Chinese IME ("１２３。５", "，")
 * become ASCII, so money fields work whichever input mode is active.
 */
export function asciiNumber(v: string): string {
  return v
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[．。]/g, ".")
    .replace(/[，,\s¥￥]/g, "")
    .trim();
}

/** Yuan string → integer cents (NaN if not a number). */
export function yuanToCents(v: string): number {
  const s = asciiNumber(v);
  return /^\d+(\.\d{0,2})?$/.test(s) ? Math.round(Number(s) * 100) : NaN;
}

/** Beijing wall-clock value for <input type="datetime-local"> ⇄ ISO instant. */
export const toLocalInput = (iso: string | null | undefined) => (iso ? new Date(new Date(iso).getTime() + 8 * 3600e3).toISOString().slice(0, 16) : "");
export const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+08:00`).toISOString() : null);
