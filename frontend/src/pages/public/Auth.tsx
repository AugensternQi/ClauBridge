import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Brand, useConfig } from "../../components/brand";
import { Button, Callout, Field } from "../../components/ui";
import { ApiError, post } from "../../lib/api";
import { useAuth, type Me } from "../../lib/auth";
import { asciiNumber } from "../../lib/format";

const EMAIL_RE = /^\S+@\S+\.\S+$/;

/**
 * Email verification code input with a send / resend button. The server decides validity and expiry;
 * this only enforces the resend wait it is told about.
 */
function CodeField({ email, endpoint, value, onChange, error, sentHint }: {
  email: string; endpoint: string; value: string; onChange: (v: string) => void; error?: string;
  sentHint: (email: string, minutes: number) => string;
}) {
  const [left, setLeft] = useState(0);
  const [sending, setSending] = useState(false);
  const [hint, setHint] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    if (left <= 0) return;
    const t = window.setTimeout(() => setLeft((n) => n - 1), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  const send = async () => {
    if (!EMAIL_RE.test(email.trim())) { setErr("请先填写有效的邮箱地址"); return; }
    setSending(true); setErr("");
    try {
      const r = await post<{ resend_after: number; expires_in: number }>(endpoint, { email: email.trim() });
      setLeft(r.resend_after);
      setHint(sentHint(email.trim(), Math.round(r.expires_in / 60)));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "发送失败，请稍后重试");
    } finally { setSending(false); }
  };
  return (
    <Field label="邮箱验证码" htmlFor="code" error={error || err} hint={hint || "点击“发送验证码”，然后查收邮件"}>
      <div className="row" style={{ ["--gap" as any]: "8px" }}>
        <input id="code" className={`input grow ${error ? "invalid" : ""}`} inputMode="numeric" autoComplete="one-time-code"
          maxLength={6} placeholder="6 位数字" value={value}
          onChange={(e) => onChange(asciiNumber(e.target.value).replace(/\D/g, "").slice(0, 6))} />
        <Button type="button" variant="secondary" className="nowrap" loading={sending} disabled={left > 0} onClick={send}>
          {left > 0 ? `重新发送（${left} 秒）` : hint ? "重新发送" : "发送验证码"}
        </Button>
      </div>
    </Field>
  );
}

function AuthShell({ children }: { children: ReactNode }) {
  const { data } = useConfig();
  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <Brand />
        <div>
          <p className="quote">“好的基础设施，是让人察觉不到它的存在。”</p>
          <p style={{ marginTop: 18, color: "#a8a194", fontSize: 14 }}>{data?.site_tagline}</p>
        </div>
        <div style={{ fontSize: 13, color: "#8d877b" }}>
          {data?.payment_mode === "mock" && "当前为模拟环境 · 不会产生真实扣款"}
        </div>
        <svg viewBox="0 0 400 400" style={{ position: "absolute", right: -120, bottom: -120, width: 420, opacity: 0.18 }} aria-hidden="true">
          {[180, 140, 100, 60].map((r) => <circle key={r} cx="200" cy="200" r={r} fill="none" stroke="#c15f3c" />)}
        </svg>
      </aside>
      <main className="auth-main">
        <div className="auth-card">
          <div style={{ marginBottom: 32 }} className="auth-mobile-brand"><Brand /></div>
          {children}
        </div>
      </main>
      <style>{`@media (min-width: 901px){ .auth-mobile-brand{ display:none; } }`}</style>
    </div>
  );
}

function safeNext(next: string | null, user: Me): string {
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return user.is_staff ? "/admin" : user.onboarded ? "/app" : "/app/welcome";
}

export function Login() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (user) return <Navigate to={safeNext(sp.get("next"), user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const r = await post<{ user: Me }>("/api/auth/login", { email, password });
      qc.setQueryData(["me"], r);
      nav(safeNext(sp.get("next"), r.user), { replace: true });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "登录失败，请稍后重试");
    } finally { setBusy(false); }
  };

  return (
    <AuthShell>
      <h1>欢迎回来</h1>
      <p className="subtle" style={{ marginBottom: 28 }}>登录以管理你的订阅与账单。</p>
      <form className="stack" onSubmit={submit} noValidate>
        <Field label="邮箱" htmlFor="email">
          <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
        </Field>
        <Field label="密码" htmlFor="password" hint={<Link to="/forgot-password" className="linkish">忘记密码？</Link>}>
          <input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {err && <Callout tone="danger">{err}</Callout>}
        <Button variant="primary" size="lg" block loading={busy} type="submit" disabled={!email || !password}>登录</Button>
      </form>
      <p className="small muted" style={{ marginTop: 24, textAlign: "center" }}>还没有账号？<Link to="/register" className="linkish">申请开通</Link></p>
    </AuthShell>
  );
}

export function Register() {
  const { user } = useAuth();
  const { data: cfg } = useConfig();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const [f, setF] = useState({ email: "", email_code: "", password: "", display_name: "", account_type: "individual" as "individual" | "enterprise", company_name: "", agree_terms: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [fieldErr, setFieldErr] = useState<Record<string, string>>({});
  if (user) {
    const plan = sp.get("plan");
    return <Navigate to={user.onboarded ? "/app" : `/app/welcome${plan ? `?plan=${plan}` : ""}`} replace />;
  }
  const set = (k: keyof typeof f) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });

  const pwHint = f.password.length === 0 ? "至少 10 位，包含字母、数字、符号中的两类" : f.password.length < 10 ? `还差 ${10 - f.password.length} 位` : "长度符合要求";

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const fe: Record<string, string> = {};
    if (!f.display_name.trim()) fe.display_name = "请填写称呼";
    if (!EMAIL_RE.test(f.email)) fe.email = "请输入有效的邮箱地址";
    if (!/^\d{6}$/.test(f.email_code)) fe.email_code = "请输入邮件中的 6 位验证码";
    if (f.password.length < 10) fe.password = "密码至少需要 10 个字符";
    if (f.account_type === "enterprise" && !f.company_name.trim()) fe.company_name = "请填写公司名称";
    setFieldErr(fe);
    if (Object.keys(fe).length) return;
    if (!f.agree_terms) { setErr("请先阅读并同意服务条款与隐私政策"); return; }
    setBusy(true); setErr("");
    try {
      const r = await post<{ user: Me }>("/api/auth/register", f);
      qc.setQueryData(["me"], r);  // the guard above then routes to onboarding
    } catch (e) {
      if (e instanceof ApiError && e.code === "invalid_code") setFieldErr({ email_code: e.message });
      else if (e instanceof ApiError) { setErr(e.message); setFieldErr(e.fields); } else setErr("注册失败，请稍后重试");
    } finally { setBusy(false); }
  };

  if (cfg && !cfg.registration_open) {
    return <AuthShell><h1>暂停注册</h1><p className="subtle">当前暂停开放注册。如需开通，请通过官网联系客服。</p><Link to="/#contact" className="btn secondary" style={{ marginTop: 20 }}>联系客服</Link></AuthShell>;
  }

  return (
    <AuthShell>
      <h1>创建账号</h1>
      <p className="subtle" style={{ marginBottom: 24 }}>注册后即可选择套餐，付款确认后为你开通。</p>
      <form className="stack" onSubmit={submit} noValidate>
        <div className="segmented" role="group" aria-label="账号类型" style={{ alignSelf: "flex-start" }}>
          <button type="button" aria-pressed={f.account_type === "individual"} onClick={() => setF({ ...f, account_type: "individual" })}>个人</button>
          <button type="button" aria-pressed={f.account_type === "enterprise"} onClick={() => setF({ ...f, account_type: "enterprise" })}>企业</button>
        </div>
        <Field label="称呼" htmlFor="dn" error={fieldErr.display_name}>
          <input id="dn" className={`input ${fieldErr.display_name ? "invalid" : ""}`} value={f.display_name} onChange={set("display_name")} maxLength={60} autoComplete="name" placeholder="我们该如何称呼你" />
        </Field>
        {f.account_type === "enterprise" && (
          <Field label="公司名称" htmlFor="co" error={fieldErr.company_name} hint="用于企业账号与收据抬头，之后可修改">
            <input id="co" className={`input ${fieldErr.company_name ? "invalid" : ""}`} value={f.company_name} onChange={set("company_name")} maxLength={120} autoComplete="organization" />
          </Field>
        )}
        <Field label="邮箱" htmlFor="em" error={fieldErr.email} hint="用于登录、接收到期提醒和账单通知">
          <input id="em" className={`input ${fieldErr.email ? "invalid" : ""}`} type="email" value={f.email} onChange={set("email")} autoComplete="email" />
        </Field>
        <CodeField email={f.email} endpoint="/api/auth/register/send-code" value={f.email_code} error={fieldErr.email_code}
          onChange={(v) => setF((x) => ({ ...x, email_code: v }))}
          sentHint={(em, m) => `验证码已发送至 ${em}，${m} 分钟内有效。没收到请检查垃圾邮件。`} />
        <Field label="密码" htmlFor="pw" error={fieldErr.password} hint={pwHint}>
          <input id="pw" className={`input ${fieldErr.password ? "invalid" : ""}`} type="password" value={f.password} onChange={set("password")} autoComplete="new-password" />
        </Field>
        <label className="check">
          <input type="checkbox" checked={f.agree_terms} onChange={set("agree_terms")} />
          <span>我已阅读并同意 <Link to="/legal/terms" target="_blank" className="linkish">服务条款</Link>、<Link to="/legal/privacy" target="_blank" className="linkish">隐私政策</Link> 与 <Link to="/legal/acceptable-use" target="_blank" className="linkish">合规使用规范</Link></span>
        </label>
        {err && <Callout tone="danger">{err}</Callout>}
        <Button variant="primary" size="lg" block loading={busy} type="submit">创建账号</Button>
      </form>
      <p className="small muted" style={{ marginTop: 24, textAlign: "center" }}>已有账号？<Link to="/login" className="linkish">直接登录</Link></p>
    </AuthShell>
  );
}

export function ForgotPassword() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [codeErr, setCodeErr] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => { if (done) { const t = setTimeout(() => nav("/login"), 2500); return () => clearTimeout(t); } }, [done, nav]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setErr(""); setCodeErr("");
    if (!EMAIL_RE.test(email.trim())) { setErr("请输入有效的邮箱地址"); return; }
    if (!/^\d{6}$/.test(code)) { setCodeErr("请输入邮件中的 6 位验证码"); return; }
    if (pw.length < 10) { setErr("新密码至少需要 10 个字符"); return; }
    if (pw !== pw2) { setErr("两次输入的密码不一致"); return; }
    setBusy(true);
    try { await post("/api/auth/reset-password", { email: email.trim(), code, new_password: pw }); setDone(true); }
    catch (e) {
      if (e instanceof ApiError && e.code === "invalid_code") setCodeErr(e.message);
      else setErr(e instanceof ApiError ? e.message : "重置失败，请稍后重试");
    } finally { setBusy(false); }
  };
  return (
    <AuthShell>
      <h1>找回密码</h1>
      {done ? (
        <Callout tone="accent" title="密码已重置">所有设备上的登录已退出，正在前往登录页…</Callout>
      ) : (
        <>
          <p className="subtle" style={{ marginBottom: 24 }}>输入注册邮箱获取验证码，验证后设置新密码。</p>
          <form className="stack" onSubmit={submit} noValidate>
            <Field label="邮箱" htmlFor="em"><input id="em" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
            <CodeField email={email} endpoint="/api/auth/forgot-password" value={code} onChange={setCode} error={codeErr}
              sentHint={(em, m) => `如果 ${em} 已注册，验证码会发送到该邮箱，${m} 分钟内有效。没收到请检查垃圾邮件。`} />
            <Field label="新密码" htmlFor="p1" hint="至少 10 位，包含字母、数字、符号中的两类"><input id="p1" className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
            <Field label="再次输入新密码" htmlFor="p2"><input id="p2" className="input" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>
            {err && <Callout tone="danger">{err}</Callout>}
            <Button variant="primary" size="lg" block loading={busy} type="submit">重置密码</Button>
          </form>
          <p className="small muted" style={{ marginTop: 24, textAlign: "center" }}><Link to="/login" className="linkish">返回登录</Link></p>
        </>
      )}
    </AuthShell>
  );
}

/** Reset now uses an emailed code on the 找回密码 page; old reset links land there. */
export function ResetPassword() {
  return <Navigate to="/forgot-password" replace />;
}
