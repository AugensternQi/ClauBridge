import { Component, type ReactNode } from "react";

/** Last-resort guard: an unexpected render error shows a recoverable message instead of a blank page. */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("[ui] render error", error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <div className="card pad" style={{ maxWidth: 420, textAlign: "center" }}>
          <h2 className="serif" style={{ fontSize: 22 }}>页面出了点问题</h2>
          <p className="subtle small" style={{ marginTop: 10 }}>
            页面渲染时发生了意外错误，你的数据不受影响。请刷新重试；如果问题持续出现，请提交工单或联系客服。
          </p>
          <div className="row" style={{ justifyContent: "center", marginTop: 20 }}>
            <button className="btn primary" onClick={() => window.location.reload()}>刷新页面</button>
            <a className="btn ghost" href="/">返回首页</a>
          </div>
        </div>
      </div>
    );
  }
}
