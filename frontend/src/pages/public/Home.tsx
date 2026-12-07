import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useConfig } from "../../components/brand";
import { IChat, ICheck, IClock, IEye, IKey, IPlus, IShield, IUsers, IWechat } from "../../components/icons";
import { CopyChip, Skeleton } from "../../components/ui";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { yuan } from "../../lib/format";
import { type PlansResponse, type PublicPlan, groupByCategory, splitHMS, useCountdown } from "../../lib/pricing";
import { CampaignBanner, PlanPrice, PriceTerms, PromoBanner } from "../../components/pricing";

export type { PublicPlan } from "../../lib/pricing";

export function usePlans() {
  return useQuery({ queryKey: ["public-plans"], queryFn: () => api<PlansResponse>("/api/public/plans"), staleTime: 60_000 });
}

/** The four hardware claims are shown as facts only after the owner marks them verified in settings. */
function useClaimsVerified() {
  return useConfig().data?.product_claims_verified ?? false;
}

export default function Home() {
  return (
    <>
      <Hero />
      <Facts />
      <Compare />
      <HowItWorks />
      <Pricing />
      <Commitments />
      <Faq />
      <Contact />
    </>
  );
}

/* ------------------------------------------------------------------ Hero */

function Hero() {
  const { user } = useAuth();
  const verified = useClaimsVerified();
  return (
    <section className="hero hero-product">
      <div className="container hero-grid">
        <div className="hero-copy">
          <LaunchChip />
          {!verified && <span className="plan-note">产品规划中 · 具体规格以正式开售公告为准</span>}
          <div className="eyebrow">独享实体设备 · 美国机房</div>
          <h1>一台只属于你的<br /><em>Mac mini</em>。</h1>
          <p className="lede">
            ClauBridge 为每位客户在美国机房单独配置一台实体 Mac mini。你通过远程连接使用一套完整、独立的 macOS 环境，硬件不与任何人共用。
          </p>
          <div className="row wrap hero-cta">
            <Link to={user ? "/app/purchase" : "/register"} className="btn primary lg">{user ? "查看可选配置" : "注册账号"}</Link>
            <Link to="/#compare" className="btn secondary lg">了解独享的区别</Link>
          </div>
          <p className="small muted hero-meta">人民币计价 · 付款确认后由专人交付 · 支持企业对公付款</p>
        </div>
        <MacMiniVisual />
      </div>
    </section>
  );
}

/**
 * Original illustration of a compact desktop computer in the Mac mini form factor (no Apple artwork or logo).
 * Decorative only: it carries no claims, so it is hidden from assistive technology.
 */
function MacMiniVisual() {
  return (
    <div className="device-visual" aria-hidden="true">
      <svg viewBox="40 70 480 320" role="presentation">
        <defs>
          <radialGradient id="dv-glow" cx="50%" cy="46%" r="52%">
            <stop offset="0%" stopColor="#c15f3c" stopOpacity="0.16" />
            <stop offset="60%" stopColor="#c15f3c" stopOpacity="0.05" />
            <stop offset="100%" stopColor="#c15f3c" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="dv-top" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbfaf7" />
            <stop offset="50%" stopColor="#e9e5de" />
            <stop offset="100%" stopColor="#cfc9bf" />
          </linearGradient>
          <linearGradient id="dv-front" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#d2cdc5" />
            <stop offset="55%" stopColor="#bdb7ad" />
            <stop offset="100%" stopColor="#a49e94" />
          </linearGradient>
          <linearGradient id="dv-sheen" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
            <stop offset="45%" stopColor="#ffffff" stopOpacity="0.55" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="dv-led" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#fffdf6" />
            <stop offset="100%" stopColor="#fffdf6" stopOpacity="0" />
          </radialGradient>
          <filter id="dv-blur" x="-20%" y="-200%" width="140%" height="500%"><feGaussianBlur stdDeviation="12" /></filter>
        </defs>

        <circle cx="280" cy="210" r="205" fill="url(#dv-glow)" />
        {[170, 128].map((r, i) => (
          <circle key={r} cx="280" cy="210" r={r} fill="none" stroke="#d7cfbf" strokeWidth="1" strokeDasharray={i ? "2 7" : undefined} opacity="0.8" />
        ))}

        {/* contact shadow */}
        <ellipse cx="280" cy="350" rx="196" ry="16" fill="#1f1e1b" opacity="0.22" filter="url(#dv-blur)" />
        <ellipse cx="280" cy="344" rx="160" ry="5" fill="#1f1e1b" opacity="0.16" />

        {/* front face */}
        <path d="M110 252 C110 258 115 262 128 262 H432 C445 262 450 258 450 252 V316 C450 333 438 344 420 344 H140 C122 344 110 333 110 316 Z" fill="url(#dv-front)" stroke="#9c968c" strokeOpacity="0.5" strokeWidth="0.8" />
        {/* top face (in perspective) */}
        <path d="M182 150 H378 C394 150 403 157 410 168 L446 238 C454 253 447 262 431 262 H129 C113 262 106 253 114 238 L150 168 C157 157 166 150 182 150 Z" fill="url(#dv-top)" stroke="#c4bdb2" strokeWidth="0.8" />
        <path d="M150 168 C157 157 166 150 182 150 H378 C394 150 403 157 410 168" fill="none" stroke="#ffffff" strokeOpacity="0.9" strokeWidth="1.2" />
        <path d="M118 261 H442" stroke="#fbfaf7" strokeOpacity="0.85" strokeWidth="1.4" />
        <path d="M150 196 H410" stroke="url(#dv-sheen)" strokeWidth="38" opacity="0.35" />

        {/* front details: status light, two ports, audio jack */}
        <circle cx="152" cy="304" r="9" fill="url(#dv-led)" opacity="0.9" />
        <circle cx="152" cy="304" r="2.4" fill="#fffdf6" />
        <rect x="178" y="301" width="15" height="6" rx="3" fill="#6d6962" />
        <rect x="201" y="301" width="15" height="6" rx="3" fill="#6d6962" />
        <circle cx="230" cy="304" r="3.2" fill="#6d6962" />
        <path d="M128 342 H432" stroke="#8f8a81" strokeOpacity="0.35" strokeWidth="1" />
      </svg>
    </div>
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

/* ------------------------------------------------------------------ Facts */

const FACTS = [
  { k: "US", t: "美国机房", b: "设备部署在美国本土的数据中心，由我们负责上架、供电与网络接入。" },
  { k: "1:1", t: "独享实体设备", b: "一台真实的 Mac mini，而不是从共享服务器上切分出来的虚拟机。" },
  { k: "macOS", t: "独立 macOS 环境", b: "系统与存储只属于你，可按自己的需要安装应用和开发工具。" },
  { k: "×1", t: "一客一机", b: "每台设备在同一时间只分配给一位客户，不在客户之间共用。" },
];

function Facts() {
  const verified = useClaimsVerified();
  return (
    <section className="section tight" id="product">
      <div className="container">
        <div className="fact-grid">
          {FACTS.map((f) => (
            <div key={f.t} className="fact">
              <div className="fact-k num">{f.k}</div>
              <h3>{f.t}</h3>
              <p>{f.b}</p>
            </div>
          ))}
        </div>
        {!verified && <p className="tiny muted" style={{ marginTop: 18 }}>以上为产品规划，正式规格（包括机房位置与设备型号）以开售公告及订单页说明为准。</p>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Comparison */

const COMPARE: [string, string, string][] = [
  ["硬件归属", "多位用户共用同一台物理服务器，通过虚拟化分配资源。", "整台设备只分配给一位客户，不与他人共用。"],
  ["计算资源", "CPU、内存与磁盘读写和同机其他用户共享，性能可能随他人负载波动。", "设备的全部算力供你使用，不存在同机用户争用。"],
  ["操作系统", "通常是 Linux 虚拟机或容器，按统一镜像提供。", "完整的 macOS 系统，可按需安装应用与开发工具。"],
  ["数据隔离", "依靠虚拟化层做逻辑隔离，底层存储与他人共用。", "物理层面隔离，设备上的存储只保存你的数据。"],
  ["适合场景", "弹性扩缩、短期任务、以成本为先的 Linux 负载。", "需要 macOS、长期稳定的工作环境、重视资源隔离。"],
  ["成本", "通常更低，可按小时或用量计费。", "更高：整台硬件为你一人保留。"],
];

function Compare() {
  return (
    <section className="section alt" id="compare">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">共享与独享</div>
          <h2>共享基础设施与独享物理硬件，<br />区别在哪里</h2>
          <p>两种方式各有适合的场景。下面是事实层面的差异，帮助你判断哪一种更符合你的需要。</p>
        </div>
        <div className="compare" role="table" aria-label="共享基础设施与独享物理硬件对比">
          <div className="compare-row compare-head" role="row">
            <span role="columnheader" />
            <span role="columnheader">共享基础设施<small>云服务器 / 虚拟主机</small></span>
            <span role="columnheader" className="is-ours">独享物理硬件<small>ClauBridge</small></span>
          </div>
          {COMPARE.map(([dim, shared, ours]) => (
            <div key={dim} className="compare-row" role="row">
              <span role="rowheader" className="compare-dim">{dim}</span>
              <span role="cell" data-label="共享基础设施">{shared}</span>
              <span role="cell" data-label="独享物理硬件" className="is-ours">{ours}</span>
            </div>
          ))}
        </div>
        <p className="small muted compare-note">
          独享硬件解决的是资源与运行环境的隔离问题。它不改变任何第三方平台的规则：我们不对 IP 信誉、第三方平台的账号状态，或任何第三方服务的可用性作出保证。
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ How it works */

function HowItWorks() {
  return (
    <section className="section">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">开通流程</div>
          <h2>从下单到使用</h2>
        </div>
        <div className="steps">
          <div className="step"><h4>注册账号</h4><p>选择个人或企业账号，验证邮箱即可完成。</p></div>
          <div className="step"><h4>选择配置</h4><p>按需选择产品与付款周期，价格在下单时锁定。</p></div>
          <div className="step"><h4>完成付款</h4><p>对公转账由客服核对到账后确认订单。</p></div>
          <div className="step"><h4>交付设备</h4><p>专人为你准备设备并录入远程接入信息，进度在客户中心可查。</p></div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Pricing */

function Pricing() {
  const { data, isLoading, refetch } = usePlans();
  const cfg = useConfig().data;
  const plans = data?.items ?? [];
  const groups = groupByCategory(plans);
  const promoPlan = plans.find((p) => p.code === data?.promo.plan_code);
  return (
    <section className="section alt" id="pricing">
      <div className="container">
        <div className="section-head" style={{ textAlign: "center", margin: "0 auto 40px" }}>
          <div className="eyebrow">定价</div>
          <h2>价格透明，下单时锁定</h2>
          <p>价格以人民币计。实际金额由服务器计算，并在下单时锁定；之后改价不影响已创建的订单。</p>
        </div>
        {cfg && !cfg.sales_open && (
          <div className="sales-note">ClauBridge 暂未开放购买，正式开售时间将另行公告。如需提前了解，欢迎<Link to="/#contact" className="linkish">联系我们</Link>。</div>
        )}
        {data && (
          <PromoBanner promo={data.promo} serverTime={data.server_time} onEnd={() => refetch()}
            introCents={promoPlan?.intro_price_cents ?? null} regularCents={promoPlan?.price_cents ?? null} />
        )}
        {data?.campaigns.map((c) => <CampaignBanner key={c.id} campaign={c} serverTime={data.server_time} onEnd={() => refetch()} />)}
        {isLoading && (
          <div className="grid c2 price-grid">
            {[0, 1].map((i) => <div key={i} className="price-card"><Skeleton h={22} w={80} /><Skeleton h={46} w={180} style={{ marginTop: 20 }} /><Skeleton h={120} style={{ marginTop: 24 }} /></div>)}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.category?.id ?? "none"} className="price-group">
            {g.category && (
              <div className="price-group-head">
                <h3>{g.category.name}</h3>
                {g.category.description && <p className="small muted">{g.category.description}</p>}
              </div>
            )}
            <div className={`grid ${g.plans.length >= 3 ? "c3" : "c2"} price-grid`}>
              {g.plans.map((p) => <PriceCard key={p.id} p={p} salesOpen={cfg?.sales_open ?? true} />)}
            </div>
          </div>
        ))}
        {data && plans.length === 0 && <p className="small muted" style={{ textAlign: "center" }}>产品与价格将在正式开售时公布。</p>}
        <p className="small muted" style={{ textAlign: "center", marginTop: 26 }}>
          首月价、上线限时价与活动价以页面标注的条件为准，实际金额以下单时锁定的价格为准。需要多台设备或定制方案？<Link to="/#contact" className="linkish">联系我们</Link>
        </p>
      </div>
    </section>
  );
}

function PriceCard({ p, salesOpen }: { p: PublicPlan; salesOpen: boolean }) {
  const { user } = useAuth();
  return (
    <div className={`price-card ${p.is_featured ? "featured" : ""}`}>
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
          ? <>折合 {yuan(p.monthly_equivalent_cents, { decimals: true })} / 月 · 按常规月付价 {yuan(p.compare.monthly_regular_cents)} × {p.period_months} 计约 {p.compare.zhe} 折。</>
          : <PriceTerms plan={p} />}
      </p>
      {p.description && <p className="small subtle" style={{ marginTop: 10, lineHeight: 1.75 }}>{p.description}</p>}
      <ul>
        {p.features.map((f) => <li key={f}><ICheck size={15} />{f}</li>)}
      </ul>
      {salesOpen ? (
        <Link to={user ? `/app/purchase?plan=${p.code}` : `/register?plan=${p.code}`} className={`btn ${p.is_featured ? "primary" : "secondary"} lg block`}>
          选择{p.name}
        </Link>
      ) : (
        <span className="btn secondary lg block" aria-disabled="true" style={{ cursor: "default", opacity: 0.6 }}>暂未开放购买</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Commitments */

function Commitments() {
  const items = [
    { icon: <IEye />, t: "不夸大", b: "不编造用户评价、使用数据或合作背书。页面上的规格只写已经核实、能够兑现的内容。" },
    { icon: <IShield />, t: "不越界", b: "我们不对第三方平台的账号状态、风控策略或服务可用性作出保证，也不提供规避平台规则的功能。" },
    { icon: <IKey />, t: "不多拿", b: "只收集提供服务所必需的信息；不会索要你在其他平台的密码、Cookie 或登录凭证。" },
    { icon: <IClock />, t: "不失联", b: "服务异常会在状态页和站内通知同步，工单全程留档，处理进度随时可查。" },
  ];
  return (
    <section className="section">
      <div className="container">
        <div className="grid commit-grid">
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
    </section>
  );
}

/* ------------------------------------------------------------------ FAQ */

function Faq() {
  const { data } = useConfig();
  const verified = data?.product_claims_verified ?? false;
  const days = data?.refund_window_days ?? 3;
  const faqs: [string, string][] = [
    ["ClauBridge 提供的是什么？", "一台位于美国机房、只分配给你一个人的实体 Mac mini。你通过远程连接使用它上面完整、独立的 macOS 环境。"
      + (verified ? "" : "（当前为产品规划，正式规格以开售公告为准。）")],
    ["它和云服务器有什么不同？", "云服务器通常是在共享的物理服务器上切分出来的虚拟机，资源与他人共用；ClauBridge 的每台设备是一台独立的实体电脑，只供你使用。代价是成本更高，详见上方的对比。"],
    ["付款后如何交付？", "付款确认后，工作人员会为你准备设备、完成初始化，并在客户中心的订阅详情中录入远程接入信息。交付完成会通过站内通知和邮件告诉你。"],
    ["支持哪些付款方式？", data?.payment_mode === "mock"
      ? "当前站点处于模拟环境，在线支付为模拟流程，不会产生真实扣款。"
      : "目前支持对公转账（银行转账）：下单后按订单页的收款信息付款，客服核对到账后确认订单。在线支付暂未开放。"],
    ["订阅到期后会怎样？", "到期前 7 / 3 / 1 天我们会通过站内通知和邮件提醒你。到期后服务暂停；在保留期内续费可以恢复使用。保留期结束后的数据处理方式以服务条款为准。"],
    ["可以退款吗？", `首次购买后 ${days} 天内如无法正常使用，可提交工单申请全额退款；其他情况按剩余时长协商处理。详见退款政策。`],
    ["你们会要求我提供其他平台的账号或密码吗？", "不会，任何时候都不会。我们的员工也不会以任何理由向你索要第三方平台的密码、验证码或登录凭证。"],
    ["能保证第三方平台的账号或服务不受限制吗？", "不能，也不会做这样的承诺。独享设备不改变任何第三方平台的规则；各平台的账号与风控策略由平台自行决定，请遵守你所使用平台的服务条款。"],
    ["ClauBridge 与 Apple 或 Anthropic 有合作关系吗？", "没有。ClauBridge 是独立运营的服务，与 Apple Inc.、Anthropic 及其产品不存在任何隶属、合作或授权关系。"],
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

/* ------------------------------------------------------------------ Contact */

function Contact() {
  const { data } = useConfig();
  return (
    <section className="section" id="contact">
      <div className="container">
        <div className="card contact-card">
          <div>
            <div className="eyebrow">联系我们</div>
            <h2 className="serif" style={{ fontSize: 32, letterSpacing: "-0.02em" }}>有问题？直接找人聊。</h2>
            <p className="subtle" style={{ marginTop: 12 }}>
              设备配置、企业采购或使用中的任何问题，都可以添加客服微信。已注册用户也可以直接在客户中心提交工单，进度全程可查。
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
            <p className="tiny muted">添加时请备注「开通咨询」，方便我们更快回复。</p>
            <Link to="/app/tickets/new" className="btn secondary block"><IUsers size={16} />已是客户？提交工单</Link>
            <Link to="/status" className="btn ghost block"><IChat size={16} />查看服务状态</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
