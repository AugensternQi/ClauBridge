import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { Brand, EnvBanner } from "../components/brand";
import { IBell, ILogout, IMenu } from "../components/icons";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { initials } from "../lib/format";
import { ROLE } from "../lib/labels";

export type NavItem = { to: string; label: string; icon: ReactNode; end?: boolean; count?: number; perm?: string };
export type NavGroup = { title?: string; items: NavItem[] };

export default function AppShell({ groups, area }: { groups: NavGroup[]; area: "portal" | "admin" }) {
  const { user, logout, can } = useAuth();
  const [navOpen, setNavOpen] = useState(false);
  const loc = useLocation();
  const nav = useNavigate();
  useEffect(() => { setNavOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);

  const unread = useQuery({
    queryKey: ["unread"],
    queryFn: () => api<{ unread: number }>("/api/me/notifications?page_size=1"),
    refetchInterval: 60_000,
    enabled: !!user,
  });

  const visible = groups
    .map((g) => ({ ...g, items: g.items.filter((i) => !i.perm || can(i.perm)) }))
    .filter((g) => g.items.length);

  const sidebar = (
    <aside className={`sidebar ${navOpen ? "open" : ""}`} aria-label="侧边导航">
      <Brand to={area === "admin" ? "/admin" : "/app"} suffix={area === "admin" ? "后台" : undefined} />
      {visible.map((g, gi) => (
        <div className="nav-group" key={gi}>
          {g.title && <div className="nav-title">{g.title}</div>}
          {g.items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}>
              {i.icon}
              <span>{i.label}</span>
              {!!i.count && <span className="count">{i.count > 99 ? "99+" : i.count}</span>}
            </NavLink>
          ))}
        </div>
      ))}
      <div className="sidebar-foot stack" style={{ ["--gap" as any]: "4px" }}>
        {area === "admin" ? (
          <Link className="nav-item" to="/">查看官网</Link>
        ) : (
          user?.is_staff && <Link className="nav-item" to="/admin">进入管理后台</Link>
        )}
        <button className="nav-item" style={{ border: 0, background: "none", cursor: "pointer", width: "100%" }}
          onClick={async () => { await logout(); nav("/login"); }}>
          <ILogout /> <span>退出登录</span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      <EnvBanner />
      <div className="shell">
        {sidebar}
        {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} />}
        <div className="main">
          <div className="topbar">
            <button className="icon-btn menu-toggle" aria-label="打开导航" onClick={() => setNavOpen(true)}>
              <IMenu />
            </button>
            <div className="grow" />
            <Link to={area === "admin" ? "/admin/notifications" : "/app/notifications"} className="icon-btn" aria-label={`通知${unread.data?.unread ? `（${unread.data.unread} 条未读）` : ""}`}>
              <IBell />
              {!!unread.data?.unread && <span className="pip" />}
            </Link>
            <UserMenu area={area} />
          </div>
          <main className="page" id="main"><Outlet /></main>
        </div>
      </div>
    </>
  );
}

function UserMenu({ area }: { area: "portal" | "admin" }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  useEffect(() => {
    const on = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", on);
    return () => document.removeEventListener("mousedown", on);
  }, []);
  if (!user) return null;
  return (
    <div className="user-menu" ref={ref}>
      <button className="row" style={{ border: 0, background: "none", cursor: "pointer", ["--gap" as any]: "10px", padding: 4 }}
        aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="avatar">{initials(user.display_name)}</span>
        <span className="small hide-sm" style={{ textAlign: "left", lineHeight: 1.3 }}>
          <span style={{ display: "block", fontWeight: 500 }}>{user.display_name}</span>
          <span className="muted tiny">{user.is_staff ? ROLE[user.role] : user.organization?.name ?? "个人账号"}</span>
        </span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <div className="tiny muted" style={{ padding: "6px 10px 8px", overflowWrap: "anywhere" }}>{user.email}</div>
          {area === "portal" && <Link role="menuitem" to="/app/settings" onClick={() => setOpen(false)}>账户与安全</Link>}
          {area === "admin" && <Link role="menuitem" to="/app/settings" onClick={() => setOpen(false)}>个人账户设置</Link>}
          <Link role="menuitem" to="/" onClick={() => setOpen(false)}>返回官网</Link>
          <button role="menuitem" onClick={async () => { await logout(); nav("/login"); }}>退出登录</button>
        </div>
      )}
    </div>
  );
}
