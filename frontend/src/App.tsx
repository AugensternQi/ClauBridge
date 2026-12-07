import { useQuery } from "@tanstack/react-query";
import { Navigate, Route, Routes } from "react-router-dom";
import {
  IBell, ICart, IChart, IChat, IGear, IHome, ILayers, IMail, IMegaphone, IReceipt, IRefund, IScroll, IServer, IShield, ISpark, ITag, IUser, IUsers,
} from "./components/icons";
import AppShell, { type NavGroup } from "./layouts/AppShell";
import PublicLayout from "./layouts/PublicLayout";
import { api } from "./lib/api";
import { RequireAuth, useAuth } from "./lib/auth";
import { Announcements, Nodes, Plans } from "./pages/admin/Catalog";
import { CustomerDetail, Customers } from "./pages/admin/Customers";
import Dashboard from "./pages/admin/Dashboard";
import Promotions from "./pages/admin/Promotions";
import ContentManager from "./pages/admin/Content";
import { AdminTicketDetail, AdminTickets, Audit, Outbox, SiteSettings, Staff } from "./pages/admin/Ops";
import { AdminOrderDetail, AdminOrders, AdminRefunds } from "./pages/admin/Orders";
import { AdminSubscriptionDetail, AdminSubscriptions } from "./pages/admin/Subscriptions";
import { Settings, Welcome } from "./pages/portal/Account";
import { Billing, Orders, Receipt, Subscriptions } from "./pages/portal/Billing";
import OrderDetail from "./pages/portal/OrderDetail";
import Overview from "./pages/portal/Overview";
import Purchase from "./pages/portal/Purchase";
import SubscriptionDetail from "./pages/portal/SubscriptionDetail";
import { Notifications, TicketDetail, TicketNew, Tickets } from "./pages/portal/Support";
import { ForgotPassword, Login, Register, ResetPassword } from "./pages/public/Auth";
import Home from "./pages/public/Home";
import Legal from "./pages/public/Legal";
import NotFound from "./pages/public/NotFound";
import Status from "./pages/public/Status";

const PORTAL_NAV: NavGroup[] = [
  { items: [
    { to: "/app", label: "概览", icon: <IHome />, end: true },
    { to: "/app/subscriptions", label: "我的订阅", icon: <ILayers /> },
    { to: "/app/purchase", label: "购买 / 续费", icon: <ICart /> },
  ] },
  { title: "账单", items: [
    { to: "/app/orders", label: "订单", icon: <IReceipt /> },
    { to: "/app/billing", label: "账单与收据", icon: <IScroll /> },
  ] },
  { title: "支持", items: [
    { to: "/app/tickets", label: "工单", icon: <IChat /> },
    { to: "/app/notifications", label: "通知", icon: <IBell /> },
    { to: "/app/settings", label: "账户与安全", icon: <IUser /> },
  ] },
];

function PortalShell() {
  return <AppShell groups={PORTAL_NAV} area="portal" />;
}

function AdminShell() {
  const { can } = useAuth();
  const counts = useQuery({
    queryKey: ["admin-nav-counts"],
    queryFn: () => api<{ todo: { transfers_to_confirm: number; open_tickets: number } }>("/api/admin/dashboard"),
    refetchInterval: 120_000, enabled: can("dashboard.view"),
  });
  const t = counts.data?.todo;
  const groups: NavGroup[] = [
    { items: [{ to: "/admin", label: "经营概览", icon: <IChart />, end: true, perm: "dashboard.view" }] },
    { title: "客户与收入", items: [
      { to: "/admin/customers", label: "客户", icon: <IUsers />, perm: "customers.view" },
      { to: "/admin/subscriptions", label: "订阅", icon: <ILayers />, perm: "subscriptions.view" },
      { to: "/admin/orders", label: "订单与收款", icon: <IReceipt />, perm: "orders.view", count: t?.transfers_to_confirm },
      { to: "/admin/refunds", label: "退款记录", icon: <IRefund />, perm: "orders.view" },
      { to: "/admin/plans", label: "产品与定价", icon: <ITag />, perm: "dashboard.view" },
      { to: "/admin/promotions", label: "促销活动", icon: <ISpark />, perm: "dashboard.view" },
      { to: "/admin/content", label: "内容管理", icon: <IHome />, perm: "content.manage" },
    ] },
    { title: "服务与支持", items: [
      { to: "/admin/tickets", label: "工单", icon: <IChat />, perm: "tickets.view", count: t?.open_tickets },
      { to: "/admin/nodes", label: "节点与健康", icon: <IServer />, perm: "nodes.view" },
      { to: "/admin/announcements", label: "公告", icon: <IMegaphone />, perm: "dashboard.view" },
      { to: "/admin/outbox", label: "邮件发件箱", icon: <IMail />, perm: "outbox.view" },
    ] },
    { title: "系统", items: [
      { to: "/admin/staff", label: "所有者账号", icon: <IShield /> },
      { to: "/admin/audit", label: "审计日志", icon: <IScroll />, perm: "audit.view" },
      { to: "/admin/settings", label: "系统设置", icon: <IGear />, perm: "settings.manage" },
    ] },
  ];
  return <AppShell groups={groups} area="admin" />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/status" element={<Status />} />
        <Route path="/legal/:doc" element={<Legal />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="/app" element={<RequireAuth><PortalShell /></RequireAuth>}>
        <Route index element={<Overview />} />
        <Route path="welcome" element={<Welcome />} />
        <Route path="subscriptions" element={<Subscriptions />} />
        <Route path="subscriptions/:id" element={<SubscriptionDetail />} />
        <Route path="purchase" element={<Purchase />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="orders/:id/receipt" element={<Receipt />} />
        <Route path="billing" element={<Billing />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="tickets" element={<Tickets />} />
        <Route path="tickets/new" element={<TicketNew />} />
        <Route path="tickets/:id" element={<TicketDetail />} />
        <Route path="settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Route>

      <Route path="/admin" element={<RequireAuth staff><AdminShell /></RequireAuth>}>
        <Route index element={<Dashboard />} />
        <Route path="customers" element={<Customers />} />
        <Route path="customers/:id" element={<CustomerDetail />} />
        <Route path="subscriptions" element={<AdminSubscriptions />} />
        <Route path="subscriptions/:id" element={<AdminSubscriptionDetail />} />
        <Route path="orders" element={<AdminOrders />} />
        <Route path="orders/:id" element={<AdminOrderDetail />} />
        <Route path="refunds" element={<AdminRefunds />} />
        <Route path="plans" element={<Plans />} />
        <Route path="promotions" element={<Promotions />} />
        <Route path="content" element={<ContentManager />} />
        <Route path="nodes" element={<Nodes />} />
        <Route path="tickets" element={<AdminTickets />} />
        <Route path="tickets/:id" element={<AdminTicketDetail />} />
        <Route path="announcements" element={<Announcements />} />
        <Route path="outbox" element={<Outbox />} />
        <Route path="staff" element={<Staff />} />
        <Route path="audit" element={<Audit />} />
        <Route path="settings" element={<SiteSettings />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}
