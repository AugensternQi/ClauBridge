import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Brand, EnvBanner, useConfig } from "../components/brand";
import { IMenu, IX } from "../components/icons";
import { useAuth } from "../lib/auth";

const NAV = [
  { to: "/#product", label: "产品" },
  { to: "/#compare", label: "独享与共享" },
  { to: "/#pricing", label: "定价" },
  { to: "/#faq", label: "常见问题" },
  { to: "/status", label: "服务状态" },
  { to: "/#contact", label: "联系我们" },
];

export default function PublicLayout() {
  const { user } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const loc = useLocation();

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    setOpen(false);
    if (loc.hash) {
      setTimeout(() => document.getElementById(loc.hash.slice(1))?.scrollIntoView({ behavior: "smooth" }), 50);
    } else window.scrollTo(0, 0);
  }, [loc.pathname, loc.hash]);

  const appLink = user ? (user.is_staff ? "/admin" : "/app") : null;

  return (
    <>
      <EnvBanner />
      <header className={`site-header ${scrolled ? "scrolled" : ""}`}>
        <div className="container inner">
          <Brand />
          <nav className="site-nav" aria-label="主导航">
            {NAV.map((n) => <Link key={n.to} to={n.to}>{n.label}</Link>)}
          </nav>
          <div className="row" style={{ marginLeft: "auto" }}>
            {appLink ? (
              <Link to={appLink} className="btn dark sm">{user!.is_staff ? "进入后台" : "客户中心"}</Link>
            ) : (
              <>
                <Link to="/login" className="btn ghost sm hide-m">登录</Link>
                <Link to="/register" className="btn primary sm">申请开通</Link>
              </>
            )}
            <button className="icon-btn menu-btn" aria-label={open ? "关闭菜单" : "打开菜单"} aria-expanded={open} onClick={() => setOpen(!open)}>
              {open ? <IX /> : <IMenu />}
            </button>
          </div>
        </div>
      </header>
      {open && (
        <nav className="mobile-menu" aria-label="移动端导航">
          {NAV.map((n) => <Link key={n.to} to={n.to}>{n.label}</Link>)}
          {!user && <Link to="/login">登录</Link>}
        </nav>
      )}
      <main id="main"><Outlet /></main>
      <Footer />
    </>
  );
}

function Footer() {
  const { data } = useConfig();
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="cols">
          <div className="stack" style={{ ["--gap" as any]: "12px" }}>
            <Brand />
            <p style={{ maxWidth: 320 }}>{data?.site_tagline}</p>
          </div>
          <div>
            <h5>产品</h5>
            <div className="stack" style={{ ["--gap" as any]: "8px" }}>
              <Link to="/#pricing">定价</Link>
              <Link to="/status">服务状态</Link>
              <Link to="/register">申请开通</Link>
            </div>
          </div>
          <div>
            <h5>支持</h5>
            <div className="stack" style={{ ["--gap" as any]: "8px" }}>
              <Link to="/#faq">常见问题</Link>
              <Link to="/#contact">联系客服</Link>
              <Link to="/app/tickets/new">提交工单</Link>
            </div>
          </div>
          <div>
            <h5>条款</h5>
            <div className="stack" style={{ ["--gap" as any]: "8px" }}>
              <Link to="/legal/terms">服务条款</Link>
              <Link to="/legal/privacy">隐私政策</Link>
              <Link to="/legal/refund">退款政策</Link>
              <Link to="/legal/acceptable-use">合规使用规范</Link>
            </div>
          </div>
        </div>
        <hr className="divider" style={{ margin: "36px 0 20px" }} />
        <div className="row between wrap small">
          <span>© {new Date().getFullYear()} {data?.site_name ?? "ClauBridge"}。保留所有权利。</span>
          <span>本服务仅面向合法合规的业务用途，使用者须遵守所在地法律及第三方平台条款。</span>
        </div>
        <div className="small muted" style={{ marginTop: 10 }}>
          {data?.site_name ?? "ClauBridge"} 为独立运营的服务，与 Anthropic 及其 Claude 产品不存在任何隶属、合作或授权关系。
        </div>
        <div className="small muted" style={{ marginTop: 6 }}>
          Mac、Mac mini 与 macOS 是 Apple Inc. 在美国及其他国家和地区注册的商标。{data?.site_name ?? "ClauBridge"} 与 Apple Inc. 无关联，未获其赞助或认可；页面中的设备插图为示意。
        </div>
      </div>
    </footer>
  );
}
