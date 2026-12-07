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
import { ContentLink, Inline, Lines, mediaUrl, useDoc, useFill } from "../../lib/content";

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
      <TopBanner />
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

/** Optional owner-managed strip above the hero (content manager → 首页横幅). */
function TopBanner() {
  const b = useDoc("home.banner");
  const f = useFill();
  if (!b?.enabled || (!b.text && !b.image_id)) return null;
  const img = mediaUrl(b.image_id);
  return (
    <div className="site-banner">
      <div className="container site-banner-inner">
        {img && <img src={img} alt="" className="site-banner-img" />}
        {b.text && <span>{f(b.text)}</span>}
        {b.link_href && b.link_label && <ContentLink href={b.link_href} className="linkish">{f(b.link_label)} →</ContentLink>}
      </div>
    </div>
  );
}

function Hero() {
  const { user } = useAuth();
  const verified = useClaimsVerified();
  const h = useDoc("home.hero");
  const f = useFill();
  if (!h) return <section className="hero hero-product"><div className="container hero-grid"><div className="hero-copy"><Skeleton h={56} w="80%" /><Skeleton h={90} style={{ marginTop: 20 }} /></div><MacMiniVisual /></div></section>;
  const img = mediaUrl(h.image_id);
  return (
    <section className="hero hero-product">
      <div className="container hero-grid">
        <div className="hero-copy">
          <LaunchChip />
          {!verified && h.planned_note && <span className="plan-note">{f(h.planned_note)}</span>}
          <div className="eyebrow">{f(h.eyebrow)}</div>
          <h1>{f(h.title)}{h.title_emphasis && <><br /><em>{f(h.title_emphasis)}</em></>}{f(h.title_suffix)}</h1>
          <p className="lede">{f(h.lede)}</p>
          <div className="row wrap hero-cta">
            <Link to={user ? "/app/purchase" : "/register"} className="btn primary lg">{f(user ? h.primary_cta_user : h.primary_cta_guest)}</Link>
            <Link to="/#compare" className="btn secondary lg">{f(h.secondary_cta)}</Link>
          </div>
          <p className="small muted hero-meta">{f(h.meta)}</p>
        </div>
        {img ? <div className="device-visual"><img src={img} alt="" className="hero-image" /></div> : <MacMiniVisual />}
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

function Facts() {
  const verified = useClaimsVerified();
  const d = useDoc("home.facts");
  const fill = useFill();
  if (!d) return null;
  return (
    <section className="section tight" id="product">
      <div className="container">
        <div className="fact-grid">
          {d.items.map((f: any, i: number) => (
            <div key={i} className="fact">
              <div className="fact-k num">{fill(f.k)}</div>
              <h3>{fill(f.title)}</h3>
              <p>{fill(f.body)}</p>
            </div>
          ))}
        </div>
        {!verified && d.planned_note && <p className="tiny muted" style={{ marginTop: 18 }}>{fill(d.planned_note)}</p>}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ Comparison */

function Compare() {
  const d = useDoc("home.compare");
  const f = useFill();
  if (!d) return null;
  return (
    <section className="section alt" id="compare">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">{f(d.eyebrow)}</div>
          <h2><Lines text={f(d.title)} /></h2>
          <p>{f(d.lede)}</p>
        </div>
        <div className="compare" role="table" aria-label={`${f(d.col_shared)}与${f(d.col_ours)}对比`}>
          <div className="compare-row compare-head" role="row">
            <span role="columnheader" />
            <span role="columnheader">{f(d.col_shared)}<small>{f(d.col_shared_sub)}</small></span>
            <span role="columnheader" className="is-ours">{f(d.col_ours)}<small>{f(d.col_ours_sub)}</small></span>
          </div>
          {d.rows.map((r: any, i: number) => (
            <div key={i} className="compare-row" role="row">
              <span role="rowheader" className="compare-dim">{f(r.label)}</span>
              <span role="cell" data-label={f(d.col_shared)}>{f(r.shared)}</span>
              <span role="cell" data-label={f(d.col_ours)} className="is-ours">{f(r.ours)}</span>
            </div>
          ))}
        </div>
        <p className="small muted compare-note">{f(d.note)}</p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ How it works */

function HowItWorks() {
  const d = useDoc("home.steps");
  const f = useFill();
  if (!d) return null;
  return (
    <section className="section">
      <div className="container">
        <div className="section-head">
          <div className="eyebrow">{f(d.eyebrow)}</div>
          <h2>{f(d.title)}</h2>
        </div>
        <div className="steps">
          {d.items.map((s: any, i: number) => <div key={i} className="step"><h4>{f(s.title)}</h4><p>{f(s.body)}</p></div>)}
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
  const d = useDoc("home.pricing");
  const f = useFill();
  if (!d) return null;
  return (
    <section className="section alt" id="pricing">
      <div className="container">
        <div className="section-head" style={{ textAlign: "center", margin: "0 auto 40px" }}>
          <div className="eyebrow">{f(d.eyebrow)}</div>
          <h2>{f(d.title)}</h2>
          <p>{f(d.lede)}</p>
        </div>
        {cfg && !cfg.sales_open && (
          <div className="sales-note"><Inline text={f(d.sales_closed_note)} /></div>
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
              {g.plans.map((p) => <PriceCard key={p.id} p={p} salesOpen={cfg?.sales_open ?? true} closedLabel={f(d.sales_closed_button)} />)}
            </div>
          </div>
        ))}
        {data && plans.length === 0 && <p className="small muted" style={{ textAlign: "center" }}>{f(d.empty_note)}</p>}
        <p className="small muted" style={{ textAlign: "center", marginTop: 26 }}>
          <Inline text={f(d.footnote)} />
        </p>
      </div>
    </section>
  );
}

function PriceCard({ p, salesOpen, closedLabel }: { p: PublicPlan; salesOpen: boolean; closedLabel: string }) {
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
        <span className="btn secondary lg block" aria-disabled="true" style={{ cursor: "default", opacity: 0.6 }}>{closedLabel}</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Commitments */

const COMMIT_ICONS = [<IEye />, <IShield />, <IKey />, <IClock />];

function Commitments() {
  const d = useDoc("home.commitments");
  const f = useFill();
  if (!d) return null;
  const items = d.items.map((it: any, i: number) => ({ icon: COMMIT_ICONS[i % COMMIT_ICONS.length], t: f(it.title), b: f(it.body) }));
  return (
    <section className="section">
      <div className="container">
        <div className="grid commit-grid">
          <div className="section-head" style={{ marginBottom: 0 }}>
            <div className="eyebrow">{f(d.eyebrow)}</div>
            <h2><Lines text={f(d.title)} /></h2>
            <p>{f(d.lede)}</p>
            <p style={{ marginTop: 14 }}><Link to="/legal/acceptable-use" className="linkish">{f(d.link_label)}</Link></p>
          </div>
          <div className="grid c2">
            {items.map((i: { icon: JSX.Element; t: string; b: string }, n: number) => (
              <div key={n} className="card pad">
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
  const d = useDoc("home.faq");
  const f = useFill();
  if (!d) return null;
  const faqs: [string, string][] = d.items.map((it: any) => [f(it.q), f(it.a)]);
  return (
    <section className="section alt" id="faq">
      <div className="container narrow">
        <div className="section-head">
          <div className="eyebrow">{f(d.eyebrow)}</div>
          <h2>{f(d.title)}</h2>
        </div>
        <div className="faq">
          {faqs.map(([q, a], i) => (
            <details key={i}>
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
  const d = useDoc("home.contact");
  const f = useFill();
  if (!d) return null;
  return (
    <section className="section" id="contact">
      <div className="container">
        <div className="card contact-card">
          <div>
            <div className="eyebrow">{f(d.eyebrow)}</div>
            <h2 className="serif" style={{ fontSize: 32, letterSpacing: "-0.02em" }}>{f(d.title)}</h2>
            <p className="subtle" style={{ marginTop: 12 }}>{f(d.body)}</p>
            <p className="small muted" style={{ marginTop: 14 }}>服务时间：{data?.support_hours ?? "—"}</p>
            {data?.support_email && <p className="small muted" style={{ marginTop: 6 }}>客服邮箱：<a className="linkish" href={`mailto:${data.support_email}`}>{data.support_email}</a></p>}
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
            {d.wechat_hint && <p className="tiny muted">{f(d.wechat_hint)}</p>}
            <Link to="/app/tickets/new" className="btn secondary block"><IUsers size={16} />已是客户？提交工单</Link>
            <Link to="/status" className="btn ghost block"><IChat size={16} />查看服务状态</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
