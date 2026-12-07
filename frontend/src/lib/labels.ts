type Tone = "green" | "amber" | "red" | "blue" | "accent" | "" | "outline";

export const SUB_STATUS: Record<string, [string, Tone]> = {
  active: ["生效中", "green"],
  suspended: ["已暂停", "amber"],
  expired: ["已到期", "red"],
  cancelled: ["已终止", ""],
};

export const SERVICE_STATUS: Record<string, [string, Tone]> = {
  provisioning: ["开通中", "blue"],
  active: ["运行中", "green"],
  suspended: ["已暂停", "amber"],
  terminated: ["已注销", ""],
  failed: ["开通异常", "red"],
};

export const ORDER_STATUS: Record<string, [string, Tone]> = {
  pending: ["待支付", "amber"],
  paid: ["已支付", "green"],
  cancelled: ["已取消", ""],
  expired: ["已过期", ""],
  refunded: ["已退款", "blue"],
  partially_refunded: ["部分退款", "blue"],
};

export const ORDER_KIND: Record<string, string> = { new: "新购", renewal: "续费" };

export const PAY_METHOD: Record<string, string> = { mock: "模拟支付", manual: "对公转账（人工确认）" };

export const TICKET_STATUS: Record<string, [string, Tone]> = {
  open: ["待处理", "accent"],
  pending_customer: ["待客户回复", "blue"],
  resolved: ["已解决", "green"],
  closed: ["已关闭", ""],
};

export const TICKET_STATUS_CUSTOMER: Record<string, [string, Tone]> = {
  open: ["处理中", "accent"],
  pending_customer: ["待你回复", "blue"],
  resolved: ["已解决", "green"],
  closed: ["已关闭", ""],
};

export const TICKET_CATEGORY: Record<string, string> = {
  billing: "账单与支付",
  technical: "技术与连接",
  account: "账号与安全",
  enterprise: "企业采购",
  other: "其他",
};

export const PRIORITY: Record<string, [string, Tone]> = {
  low: ["低", ""],
  normal: ["普通", "outline"],
  high: ["优先", "amber"],
  urgent: ["紧急", "red"],
};

export const NODE_STATUS: Record<string, [string, Tone]> = {
  online: ["正常", "green"],
  degraded: ["性能下降", "amber"],
  offline: ["不可用", "red"],
  maintenance: ["维护中", "blue"],
};

export const ANN_LEVEL: Record<string, [string, Tone]> = {
  info: ["通知", "blue"],
  maintenance: ["计划维护", "amber"],
  incident: ["故障", "red"],
};

export const ROLE: Record<string, string> = { customer: "客户", support: "客服", admin: "管理员", owner: "所有者" };

export const EVENT: Record<string, string> = {
  activated: "订阅开通",
  renewed: "续费成功",
  provisioned: "服务已开通",
  awaiting_setup: "等待开通",
  credential_reset_requested: "申请重置凭据",
  provision_failed: "服务开通失败",
  suspended: "订阅被暂停",
  restored: "订阅已恢复",
  extended: "获得补偿时长",
  granted: "员工发放订阅",
  cancelled: "订阅终止",
  expired: "订阅到期",
  service_terminated: "服务已注销（超出保留期）",
  credential_rotated: "接入凭据已重置",
  reminders_on: "开启续费提醒",
  reminders_off: "关闭续费提醒",
};

export const AUDIT_ACTION: Record<string, string> = {
  "auth.register": "注册账号",
  "auth.login": "登录",
  "auth.locked": "登录失败过多被锁定",
  "auth.password_changed": "修改密码",
  "auth.password_reset": "重置密码",
  "auth.reset_requested": "申请重置密码",
  "order.create": "创建订单",
  "order.cancel": "取消订单",
  "order.transfer_note": "提交转账备注",
  "payment.confirmed": "确认收款",
  "payment.failed": "支付失败",
  "payment.amount_mismatch": "支付金额不符",
  "payment.double_paid": "重复支付",
  "refund.completed": "办理退款",
  "refund.failed": "退款失败",
  "subscription.suspend": "暂停订阅",
  "subscription.restore": "恢复订阅",
  "subscription.extend": "补偿时长",
  "subscription.cancel": "终止订阅",
  "subscription.retry_provision": "重新开通服务",
  "service.reveal_credential": "查看接入凭据",
  "service.rotate_credential": "重置接入凭据",
  "ticket.create": "提交工单",
  "ticket.reply": "回复工单",
  "ticket.update": "更新工单",
  "customer.update": "修改客户",
  "plan.create": "新建套餐",
  "plan.update": "修改套餐",
  "node.create": "新建节点",
  "node.update": "修改节点",
  "announcement.create": "发布公告",
  "announcement.update": "更新公告",
  "staff.create": "新增员工",
  "staff.role_change": "调整角色",
  "staff.status": "启用/停用员工",
  "settings.update": "修改系统设置",
  "data.export": "导出数据",
  "jobs.run": "手动执行后台任务",
  "order.create_for_customer": "代客户创建订单",
  "order.cancel_by_staff": "员工取消订单",
  "order.superseded": "订单被新订单替代",
  "subscription.grant": "发放订阅",
  "plan.publish": "上架产品",
  "plan.unpublish": "下架产品",
  "plan.archive": "归档产品",
  "plan.restore": "恢复产品",
  "plan.to_draft": "产品改回草稿",
  "plan.delete": "删除产品",
  "campaign.create": "新建促销活动",
  "campaign.update": "修改促销活动",
  "campaign.delete": "删除促销活动",
  "campaign.duplicate": "复制促销活动",
  "campaign.archive": "归档促销活动",
  "campaign.restore": "恢复促销活动",
  "node.retire": "退役节点",
  "node.archive": "归档节点",
  "node.restore": "恢复节点",
  "node.delete": "删除节点",
  "announcement.publish": "发布公告",
  "announcement.withdraw": "撤回公告",
  "announcement.delete": "删除公告",
  "customer.create": "新建客户",
  "customer.profile": "修改客户资料",
  "customer.password_setup_sent": "发送密码设置邮件",
  "customer.disable": "停用客户",
  "customer.restore": "恢复客户",
  "customer.anonymize": "注销并匿名化客户",
  "content.save_draft": "保存内容草稿",
  "content.publish": "发布内容",
  "content.discard_draft": "丢弃内容草稿",
  "content.rollback": "从历史版本恢复草稿",
  "media.upload": "上传图片",
  "media.delete": "删除图片",
};
