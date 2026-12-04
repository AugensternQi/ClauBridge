import { Link } from "react-router-dom";

export default function NotFound() {
  return (
    <section className="section" style={{ textAlign: "center", minHeight: "60vh" }}>
      <div className="container narrow">
        <div className="serif" style={{ fontSize: 80, color: "var(--accent)", lineHeight: 1 }}>404</div>
        <h1 className="serif" style={{ fontSize: 28, marginTop: 18 }}>这个页面不存在</h1>
        <p className="subtle" style={{ marginTop: 10 }}>链接可能已失效，或者页面已被移动。</p>
        <div className="row" style={{ justifyContent: "center", marginTop: 26 }}>
          <Link to="/" className="btn primary">返回首页</Link>
          <Link to="/app" className="btn secondary">客户中心</Link>
        </div>
      </div>
    </section>
  );
}
