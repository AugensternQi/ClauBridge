import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useConfig } from "../../components/brand";
import {
  IBell, IBuilding, ICheck, IChat, IClock, IEye, IKey, ILayers, IPlus, IPulse, IShield, ISpark, ITag, IUser, IUsers, IWechat,
} from "../../components/icons";
import { CopyChip, Skeleton } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { yuan } from "../../lib/format";
import { type PlansResponse, splitHMS, useCountdown } from "../../lib/pricing";
import { PlanPrice, PriceTerms, PromoBanner } from "../../components/pricing";

export type { PublicPlan } from "../../lib/pricing";

export function usePlans() {
  return useQuery({ queryKey: ["public-plans"], queryFn: () => api<PlansResponse>("/api/public/plans"), staleTime: 60_000 });
}

export default function Home() {
  return (
    <>
      <Hero />
      <Audience />
      <Value />
      <HowItWorks />
      <Pricing />
      <Commitments />
      <Faq />
      <Contact />
    </>
  );
}

function Hero() {
  const { user } = useAuth();
  return (
    <section className="hero">
      <div className="container" style={{ display: "grid", gridTemplateColumns: "minmax(0,1.15fr) minmax(0,0.85fr)", gap: 48, alignItems: "center" }}>
        <div>
          <LaunchChip />
          <div className="eyebrow">为开发者与 AI 团队打造</div>
          <h1>让每一次连接，<br />都<em>稳定</em>而从容。</h1>
          <p className="lede">
            订阅制的专属网络连接服务：价格透明、开通自助、状态可见。到期之前提醒你，遇到问题有真人跟进——把精力留给真正重要的工作。
          </p>
          <div className="row wrap" style={{ marginTop: 34, ["--gap" as any]: "12px" }}>
            <Link to={user ? "/app/purchase" : "/register"} className="btn primary lg">申请开通</Link>
            <Link to="/#pricing" className="btn secondary lg">查看定价</Link>
          </div>
          <p className="small muted" style={{ marginTop: 18 }}>月付 / 年付自由选择 · 付款确认后开通 · 支持企业抬头收据</p>
        </div>
        <HeroArt />
      </div>
      <style>{`@media (max-width: 860px){ .hero .container{ grid-template-columns: 1fr !important; } .hero-art{ display:none; } }`}</style>
    </section>
  );
}

/** Decorative only — no data, no claims. */
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true" style={{ position: "relative" }}>
      <svg viewBox="0 0 420 420" style={{ width: "100%", height: "auto" }}>
        <defs>
          <radialGradient id="glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#c15f3c" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#c15f3c" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="210" cy="210" r="200" fill="url(#glow)" />
        {[170, 135, 100, 65].map((r, i) => (
          <circle key={r} cx="210" cy="210" r={r} fill="none" stroke="#d7cfbf" strokeWidth="1" strokeDasharray={i % 2 ? "2 6" : undefined} />
        ))}
        {[-60, -25, 10, 45].map((a, i) => (
          <ellipse key={a} cx="210" cy="210" rx={170} ry={58 + i * 22} fill="none" stroke="#c15f3c" strokeOpacity={0.18 + i * 0.12} strokeWidth="1.2"
            transform={`rotate(${a} 210 210)`} />
        ))}
        <path d="M70 290 C 140 150, 280 150, 350 130" fill="none" stroke="#c15f3c" strokeWidth="2.2" strokeLinecap="round" />
        {[[70, 290], [350, 130], [210, 182]].map(([x, y], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r="12" fill="#fffdf9" stroke="#c15f3c" strokeWidth="1.5" />
            <circle cx={x} cy={y} r="4.5" fill="#c15f3c" />
          </g>
        ))}
        <circle cx="210" cy="210" r="3" fill="#1f1e1b" />
      </svg>
    </div>
  );
}

const AUDIENCE = [
  { icon: <IUser />, title: "独立开发者", body: "拉取依赖、同步代码、查阅文档时少一些等待，多一些专注。" },
  { icon: <ISpark />, title: "AI 创业团队", body: "模型调试、数据处理和云端协作需要稳定的网络环境，按月起步、随业务调整。" },
  { icon: <ILayers />, title: "软件开发公司", body: "多个项目、多位成员，一个账号可管理多个订阅，用途与到期时间一目了然。" },
  { icon: <IBuilding />, title: "企业技术团队", body: "支持对公转账与企业抬头收据，统一采购、集中管理，流程清晰可追溯。" },
];

function Audience() {
  return (
    <section className="section tight" style={{ paddingTop: 24 }}>
      <div className="container">
        <div className="grid c4">
          {AUDIENCE.map((a) => (
            <div key={a.title} className="stack" style={{ ["--gap" as any]: "10px" }}>
              <div className="row" style={{ ["--gap" as any]: "10px", color: "var(--accent)" }}>{a.icon}<h3 style={{ fontSize: 16, color: "var(--ink)" }}>{a.title}</h3></div>
              <p className="subtle small" style={{ lineHeight: 1.75 }}>{a.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

const VALUES = [
  { icon: <ITag size={19} />, title: "价格清楚，没有隐藏费用", body: "月付与年付两种方案，金额以下单时为准，后台改价不影响已创建的订单。" },
  { icon: <IKey size={19} />, title: "开通、续费全部自助", body: "下单、支付、查看接入配置、重置凭据、续费，都可以在客户中心独立完成。" },
  { icon: <IPulse size={19} />, title: "服务状态公开可见", body: "节点健康与维护公告实时展示在状态页，有问题我们先说，而不是等你来问。" },
  { icon: <IBell size={19} />, title: "到期前提醒，不会突然中断", body: "到期前 7 / 3 / 1 天站内信与邮件提醒；到期后保留配置一段时间，续费即可恢复。" },
  { icon: <IChat size={19} />, title: "真人客服，有问必答", body: "工单与微信双渠道，问题与回复完整留档，跨班次交接也不丢上下文。" },
  { icon: <IShield size={19} />, title: "只收集必要的信息", body: "我们从不索要你在任何第三方平台的账号密码或登录凭证，接入凭据加密存储。" },
];

function Value() {
  return (
    <section className="section alt" id="value">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">为什么选择我们</div>
          <h2>一项被认真运营的技术服务</h2>
          <p>我们把你在意的事情做成默认：清楚的账单、可预期的到期、透明的状态，以及随时能找到的人。</p>
        </div>
        <div className="grid c3">
          {VALUES.map((v) => (
            <div key={v.title} className="feature">
              <div className="f-icon">{v.icon}</div>
              <h3>{v.title}</h3>
              <p>{v.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function HowItWorks() {
  return (
    <section className="section">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">开通流程</div>
          <h2>四步开始使用</h2>
        </div>
        <div className="steps">
          <div className="step"><h4>注册账号</h4><p>选择个人或企业账号，一分钟完成。</p></div>
          <div className="step"><h4>选择套餐</h4><p>月付灵活起步，年付更省心。</p></div>
          <div className="step"><h4>完成支付</h4><p>在线支付即时确认；对公转账由客服核对后确认。</p></div>
          <div className="step"><h4>确认开通</h4><p>付款确认后为你开通服务，开通进度与接入配置都在客户中心查看。</p></div>
        </div>
      </div>
    </section>
  );
}

/** Small hero notice, only while the one-hour launch offer is live. */
function LaunchChip() {
  const { data, refetch } = usePlans();
  const promo = data?.promo;
  const left = useCountdown(promo?.status === "active" ? promo.ends_at : null, data?.server_time, () => refetch());
  if (!promo || promo.status !== "active" || left <= 0) return null;
  const [h, m, s] = splitHMS(left);
  return (
    <a href="#pricing" className="launch-chip">
      <span className="launch-chip-dot" aria-hidden="true" />
      正式上线限时优惠 · 新用户首月 <strong className="num">{yuan(promo.price_cents)}</strong>
      <span className="num muted">剩余 {h}:{m}:{s}</span>
      <span aria-hidden="true">→</span>
    </a>
  );
}

function Pricing() {
  const { data, isLoading, refetch } = usePlans();
  const { user } = useAuth();
  const plans = data?.items ?? [];
  const promoPlan = plans.find((p) => p.code === data?.promo.plan_code);
  return (
    <section className="section alt" id="pricing">
      <div className="container">
        <div className="section-head" style={{ textAlign: "center", margin: "0 auto 40px" }}>
          <div className="eyebrow">定价</div>
          <h2>简单、透明的两种方案</h2>
          <p>所有方案权益一致，区别只在付款周期。首月价格仅适用于新用户的第一个月，之后按常规价格续费。</p>
        </div>
        {data && (
          <PromoBanner promo={data.promo} serverTime={data.server_time} onEnd={() => refetch()}
            introCents={promoPlan?.intro_price_cents ?? null} regularCents={promoPlan?.price_cents ?? null} />
        )}
        <div className="grid c2" style={{ maxWidth: 860, margin: "0 auto", ["--gap" as any]: "24px" }}>
          {isLoading && [0, 1].map((i) => <div key={i} className="price-card"><Skeleton h={22} w={80} /><Skeleton h={46} w={180} style={{ marginTop: 20 }} /><Skeleton h={120} style={{ marginTop: 24 }} /></div>)}
          {plans.map((p) => (
            <div key={p.id} className={`price-card ${p.is_featured ? "featured" : ""}`}>
              {p.compare && p.compare.saving_cents > 0 && (
                <span className="ribbon badge accent" style={{ height: 26, padding: "0 12px" }}>比常规月付省 {yuan(p.compare.saving_cents)} / 年</span>
              )}
              <div className="row between">
                <h3 style={{ fontSize: 19 }}>{p.name}</h3>
                {p.tagline && <span className="small muted">{p.tagline}</span>}
              </div>
              <div style={{ marginTop: 22, minHeight: 84 }}>
                <PlanPrice plan={p} />
              </div>
              <p className="small muted" style={{ marginTop: 10, minHeight: 44, lineHeight: 1.7 }}>
                {p.period_months > 1 && p.compare
                  ? <>折合 {yuan(p.monthly_equivalent_cents, { decimals: true })} / 月 · 按常规月付价 {yuan(p.compare.monthly_regular_cents)} × {p.period_months} 计约 {p.compare.zhe} 折。新用户首年也可省 {yuan(p.compare.first_period_saving_cents)}。</>
                  : <PriceTerms plan={p} />}
              </p>
              <ul>
                {p.features.map((f) => <li key={f}><ICheck size={15} />{f}</li>)}
              </ul>
              <Link to={user ? `/app/purchase?plan=${p.code}` : `/register?plan=${p.code}`} className={`btn ${p.is_featured ? "primary" : "secondary"} lg block`}>
                选择{p.name}
              </Link>
            </div>
          ))}
        </div>
        <p className="small muted" style={{ textAlign: "center", marginTop: 26 }}>
          价格以人民币计。首月价与上线限时价仅限新用户首次购买，每个账号限一次；实际金额以下单时锁定的价格为准。需要多个订阅或定制方案？<Link to="/#contact" className="linkish">联系我们</Link>
        </p>
      </div>
    </section>
  );
}

function Commitments() {
  const items = [
    { icon: <IEye />, t: "不夸大", b: "不编造用户评价、使用数据或合作背书。你在这里看到的数字都来自真实记录。" },
    { icon: <IShield />, t: "不越界", b: "我们不对任何第三方平台的账号状态或风控策略作出保证，也不提供规避平台规则的功能。" },
    { icon: <ILock />, t: "不多拿", b: "只收集提供服务所必需的信息；不会索要你在其他平台的密码、Cookie 或登录凭证。" },
    { icon: <IClock />, t: "不失联", b: "服务异常会在状态页和站内通知同步，工单全程留档，响应进度随时可查。" },
  ];
  return (
    <section className="section">
      <div className="container">
        <div className="grid" id="commit-grid" style={{ gridTemplateColumns: "minmax(0,0.9fr) minmax(0,1.1fr)", gap: 56, alignItems: "start" }}>
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div className="eyebrow">我们的承诺</div>
            <h2>信任来自克制，<br />而不是口号</h2>
            <p>我们更愿意把边界说清楚。服务仅面向合法合规的业务用途，使用者需遵守所在地法律法规及所使用平台的服务条款。</p>
            <p style={{ marginTop: 14 }}><Link to="/legal/acceptable-use" className="linkish">阅读合规使用规范 →</Link></p>
          </div>
          <div className="grid c2">
            {items.map((i) => (
              <div key={i.t} className="card pad">
                <div style={{ color: "var(--accent)", marginBottom: 12 }}>{i.icon}</div>
                <h3 style={{ fontSize: 16, marginBottom: 6 }}>{i.t}</h3>
                <p className="small subtle" style={{ lineHeight: 1.75 }}>{i.b}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 860px){ #commit-grid{ grid-template-columns:minmax(0,1fr) !important; } }`}</style>
    </section>
  );
}

function ILock() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
}

function Faq() {
  const { data } = useConfig();
  const days = data?.refund_window_days ?? 3;
  const faqs: [string, string][] = [
    ["如何开通服务？", "注册账号后在客户中心选择套餐并下单，按页面提示完成付款。客服核对到账后确认订单并为你开通服务，开通完成会通过站内通知和邮件告诉你，接入配置在订阅详情页查看。"],
    ["支持哪些付款方式？", data?.payment_mode === "mock"
      ? "当前站点处于模拟环境，在线支付为模拟流程，不会产生真实扣款。"
      : "目前支持对公转账（银行转账）：下单后按订单页的收款信息付款，客服核对到账后确认订单。在线支付暂未开放，开放后会在本页更新。"],
    ["订阅到期后会怎样？", "到期前 7 / 3 / 1 天我们会通过站内通知和邮件提醒你。到期后服务暂停，但会保留你的配置一段时间；在保留期内续费可立即恢复，无需重新配置。"],
    ["可以退款吗？", `首次购买后 ${days} 天内如无法正常使用，可提交工单申请全额退款；其他情况按剩余时长协商处理。详见退款政策。`],
    ["企业可以对公付款、开具收据吗？", "可以。注册时选择企业账号并填写开票信息，下单后选择对公转账即可。每笔已支付订单都可以在账单页查看和打印收据。"],
    ["一个账号可以持有多个订阅吗？", "可以。你可以为不同项目或团队分别购买订阅，并为每个订阅设置名称，续费和到期时间各自独立。"],
    ["你们会要求我提供其他平台的账号或密码吗？", "不会，任何时候都不会。我们的员工也不会以任何理由向你索要第三方平台的密码、验证码或登录凭证。如有人以我们的名义索要，请立即联系官方客服。"],
    ["能保证第三方平台的账号不受限制吗？", "不能，也不会做这样的承诺。各平台的账号与风控策略由平台自行决定，请遵守你所使用平台的服务条款。"],
  ];
  return (
    <section className="section alt" id="faq">
      <div className="container narrow">
        <div className="section-head">
          <div className="eyebrow">常见问题</div>
          <h2>开通之前，你可能想知道</h2>
        </div>
        <div className="faq">
          {faqs.map(([q, a]) => (
            <details key={q}>
              <summary>{q}<span className="plus"><IPlus size={18} /></span></summary>
              <div className="answer">{a}</div>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Contact() {
  const { data } = useConfig();
  const hint = "添加时请备注「开通咨询」，方便我们更快回复。";
  return (
    <section className="section" id="contact">
      <div className="container">
        <div className="card" style={{ padding: "44px", display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)", gap: 40, alignItems: "center" }} id="contact-card">
          <div>
            <div className="eyebrow">联系我们</div>
            <h2 className="serif" style={{ fontSize: 32, letterSpacing: "-0.02em" }}>有问题？直接找人聊。</h2>
            <p className="subtle" style={{ marginTop: 12 }}>
              开通咨询、企业采购或使用中的任何问题，都可以添加客服微信。已注册用户也可以直接在客户中心提交工单，进度全程可查。
            </p>
            <p className="small muted" style={{ marginTop: 14 }}>服务时间：{data?.support_hours ?? "—"}</p>
          </div>
          <div className="stack" style={{ ["--gap" as any]: "12px" }}>
            {(data?.support_contacts ?? []).map((c) => (
              <div key={c.wechat} className="row between wrap" style={{ padding: "16px 18px", border: "1px solid var(--line)", borderRadius: 14, background: "var(--surface-2)" }}>
                <div className="row" style={{ ["--gap" as any]: "12px" }}>
                  <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--moss-soft)", color: "var(--moss)", display: "grid", placeItems: "center" }}><IWechat /></span>
                  <div>
                    <div style={{ fontWeight: 500 }}>{c.label}</div>
                    <div className="tiny muted">微信号</div>
                  </div>
                </div>
                <CopyChip value={c.wechat} label="微信号" />
              </div>
            ))}
            <p className="tiny muted">{hint}</p>
            <Link to="/app/tickets/new" className="btn secondary block"><IUsers size={16} />已是客户？提交工单</Link>
          </div>
        </div>
      </div>
      <style>{`@media (max-width: 860px){ #contact-card{ grid-template-columns:minmax(0,1fr) !important; padding:28px !important; } }`}</style>
    </section>
  );
}
