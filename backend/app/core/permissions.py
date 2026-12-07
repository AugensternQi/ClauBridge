"""Role → permission mapping. Checks are always done against permissions, never raw roles,
so adding a role (e.g. "finance") later is a one-line change here."""

PERMISSIONS: dict[str, str] = {
    "dashboard.view": "查看经营仪表盘",
    "customers.view": "查看客户",
    "customers.manage": "管理客户（禁用/备注/重置）",
    "subscriptions.view": "查看订阅",
    "subscriptions.manage": "管理订阅（暂停/恢复/补偿/取消）",
    "orders.view": "查看订单与收款",
    "orders.confirm_payment": "人工确认收款",
    "orders.manage": "代客户创建订单、取消未付款订单",
    "subscriptions.grant": "发放订阅（赠送 / 线下已付款 / 补偿）",
    "content.manage": "管理网站内容、法律文本与邮件模板",
    "refunds.manage": "办理退款",
    "plans.manage": "管理套餐与定价",
    "nodes.view": "查看节点健康",
    "nodes.manage": "管理节点",
    "tickets.view": "查看工单",
    "tickets.reply": "回复与处理工单",
    "announcements.manage": "发布公告",
    "staff.manage": "管理员工与角色",
    "audit.view": "查看审计日志",
    "settings.manage": "修改系统设置",
    "outbox.view": "查看邮件发件箱",
    "data.export": "导出数据",
    "system.run_jobs": "手动执行后台任务",
}

_SUPPORT = {
    "dashboard.view", "customers.view", "subscriptions.view", "orders.view", "nodes.view",
    "tickets.view", "tickets.reply", "outbox.view",
}
_ADMIN = set(PERMISSIONS) - {"staff.manage"}
_OWNER = set(PERMISSIONS)

ROLE_PERMISSIONS: dict[str, set[str]] = {"customer": set(), "support": _SUPPORT, "admin": _ADMIN, "owner": _OWNER}

ROLE_LABELS = {"customer": "客户", "support": "客服", "admin": "管理员", "owner": "所有者"}


def has_permission(role: str, perm: str) -> bool:
    return perm in ROLE_PERMISSIONS.get(role, set())
