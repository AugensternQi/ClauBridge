import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ICheck } from "../../components/icons";
import { Button, Callout, ConfirmDialog, ErrorState, Field, LoadingBlock, PageHead, errMsg, useToast } from "../../components/ui";
import { ApiError, api, del, post, put, patch } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateTime, relative } from "../../lib/format";

/* ------------------------------------------------------------------ Onboarding */
export function Welcome() {
  const { user, refresh } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const toast = useToast();
  const [wechat, setWechat] = useState(user?.wechat_id ?? "");
  const [useCase, setUseCase] = useState(user?.use_case ?? "");
  const [org, setOrg] = useState({ name: user?.organization?.name ?? "", billing_email: user?.organization?.billing_email ?? "", tax_id: user?.organization?.tax_id ?? "" });
  const [busy, setBusy] = useState(false);
  const isEnt = user?.account_type === "enterprise";

  const finish = async (skip = false) => {
    setBusy(true);
    try {
      if (!skip) {
        await patch("/api/me/profile", { wechat_id: wechat, use_case: useCase });
        if (isEnt && org.name.trim()) await put("/api/me/organization", { name: org.name, billing_email: org.billing_email || null, tax_id: org.tax_id || null });
      }
      await post("/api/me/onboarding/complete");
      await refresh();
      const plan = sp.get("plan");
      nav(plan ? `/app/purchase?plan=${plan}` : "/app/purchase");
    } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(false); }
  };

  return (
    <div style={{ maxWidth: 640, margin: "0 auto" }}>
      <div className="row" style={{ ["--gap" as any]: "8px", marginBottom: 22 }}>
        {["完善资料", "选择套餐", "完成支付"].map((s, i) => (
          <div key={s} className="row" style={{ ["--gap" as any]: "8px" }}>
            <span style={{ width: 24, height: 24, borderRadius: "50%", display: "grid", placeItems: "center", fontSize: 12.5, fontWeight: 600, background: i === 0 ? "var(--accent)" : "var(--bg-sunk)", color: i === 0 ? "#fff" : "var(--ink-3)" }}>{i + 1}</span>
            <span className="small" style={{ color: i === 0 ? "var(--ink)" : "var(--ink-3)" }}>{s}</span>
            {i < 2 && <span style={{ width: 28, height: 1, background: "var(--line-strong)" }} />}
          </div>
        ))}
      </div>
      <PageHead title={`欢迎，${user?.display_name}`} desc="花一分钟补充几项信息，方便客服在你需要时更快地联系和帮助你。全部可选。" />
      <div className="card pad stack">
        <Field label="微信号（可选）" hint="仅用于客服在必要时与你联系，例如核对对公转账">
          <input className="input" value={wechat} onChange={(e) => setWechat(e.target.value)} maxLength={64} />
        </Field>
        <Field label="主要使用场景（可选）" hint="例如：日常开发、模型调试、团队协作">
          <textarea className="textarea" style={{ minHeight: 80 }} value={useCase} onChange={(e) => setUseCase(e.target.value)} maxLength={300} />
        </Field>
        {isEnt && (
          <>
            <hr className="divider" />
            <strong>企业信息</strong>
            <div className="grid c2">
              <Field label="公司名称"><input className="input" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} maxLength={120} /></Field>
              <Field label="账单邮箱"><input className="input" type="email" value={org.billing_email} onChange={(e) => setOrg({ ...org, billing_email: e.target.value })} /></Field>
            </div>
            <Field label="纳税人识别号（可选）" hint="将显示在收据上"><input className="input" value={org.tax_id} onChange={(e) => setOrg({ ...org, tax_id: e.target.value })} maxLength={64} /></Field>
          </>
        )}
        <div className="row between wrap" style={{ marginTop: 6 }}>
          <button className="linkish small" onClick={() => finish(true)} disabled={busy}>跳过，直接选择套餐</button>
          <Button variant="primary" loading={busy} onClick={() => finish(false)}>保存并继续</Button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Settings */
type SessionRow = { id: number; ip: string | null; user_agent: string | null; created_at: string; last_seen_at: string; current: boolean };

function deviceName(ua: string | null): string {
  if (!ua) return "未知设备";
  const os = /iPhone|iPad/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "macOS" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  const br = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "";
  return [br, os].filter(Boolean).join(" · ") || "浏览器";
}

export function Settings() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const [p, setP] = useState({ display_name: "", wechat_id: "", use_case: "" });
  const [org, setOrg] = useState({ name: "", billing_email: "", tax_id: "", billing_address: "" });
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState("");
  const [revokeAll, setRevokeAll] = useState(false);
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api<{ items: SessionRow[] }>("/api/me/sessions") });

  useEffect(() => {
    if (!user) return;
    setP({ display_name: user.display_name, wechat_id: user.wechat_id ?? "", use_case: user.use_case ?? "" });
    if (user.organization) setOrg({ name: user.organization.name, billing_email: user.organization.billing_email ?? "", tax_id: user.organization.tax_id ?? "", billing_address: user.organization.billing_address ?? "" });
  }, [user]);

  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key);
    try { await fn(); toast(ok); await refresh(); } catch (e) { toast(errMsg(e), "error"); } finally { setBusy(null); }
  };

  const changePw = async () => {
    setPwErr("");
    if (pw.new_password !== pw.confirm) { setPwErr("两次输入的新密码不一致"); return; }
    setBusy("pw");
    try {
      await post("/api/me/password", { current_password: pw.current_password, new_password: pw.new_password });
      toast("密码已修改，其他设备已退出登录");
      setPw({ current_password: "", new_password: "", confirm: "" });
      qc.invalidateQueries({ queryKey: ["sessions"] });
    } catch (e) { setPwErr(e instanceof ApiError ? e.message : "修改失败"); } finally { setBusy(null); }
  };

  if (!user) return null;
  return (
    <>
      <PageHead title="账户与安全" desc={user.email} />
      <div className="stack" style={{ ["--gap" as any]: "20px", maxWidth: 820 }}>
        <section className="card">
          <div className="card-head"><h3>个人资料</h3></div>
          <div className="card-body stack">
            <div className="grid c2">
              <Field label="称呼"><input className="input" value={p.display_name} onChange={(e) => setP({ ...p, display_name: e.target.value })} maxLength={60} /></Field>
              <Field label="微信号"><input className="input" value={p.wechat_id} onChange={(e) => setP({ ...p, wechat_id: e.target.value })} maxLength={64} /></Field>
            </div>
            <Field label="使用场景"><input className="input" value={p.use_case} onChange={(e) => setP({ ...p, use_case: e.target.value })} maxLength={300} /></Field>
            <div><Button variant="primary" loading={busy === "profile"} disabled={!p.display_name.trim()} onClick={() => run("profile", () => patch("/api/me/profile", p), "资料已保存")}>保存</Button></div>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>企业信息</h3>{!user.organization && <span className="small muted">升级为企业账号以开具企业抬头收据</span>}</div>
          <div className="card-body stack">
            <div className="grid c2">
              <Field label="公司名称"><input className="input" value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} maxLength={120} /></Field>
              <Field label="账单邮箱"><input className="input" type="email" value={org.billing_email} onChange={(e) => setOrg({ ...org, billing_email: e.target.value })} /></Field>
              <Field label="纳税人识别号"><input className="input" value={org.tax_id} onChange={(e) => setOrg({ ...org, tax_id: e.target.value })} maxLength={64} /></Field>
              <Field label="地址"><input className="input" value={org.billing_address} onChange={(e) => setOrg({ ...org, billing_address: e.target.value })} maxLength={300} /></Field>
            </div>
            <div><Button variant="primary" loading={busy === "org"} disabled={!org.name.trim()}
              onClick={() => run("org", () => put("/api/me/organization", { name: org.name, billing_email: org.billing_email || null, tax_id: org.tax_id || null, billing_address: org.billing_address || null }), user.organization ? "企业信息已保存" : "已升级为企业账号")}>
              {user.organization ? "保存" : "升级为企业账号"}</Button></div>
            <p className="tiny muted">团队成员管理与统一账单正在规划中，如有需要请提交「企业采购」类工单。</p>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>修改密码</h3></div>
          <div className="card-body stack">
            <Field label="当前密码"><input className="input" type="password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
            <div className="grid c2">
              <Field label="新密码" hint="至少 10 位，包含两类字符"><input className="input" type="password" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field>
              <Field label="确认新密码"><input className="input" type="password" autoComplete="new-password" value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} /></Field>
            </div>
            {pwErr && <Callout tone="danger">{pwErr}</Callout>}
            <div><Button variant="primary" loading={busy === "pw"} disabled={!pw.current_password || !pw.new_password} onClick={changePw}>修改密码</Button></div>
          </div>
        </section>

        <section className="card">
          <div className="card-head"><h3>登录设备</h3><Button size="sm" variant="danger" disabled={(sessions.data?.items.length ?? 0) < 2} onClick={() => setRevokeAll(true)}>退出其他所有设备</Button></div>
          {sessions.isLoading && <LoadingBlock />}
          {sessions.isError && <ErrorState error={sessions.error} />}
          {sessions.data?.items.map((s, i) => (
            <div key={s.id} className="row between wrap" style={{ padding: "14px 22px", borderTop: i ? "1px solid var(--line)" : 0 }}>
              <div>
                <div className="row" style={{ ["--gap" as any]: "8px" }}><strong className="small">{deviceName(s.user_agent)}</strong>{s.current && <span className="badge green"><ICheck size={12} />当前设备</span>}</div>
                <div className="tiny muted">IP {s.ip ?? "—"} · 登录于 {dateTime(s.created_at)} · 最近活动 {relative(s.last_seen_at)}</div>
              </div>
              {!s.current && <Button size="sm" variant="ghost" onClick={async () => { await del(`/api/me/sessions/${s.id}`); toast("已退出该设备"); sessions.refetch(); }}>退出</Button>}
            </div>
          ))}
        </section>
        <p className="small muted">需要导出或删除账号数据？请 <Link to="/app/tickets/new" className="linkish">提交工单</Link>，我们会在核实身份后处理。</p>
      </div>
      <ConfirmDialog open={revokeAll} onClose={() => setRevokeAll(false)} title="退出其他所有设备？" confirmText="全部退出" danger
        body="除当前设备外，所有已登录的设备都需要重新登录。"
        onConfirm={async () => { const r = await post<{ revoked: number }>("/api/me/sessions/revoke-others"); toast(`已退出 ${r.revoked} 个设备`); sessions.refetch(); }} />
    </>
  );
}
