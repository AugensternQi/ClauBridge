import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

export type PublicConfig = {
  site_name: string;
  site_tagline: string;
  support_contacts: { label: string; wechat: string }[];
  support_hours: string;
  support_email: string;
  registration_open: boolean;
  sales_open: boolean;
  product_claims_verified: boolean;
  refund_window_days: number;
  reminder_days?: number[];
  maintenance_banner: string;
  manual_payment_instructions: string;
  payment_mode: "mock" | "manual" | "live";
  provisioner: "mock" | "manual" | "live";
  environment: string;
};

export function useConfig() {
  return useQuery({ queryKey: ["public-config"], queryFn: () => api<PublicConfig>("/api/public/config"), staleTime: 5 * 60_000 });
}

/** Original ClauBridge mark: an arch over a deck — a quiet, stable span between two ends. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M6.5 21.5C9.4 12.6 22.6 12.6 25.5 21.5" fill="none" stroke="#FBF6EE" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M5 21.5h22" fill="none" stroke="#FBF6EE" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M11 17v4.5M16 15.3v6.2M21 17v4.5" fill="none" stroke="#FBF6EE" strokeWidth="1.6" strokeLinecap="round" opacity=".6" />
    </svg>
  );
}

export function Brand({ to = "/", suffix }: { to?: string; suffix?: string }) {
  const { data } = useConfig();
  return (
    <Link to={to} className="brand" aria-label={`${data?.site_name ?? "ClauBridge"} 首页`}>
      <Mark />
      <span>{data?.site_name ?? "ClauBridge"}</span>
      {suffix && <span className="badge" style={{ height: 20, fontSize: 11.5 }}>{suffix}</span>}
    </Link>
  );
}

/** Persistent strip that makes a simulated (development) environment impossible to miss. */
export function EnvBanner() {
  const { data } = useConfig();
  if (!data) return null;
  const sim = data.payment_mode === "mock" || data.provisioner === "mock";
  return (
    <>
      {data.maintenance_banner && <div className="env-banner" style={{ background: "var(--slate-soft)", color: "#3c4a59", borderColor: "#d3dae2" }}>{data.maintenance_banner}</div>}
      {sim && (
        <div className="env-banner" role="note">
          当前为模拟环境：支付与服务开通均为模拟流程，不会产生真实扣款，也不会分配真实网络资源。
        </div>
      )}
    </>
  );
}
