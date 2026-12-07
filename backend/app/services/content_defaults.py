"""Registry of owner-editable content: what each document contains, how it is validated, and its
default text. The defaults are the copy the site shipped with, so an empty database renders exactly
as before; owners override them by publishing a version in the content manager.

Field types
    text      single line          textarea  multi-line plain text
    markup    legal-document text: "## " heading, "- " list item, blank line between paragraphs,
              **bold**, [label](/internal/path or https://…) links. Rendered without raw HTML.
    image     id of an uploaded media asset, or null
    bool      true / false
    strings   list of single-line strings
    list      list of objects with their own fields

Placeholders like {site_name} are filled in when the content is shown; each document lists the ones
it may use, and saving with an unknown placeholder is refused.
"""

SITE_VARS = ["site_name", "support_hours", "support_email", "refund_days", "reminder_days", "planned_suffix"]
LEGAL_VARS = ["site_name", "support_email", "refund_days"]
NOTIFY_VARS = ["title", "content", "name", "link", "site_name"]
CODE_VARS = ["code", "minutes", "site_name", "name", "email", "url"]

NOTIFICATION_KINDS = {
    "welcome": "欢迎注册", "subscription_activated": "订阅开通", "subscription_renewed": "续费成功",
    "renewal_reminder": "续费提醒", "subscription_expired": "订阅到期", "subscription_suspended": "订阅暂停",
    "subscription_restored": "订阅恢复", "subscription_cancelled": "订阅终止", "subscription_extended": "补偿时长",
    "service_ready": "服务交付完成", "refund_completed": "退款完成", "order_created_by_staff": "代客下单",
    "order_cancelled": "订单取消", "ticket_reply": "工单回复", "ticket_resolved": "工单已解决",
    "security": "账号安全", "credential_rotated": "接入凭据重置", "credential_reset_requested": "凭据重置申请",
    "announcement_maintenance": "维护公告", "announcement_incident": "故障公告",
}


def T(name, label, max=200, hint=None, optional=False):
    return {"name": name, "label": label, "type": "text", "max": max, "hint": hint, "optional": optional}


def A(name, label, max=1000, hint=None, optional=False):
    return {"name": name, "label": label, "type": "textarea", "max": max, "hint": hint, "optional": optional}


def L(name, label, item, max_items=20, hint=None, min_items=0):
    return {"name": name, "label": label, "type": "list", "item": item, "max_items": max_items, "min_items": min_items, "hint": hint}


def IMG(name, label, hint=None):
    return {"name": name, "label": label, "type": "image", "hint": hint, "optional": True}


# ---------------------------------------------------------------------------------------------- legal

TERMS = """欢迎使用 {site_name}（以下简称“本服务”）。在注册或使用本服务前，请仔细阅读本条款。完成注册即表示你已阅读并同意本条款。

{site_name} 为独立运营的服务，与 Anthropic 及其 Claude 产品不存在任何隶属、合作或授权关系。

## 1. 服务内容

本服务为订阅制的网络连接服务及配套的账户、订阅、账单与客户支持管理功能。具体服务范围以你所购买的套餐及订阅详情页展示为准。

## 2. 账号

- 你应提供真实、有效的注册信息，并妥善保管登录凭证。因保管不善导致的损失由你自行承担。
- 一个账号可持有多个订阅，上限以系统设置为准；企业客户可联系客服申请调整。
- 发现账号被盗用或异常，请立即修改密码并联系客服。

## 3. 订阅、付款与续费

- 订单金额在下单时由系统计算并锁定，订单需在支付窗口内完成支付，超时自动关闭。
- 部分套餐设有新用户首期价，正式上线时可能另有限时优惠价。两者仅适用于从未有过付款记录的账号的第一个周期，每个账号限享一次（已退款的订单同样计入）；之后的续费按套餐常规价格计费，并在下单与订单页面明确展示。
- 本服务不进行自动扣款。到期前我们会提醒你续费，续费后有效期自动顺延。
- 订阅到期后服务暂停，并在保留期内保留配置；超出保留期后相关资源将被释放。

## 4. 合规使用

你承诺仅将本服务用于合法合规的用途，并遵守[合规使用规范](/legal/acceptable-use)。违反规范的，我们有权暂停或终止服务。

## 5. 第三方平台

本服务不对任何第三方平台的可用性、账号状态或风控策略作出保证。你使用第三方平台时应遵守其服务条款，相关后果由你自行承担。

## 6. 服务变更与中断

我们会尽力保障服务稳定，但不承诺服务永不中断。计划内维护将提前在服务状态页公告；因不可抗力、上游服务商或第三方原因导致的中断，我们将及时通知并视情况给予时长补偿。

## 7. 责任限制

在法律允许的范围内，本服务对间接损失不承担责任，累计赔偿责任不超过你就相关订阅实际支付的费用。

## 8. 条款变更

条款如有重大变更，我们将通过站内通知或邮件告知。变更生效后继续使用本服务即视为接受变更后的条款。"""

PRIVACY = """我们重视你的隐私。本政策说明我们收集哪些信息、为什么收集以及如何保护它们。

## 我们收集的信息

- **账号信息**：邮箱、称呼、密码（仅存储不可逆的哈希值）、账号类型。
- **企业信息**（如适用）：公司名称、开票信息，用于生成收据。
- **联系信息**（可选）：微信号，便于客服联系。
- **订单与账单记录**：用于履约、对账与售后。
- **安全日志**：登录时间、IP 地址与设备信息，用于账号安全保护与异常排查。

## 我们不会收集的信息

我们不会、也不需要收集你在任何第三方平台的账号密码、验证码、Cookie 或其他登录凭证。任何人以我们的名义索要上述信息，均非官方行为。

## 信息的使用与共享

你的信息仅用于提供和改进服务、处理付款、客户支持及履行法律义务。我们不会出售你的个人信息。仅在法律要求或为完成支付等必要环节时，向相关方提供最少必要的信息。

## 信息安全

- 密码使用 Argon2id 算法哈希存储；服务接入凭据加密存储。
- 登录会话可在“账户与安全”中查看并随时注销。
- 后台所有敏感操作均记录审计日志。

## 你的权利

你可以随时在客户中心查看和修改个人资料。如需导出或删除账号数据，请提交工单，我们将在核实身份后处理（法律要求保留的财务记录除外）。"""

REFUND = """- **首次购买 {refund_days} 天内**：如因我方原因无法正常使用，可提交工单申请全额退款。
- **其他情况**：可提交工单说明情况，我们会根据剩余有效期协商部分退款。
- **违反合规使用规范**而被终止的订阅，不予退款。
- 退款将按原支付渠道退回；对公转账订单由客服与你确认退款账户。
- 全额退款后，对应订阅将被终止，服务随即停止。

每一笔退款都会在“账单”页面留有记录，你可以随时查看。"""

AUP = """为了保障所有用户的权益与服务的长期稳定，使用本服务时你需要遵守以下规范：

## 允许的用途

软件开发、依赖拉取、代码托管、技术文档查阅、云服务管理、企业内部协作等合法合规的业务用途。

## 禁止的行为

- 违反所在地法律法规的任何活动。
- 规避第三方平台的安全机制、账号管理或使用限制，或违反第三方平台服务条款。
- 发送垃圾信息、网络攻击、扫描、传播恶意软件或侵犯他人知识产权。
- 转售、分享或公开你的接入凭据。

## 违规处理

发现违规行为时，我们有权暂停或终止相关订阅，并视情况保留追究责任的权利。"""

LEGAL_NOTICE = "本文为服务上线前的条款文本，正式商用前将由法律顾问审阅定稿。"
LEGAL_FIELDS = [T("title", "标题", 60), T("updated_label", "最近更新（未发布新版本前显示）", 40,
                                                 "发布新版本后，页面自动显示发布日期"),
                A("notice", "页首提示（可选）", 300, optional=True),
                {"name": "body", "label": "正文", "type": "markup", "max": 30000,
                 "hint": "「## 」开头为小标题，「- 」开头为列表项，空行分段；**加粗**；[链接文字](/legal/terms)"}]

# ---------------------------------------------------------------------------------------------- registry

REGISTRY: dict[str, dict] = {
    # ------------------------------------------------------------------ homepage
    "home.banner": {
        "group": "home", "label": "首页横幅", "vars": SITE_VARS,
        "help": "显示在首页最上方的宣传横幅，可配图。关闭时不显示。",
        "fields": [{"name": "enabled", "label": "显示横幅", "type": "bool"},
                   T("text", "横幅文字", 120, optional=True), T("link_label", "链接文字（可选）", 20, optional=True),
                   T("link_href", "链接地址（可选）", 200, "站内路径如 /#pricing，或 https:// 开头的地址", optional=True),
                   IMG("image_id", "横幅图片（可选）", "建议宽幅图片，PNG / JPEG / WebP，不超过 4 MB")],
        "default": {"enabled": False, "text": "", "link_label": "", "link_href": "", "image_id": None},
    },
    "home.hero": {
        "group": "home", "label": "首屏（标题与主图）", "vars": SITE_VARS,
        "fields": [T("eyebrow", "眉标", 40), T("title", "主标题", 40), T("title_emphasis", "主标题强调部分", 30),
                   T("title_suffix", "主标题结尾", 10, optional=True), A("lede", "副标题", 300),
                   T("primary_cta_guest", "主按钮（未登录）", 16), T("primary_cta_user", "主按钮（已登录）", 16),
                   T("secondary_cta", "次按钮", 16), T("meta", "按钮下方说明", 80),
                   T("planned_note", "规格未核实时的提示", 60, "仅在「系统设置」未勾选「产品规格已核实」时显示"),
                   IMG("image_id", "主图（可选）", "留空则使用默认的设备插图。PNG / JPEG / WebP，不超过 4 MB")],
        "default": {"eyebrow": "独享实体设备 · 美国机房", "title": "一台只属于你的", "title_emphasis": "Mac mini",
                    "title_suffix": "。",
                    "lede": "ClauBridge 为每位客户在美国机房单独配置一台实体 Mac mini。你通过远程连接使用一套完整、独立的 macOS 环境，硬件不与任何人共用。",
                    "primary_cta_guest": "注册账号", "primary_cta_user": "查看可选配置", "secondary_cta": "了解独享的区别",
                    "meta": "人民币计价 · 付款确认后由专人交付 · 支持企业对公付款",
                    "planned_note": "产品规划中 · 具体规格以正式开售公告为准", "image_id": None},
    },
    "home.facts": {
        "group": "home", "label": "产品要点", "vars": SITE_VARS,
        "fields": [L("items", "要点", [T("k", "大字", 8), T("title", "标题", 20), A("body", "说明", 120)], 8, min_items=1),
                   A("planned_note", "规格未核实时的说明", 200)],
        "default": {"items": [
            {"k": "US", "title": "美国机房", "body": "设备部署在美国本土的数据中心，由我们负责上架、供电与网络接入。"},
            {"k": "1:1", "title": "独享实体设备", "body": "一台真实的 Mac mini，而不是从共享服务器上切分出来的虚拟机。"},
            {"k": "macOS", "title": "独立 macOS 环境", "body": "系统与存储只属于你，可按自己的需要安装应用和开发工具。"},
            {"k": "×1", "title": "一客一机", "body": "每台设备在同一时间只分配给一位客户，不在客户之间共用。"}],
            "planned_note": "以上为产品规划，正式规格（包括机房位置与设备型号）以开售公告及订单页说明为准。"},
    },
    "home.compare": {
        "group": "home", "label": "对比表", "vars": SITE_VARS,
        "fields": [T("eyebrow", "眉标", 30), A("title", "标题（可换行）", 60), A("lede", "导语", 300),
                   T("col_shared", "左列标题", 20), T("col_shared_sub", "左列副标题", 30),
                   T("col_ours", "右列标题", 20), T("col_ours_sub", "右列副标题", 30),
                   L("rows", "对比行", [T("label", "维度", 12), A("shared", "左列内容", 120), A("ours", "右列内容", 120)], 12, min_items=1),
                   A("note", "表格下方说明", 400)],
        "default": {"eyebrow": "共享与独享", "title": "共享基础设施与独享物理硬件，\n区别在哪里",
                    "lede": "两种方式各有适合的场景。下面是事实层面的差异，帮助你判断哪一种更符合你的需要。",
                    "col_shared": "共享基础设施", "col_shared_sub": "云服务器 / 虚拟主机",
                    "col_ours": "独享物理硬件", "col_ours_sub": "ClauBridge",
                    "rows": [
                        {"label": "硬件归属", "shared": "多位用户共用同一台物理服务器，通过虚拟化分配资源。", "ours": "整台设备只分配给一位客户，不与他人共用。"},
                        {"label": "计算资源", "shared": "CPU、内存与磁盘读写和同机其他用户共享，性能可能随他人负载波动。", "ours": "设备的全部算力供你使用，不存在同机用户争用。"},
                        {"label": "操作系统", "shared": "通常是 Linux 虚拟机或容器，按统一镜像提供。", "ours": "完整的 macOS 系统，可按需安装应用与开发工具。"},
                        {"label": "数据隔离", "shared": "依靠虚拟化层做逻辑隔离，底层存储与他人共用。", "ours": "物理层面隔离，设备上的存储只保存你的数据。"},
                        {"label": "适合场景", "shared": "弹性扩缩、短期任务、以成本为先的 Linux 负载。", "ours": "需要 macOS、长期稳定的工作环境、重视资源隔离。"},
                        {"label": "成本", "shared": "通常更低，可按小时或用量计费。", "ours": "更高：整台硬件为你一人保留。"}],
                    "note": "独享硬件解决的是资源与运行环境的隔离问题。它不改变任何第三方平台的规则：我们不对 IP 信誉、第三方平台的账号状态，或任何第三方服务的可用性作出保证。"},
    },
    "home.steps": {
        "group": "home", "label": "开通流程", "vars": SITE_VARS,
        "fields": [T("eyebrow", "眉标", 30), T("title", "标题", 40),
                   L("items", "步骤", [T("title", "步骤名", 16), A("body", "说明", 120)], 6, min_items=1)],
        "default": {"eyebrow": "开通流程", "title": "从下单到使用", "items": [
            {"title": "注册账号", "body": "选择个人或企业账号，验证邮箱即可完成。"},
            {"title": "选择配置", "body": "按需选择产品与付款周期，价格在下单时锁定。"},
            {"title": "完成付款", "body": "对公转账由客服核对到账后确认订单。"},
            {"title": "交付设备", "body": "专人为你准备设备并录入远程接入信息，进度在客户中心可查。"}]},
    },
    "home.pricing": {
        "group": "home", "label": "定价区文案", "vars": SITE_VARS,
        "help": "产品名称、价格、描述与权益在「产品与定价」中管理；活动价在「促销活动」中管理。",
        "fields": [T("eyebrow", "眉标", 30), T("title", "标题", 40), A("lede", "导语", 300),
                   A("sales_closed_note", "未开放购买时的提示", 200, "可用 [文字](/#contact) 插入链接"), T("sales_closed_button", "未开放购买时的按钮文字", 16),
                   A("empty_note", "暂无在售产品时的提示", 200), A("footnote", "底部说明", 300)],
        "default": {"eyebrow": "定价", "title": "价格透明，下单时锁定",
                    "lede": "价格以人民币计。实际金额由服务器计算，并在下单时锁定；之后改价不影响已创建的订单。",
                    "sales_closed_note": "{site_name} 暂未开放购买，正式开售时间将另行公告。如需提前了解，欢迎[联系我们](/#contact)。",
                    "sales_closed_button": "暂未开放购买",
                    "empty_note": "产品与价格将在正式开售时公布。",
                    "footnote": "首月价、上线限时价与活动价以页面标注的条件为准，实际金额以下单时锁定的价格为准。需要多台设备或定制方案？[联系我们](/#contact)"},
    },
    "home.commitments": {
        "group": "home", "label": "我们的承诺", "vars": SITE_VARS,
        "fields": [T("eyebrow", "眉标", 30), A("title", "标题（可换行）", 40), A("lede", "导语", 400), T("link_label", "链接文字", 30),
                   L("items", "承诺", [T("title", "标题", 12), A("body", "说明", 200)], 4, min_items=1,
                     hint="最多 4 条，图标按顺序固定")],
        "default": {"eyebrow": "我们的承诺", "title": "信任来自克制，\n而不是口号",
                    "lede": "我们更愿意把边界说清楚。服务仅面向合法合规的业务用途，使用者需遵守所在地法律法规及所使用平台的服务条款。",
                    "link_label": "阅读合规使用规范 →", "items": [
                        {"title": "不夸大", "body": "不编造用户评价、使用数据或合作背书。页面上的规格只写已经核实、能够兑现的内容。"},
                        {"title": "不越界", "body": "我们不对第三方平台的账号状态、风控策略或服务可用性作出保证，也不提供规避平台规则的功能。"},
                        {"title": "不多拿", "body": "只收集提供服务所必需的信息；不会索要你在其他平台的密码、Cookie 或登录凭证。"},
                        {"title": "不失联", "body": "服务异常会在状态页和站内通知同步，工单全程留档，处理进度随时可查。"}]},
    },
    "home.faq": {
        "group": "home", "label": "常见问题", "vars": SITE_VARS,
        "help": "{planned_suffix} 在「产品规格已核实」未勾选时显示为「（当前为产品规划，正式规格以开售公告为准。）」，勾选后为空。",
        "fields": [T("eyebrow", "眉标", 30), T("title", "标题", 40),
                   L("items", "问答", [T("q", "问题", 80), A("a", "回答", 600)], 30, min_items=1)],
        "default": {"eyebrow": "常见问题", "title": "开通之前，你可能想知道", "items": [
            {"q": "ClauBridge 提供的是什么？", "a": "一台位于美国机房、只分配给你一个人的实体 Mac mini。你通过远程连接使用它上面完整、独立的 macOS 环境。{planned_suffix}"},
            {"q": "它和云服务器有什么不同？", "a": "云服务器通常是在共享的物理服务器上切分出来的虚拟机，资源与他人共用；ClauBridge 的每台设备是一台独立的实体电脑，只供你使用。代价是成本更高，详见上方的对比。"},
            {"q": "付款后如何交付？", "a": "付款确认后，工作人员会为你准备设备、完成初始化，并在客户中心的订阅详情中录入远程接入信息。交付完成会通过站内通知和邮件告诉你。"},
            {"q": "支持哪些付款方式？", "a": "目前支持对公转账（银行转账）：下单后按订单页的收款信息付款，客服核对到账后确认订单。在线支付暂未开放。"},
            {"q": "订阅到期后会怎样？", "a": "到期前 {reminder_days} 天我们会通过站内通知和邮件提醒你。到期后服务暂停；在保留期内续费可以恢复使用。保留期结束后的数据处理方式以服务条款为准。"},
            {"q": "可以退款吗？", "a": "首次购买后 {refund_days} 天内如无法正常使用，可提交工单申请全额退款；其他情况按剩余时长协商处理。详见退款政策。"},
            {"q": "你们会要求我提供其他平台的账号或密码吗？", "a": "不会，任何时候都不会。我们的员工也不会以任何理由向你索要第三方平台的密码、验证码或登录凭证。"},
            {"q": "能保证第三方平台的账号或服务不受限制吗？", "a": "不能，也不会做这样的承诺。独享设备不改变任何第三方平台的规则；各平台的账号与风控策略由平台自行决定，请遵守你所使用平台的服务条款。"},
            {"q": "ClauBridge 与 Apple 或 Anthropic 有合作关系吗？", "a": "没有。ClauBridge 是独立运营的服务，与 Apple Inc.、Anthropic 及其产品不存在任何隶属、合作或授权关系。"}]},
    },
    "home.contact": {
        "group": "home", "label": "联系我们", "vars": SITE_VARS,
        "help": "客服微信、服务时间与客服邮箱在「系统设置」中管理。",
        "fields": [T("eyebrow", "眉标", 30), T("title", "标题", 40), A("body", "说明", 300), T("wechat_hint", "微信添加提示", 60)],
        "default": {"eyebrow": "联系我们", "title": "有问题？直接找人聊。",
                    "body": "设备配置、企业采购或使用中的任何问题，都可以添加客服微信。已注册用户也可以直接在客户中心提交工单，进度全程可查。",
                    "wechat_hint": "添加时请备注「开通咨询」，方便我们更快回复。"},
    },
    # ------------------------------------------------------------------ footer
    "site.footer": {
        "group": "site", "label": "页脚", "vars": SITE_VARS,
        "help": "链接分组的目标地址保持不变；可修改说明文字与声明。",
        "fields": [A("blurb", "品牌简介", 120, "留空则显示「系统设置」中的一句话介绍", optional=True),
                   A("compliance", "合规说明", 200), A("independence", "独立运营声明", 300), A("trademark", "商标声明", 400)],
        "default": {"blurb": "",
                    "compliance": "本服务仅面向合法合规的业务用途，使用者须遵守所在地法律及第三方平台条款。",
                    "independence": "{site_name} 为独立运营的服务，与 Anthropic 及其 Claude 产品不存在任何隶属、合作或授权关系。",
                    "trademark": "Mac、Mac mini 与 macOS 是 Apple Inc. 在美国及其他国家和地区注册的商标。{site_name} 与 Apple Inc. 无关联，未获其赞助或认可；页面中的设备插图为示意。"},
    },
    # ------------------------------------------------------------------ legal
    "legal.terms": {"group": "legal", "label": "服务条款", "vars": LEGAL_VARS, "fields": LEGAL_FIELDS,
                    "default": {"title": "服务条款", "updated_label": "2026 年 12 月 4 日", "notice": LEGAL_NOTICE, "body": TERMS}},
    "legal.privacy": {"group": "legal", "label": "隐私政策", "vars": LEGAL_VARS, "fields": LEGAL_FIELDS,
                      "default": {"title": "隐私政策", "updated_label": "2026 年 12 月 4 日", "notice": LEGAL_NOTICE, "body": PRIVACY}},
    "legal.refund": {"group": "legal", "label": "退款政策", "vars": LEGAL_VARS, "fields": LEGAL_FIELDS,
                     "default": {"title": "退款政策", "updated_label": "2026 年 12 月 4 日", "notice": LEGAL_NOTICE, "body": REFUND}},
    "legal.acceptable-use": {"group": "legal", "label": "合规使用规范", "vars": LEGAL_VARS, "fields": LEGAL_FIELDS,
                             "default": {"title": "合规使用规范", "updated_label": "2026 年 12 月 4 日", "notice": LEGAL_NOTICE, "body": AUP}},
    # ------------------------------------------------------------------ email
    "email.notification": {
        "group": "email", "label": "通知邮件（通用）", "vars": NOTIFY_VARS, "required": {"body": ["content"]},
        "help": "所有通知类邮件（开通、续费、到期提醒、退款、工单回复等）共用此模板。{content} 为系统生成的具体内容（含订阅号、日期、金额），必须保留。可按通知类型单独覆盖。",
        "fields": [T("subject", "邮件标题", 120), A("body", "邮件正文", 3000),
                   L("overrides", "按类型覆盖（可选）",
                     [{"name": "kind", "label": "通知类型", "type": "choice", "choices": NOTIFICATION_KINDS},
                      T("subject", "邮件标题", 120), A("body", "邮件正文", 3000)], 30)],
        "default": {"subject": "{title}",
                    "body": "{name}，你好：\n\n{content}\n\n查看详情：{link}\n\n—— 此邮件由系统自动发送，请勿直接回复。",
                    "overrides": []},
    },
    "email.code.register": {
        "group": "email", "label": "注册验证码邮件", "vars": ["code", "minutes", "site_name", "email"], "required": {"body": ["code"]},
        "fields": [T("subject", "邮件标题", 120), A("body", "邮件正文", 3000)],
        "default": {"subject": "{site_name} 注册验证码",
                    "body": "你好：\n\n你正在注册 {site_name}，请在注册页面输入下面的验证码完成邮箱验证。\n\n验证码：{code}\n\n验证码 {minutes} 分钟内有效，只能使用一次。请勿将验证码告诉任何人，{site_name} 的员工不会向你索要验证码。\n如果这不是你本人的操作，请忽略此邮件。\n\n—— {site_name}"},
    },
    "email.code.reset": {
        "group": "email", "label": "找回密码验证码邮件", "vars": ["code", "minutes", "site_name", "name", "email"], "required": {"body": ["code"]},
        "fields": [T("subject", "邮件标题", 120), A("body", "邮件正文", 3000)],
        "default": {"subject": "重置登录密码的验证码",
                    "body": "你好：\n\n{name}，我们收到了重置登录密码的请求。请在找回密码页面输入下面的验证码并设置新密码。\n\n验证码：{code}\n\n验证码 {minutes} 分钟内有效，只能使用一次。请勿将验证码告诉任何人，{site_name} 的员工不会向你索要验证码。\n如果这不是你本人的操作，请忽略此邮件。\n\n—— {site_name}"},
    },
    "email.code.setup": {
        "group": "email", "label": "员工发送的密码设置邮件", "vars": CODE_VARS, "required": {"body": ["code"]},
        "help": "员工新建客户或为客户发送密码重置时使用。{url} 为设置密码的页面地址。",
        "fields": [T("subject", "邮件标题", 120), A("body", "邮件正文", 3000)],
        "default": {"subject": "设置你的 {site_name} 登录密码",
                    "body": "你好：\n\n{name}，{site_name} 为你发送了登录密码设置邮件（登录邮箱：{email}）。请打开 {url} ，填写你的邮箱和下面的验证码，并设置你自己的登录密码。验证码 {minutes} 小时内有效；过期后可在登录页点击「忘记密码」重新获取。\n\n验证码：{code}\n\n验证码只能使用一次。请勿将验证码告诉任何人，{site_name} 的员工不会向你索要验证码或密码。\n如果你没有申请，请忽略此邮件。\n\n—— {site_name}"},
    },
}

GROUPS = {"home": "首页", "site": "页脚", "legal": "法律文本", "email": "邮件模板"}
PUBLIC_GROUPS = {"home", "site", "legal"}
