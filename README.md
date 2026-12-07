# ClauBridge

> ClauBridge 为独立项目，与 Anthropic 及其 Claude 产品不存在任何隶属、合作或授权关系。

面向中文开发者、AI 创业团队与企业技术团队的**订阅制网络连接服务管理平台**：官网、客户中心、管理后台三端一体，覆盖注册、下单、支付、开通、续费、到期、退款、工单与运营分析的完整生命周期。

> **运行模式。** 生产环境使用**对公转账 + 人工确认到账**（`PC_PAYMENT_MODE=manual`）与**人工开通**（`PC_PROVISIONER=manual`：付款确认后由员工开通服务，并在后台录入接入信息，客户收到通知后在客户中心查看）。在线支付与自动开通尚未接入，站点文案如实说明“在线支付暂未开放”；需在完成授权与合规审查后按 [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) 接入。
> 开发环境默认使用模拟支付与模拟开通（`mock`），页面顶部会显示“模拟环境”提示条；生产环境拒绝以 `mock` 模式启动。

| 文档 | 内容 |
|---|---|
| [docs/PLAN.md](docs/PLAN.md) | 产品与架构方案、品牌提案、数据模型 |
| [docs/PROGRESS.md](docs/PROGRESS.md) | 进度、已验证内容、已知限制 |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | 真实支付 / 开通 / 邮件 / 共享限流的接入方式 |

> 项目原名 PrivateConnect。为不影响已有部署，数据库名（`privateconnect`）、Docker 中的 Postgres 用户与库名、
> 环境变量前缀 `PC_` 与备份文件名保持不变。

## 定价与上线优惠

| 方案 | 首期（新用户） | 之后 / 续费 |
|---|---|---|
| 月付 | 首月 ¥599；正式上线后 1 小时内下单为 ¥499 | 每月 ¥699 |
| 年付 | ¥7,000 | 每年 ¥7,000 |

- **全部在服务端计算**（`backend/app/services/pricing.py`）。前端只展示服务端给出的报价；下单接口会重新报价，并把金额、计价类型（`regular` / `intro` / `launch_promo`）和续费价写入订单快照锁定。
- **新用户** = 账号从未有订单进入付款状态（已支付、部分退款、全额退款都算）。退款后重新购买不会再次享受首月价。同一时间只能有一个折扣订单处于待支付状态。
- **上线优惠窗口**是全站统一的 `[上线时间, 上线时间 + 60 分钟)`，不是按访客或注册计时。上线时间默认为空，**只有管理员在后台「套餐与定价」中点击“立即正式上线”或手动设置时间后才会开始**，开发、预览和测试环境不会自行开始倒计时。“立即正式上线”只能执行一次。
- **价格锁定与支付时限**：优惠订单需在 15 分钟（可配置）内支付，普通订单 30 分钟。优惠结束前下的单，在支付时限内仍按锁定价格支付；若下单后出现更低的价格（例如优惠刚开始），重新下单会自动取代旧订单。
- **续费不自动扣款**，续费价格在下单页、订单页与订阅页都有明确展示。
- 年付对比以**常规月付价**为基准：¥699 × 12 = ¥8,388，年付节省 ¥1,388（约 8.35 折）；新用户首年按月付为 ¥599 + ¥699 × 11 = ¥8,288，年付节省 ¥1,288。
- 常规价、首期价、优惠价、优惠时长、支付时限、适用套餐均可在后台「套餐与定价」修改，所有修改写入审计日志；已创建的订单不受影响。

## 技术栈

- **前端**：React 18 + TypeScript + Vite，TanStack Query，React Router；无第三方字体/CDN（国内可直接访问）
- **后端**：FastAPI + SQLAlchemy 2 + Alembic，Python 3.12
- **数据库**：PostgreSQL 16
- **部署**：Docker Compose（nginx 静态站 + 反向代理 / API / Postgres），支持 Apple Silicon 与 Linux

```
frontend/   React 应用；nginx.conf 与 Dockerfile 用于生产
backend/    FastAPI 应用
  app/api/        路由（public / auth / portal / admin）
  app/services/   业务规则与状态机（计费、订阅、工单、分析、定时任务）
  app/providers/  外部系统边界（支付、开通）——模拟实现（开发）与人工开通（生产）
  app/models/     数据模型；alembic/ 为迁移
  tests/          pytest 测试
scripts/    备份与恢复
```

## 本地开发（macOS / Apple Silicon）

前置：Python 3.12、Node 20+、PostgreSQL 16（`brew install postgresql@16 && brew services start postgresql@16`）。

```bash
createdb privateconnect
```

```bash
createdb privateconnect_test
```

后端：

```bash
cd backend && python3.12 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
```

```bash
cd backend && .venv/bin/alembic upgrade head && .venv/bin/python -m app.cli seed-demo
```

```bash
cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000
```

前端（另开终端，Vite 会把 `/api` 代理到 8000 端口）：

```bash
cd frontend && npm install && npm run dev
```

打开 http://localhost:5173 。开发环境的 API 文档在 http://localhost:8000/api/docs（生产环境关闭）。

### 演示数据

`seed-demo` 写入的数据全部标记为 `is_demo`，后台默认统计会排除它们，客户/订单列表中带“演示”标记。演示账号（仅本地开发，生产环境拒绝写入演示数据）：

| 角色 | 邮箱 |
|---|---|
| 客户 | demo@example.com |
| 所有者 | owner@example.com |
| 客服 | support@example.com |

演示密码见 `backend/app/cli.py` 中的 `DEMO_PASSWORD`。

## 邮件（注册验证码与找回密码）

注册需先验证邮箱：发送 6 位验证码（10 分钟有效、单次使用、最多输错 5 次，重新发送需间隔 60 秒、每小时最多 5 次）。找回密码同样使用邮箱验证码，重置后所有设备退出登录。两个接口对已注册与未注册邮箱的响应完全一致，不会泄露账号是否存在；验证码类邮件在发件箱中以 `******` 保存，员工无法看到可用的验证码。

在 `.env` 中设置 `PC_EMAIL_MODE=smtp` 与 `PC_SMTP_*` 后生效（见 `.env.example`）。未配置时：开发环境写入发件箱（标记“开发环境”）；生产环境直接提示“邮件服务暂未开通”，不会假装发送成功。每封邮件的发送结果（已发送 / 发送失败及原因）可在后台「邮件发件箱」查看，普通通知邮件失败后会自动重试。

## 环境配置

所有进程级配置使用 `PC_` 前缀的环境变量（或 `.env`），完整说明见 [.env.example](.env.example)。要点：

- `PC_SECRET_KEY`：根密钥，用于会话令牌哈希与接入凭据加密。**更换会使所有人登出，且已存储的接入凭据无法解密**（需在后台为客户重置凭据）。
- `PC_PAYMENT_WEBHOOK_SECRET`：支付回调签名密钥。
- `PC_ENV=production` 时，若仍使用默认密钥、未开启 `PC_COOKIE_SECURE`、或设置了任何 `live` 模式，API 将**拒绝启动**。
- `PC_TRUST_PROXY_HEADERS`：仅当 API 只能经由你控制的反向代理访问时才设为 `true`（Compose 已为内置 nginx 设置）。

价格、客服微信号、续费提醒天数、保留期、付款时限、退款窗口等**运营配置**保存在数据库中，在后台“套餐与定价”“系统设置”页面修改，修改会写入审计日志，无需重启。

## 数据库初始化与迁移

```bash
cd backend && .venv/bin/alembic upgrade head && .venv/bin/python -m app.cli seed
```

`seed` 幂等：只补齐缺失的套餐（月付首月 ¥599、之后 ¥699；年付 ¥7,000）与默认设置，不覆盖后台已修改的值。已有数据库执行 `alembic upgrade head` 时，如果月付仍是原始的 ¥599，会自动改为“首月 ¥599、之后 ¥699”；运营者改过的价格不会被覆盖。修改模型后生成迁移：

```bash
cd backend && .venv/bin/alembic revision --autogenerate -m "describe change"
```

## 创建管理员

```bash
cd backend && .venv/bin/python -m app.cli create-admin --email you@company.com --name 你的名字 --role owner
```

密码通过交互提示输入（或读取环境变量 `PC_ADMIN_PASSWORD`），要求至少 10 位且包含两类字符。角色：`owner`（全部权限，含员工管理）、`admin`（除员工管理外的全部权限）、`support`（客户/订阅/工单查看与处理，看不到收入数据）。之后可在后台“员工与权限”页添加员工；系统禁止降级最后一个所有者、禁止修改自己的角色。

## 测试

后端（使用 `privateconnect_test` 库，每个测试前清空）：

```bash
cd backend && .venv/bin/pytest -q
```

覆盖：认证与会话、锁定与限流、CSRF/Origin、权限与数据隔离、下单幂等、支付回调签名/重复/金额不符/重复支付、续费顺延、到期→暂停→终止、提醒去重、退款、CSV 注入防护；以及定价规则（`tests/test_pricing.py`）：首月价与续费价、上线优惠窗口的精确边界与到期、只能上线一次、价格锁定与支付时限、退款后不可重复享受首月价、折扣订单互斥、后台权限与校验等。

前端类型检查与构建：

```bash
cd frontend && npm run typecheck && npm run build
```

端到端（需要先启动前后端并写入演示数据；使用本机已安装的 Google Chrome，不下载浏览器）：

```bash
cd frontend && npm run test:e2e
```

覆盖桌面与手机两种视口：官网定价与客服信息、注册→引导→下单→模拟支付→订阅生效→查看凭据、未登录跳转、客户无法访问后台接口。注意注册接口按 IP 限制为每小时 5 次，短时间内反复运行需重启 API 清空内存限流。

## 部署（Mac mini 或 Linux 服务器）

需要 Docker（Mac 上可用 Docker Desktop 或 OrbStack）。

```bash
cp .env.example .env
```

编辑 `.env`，填入 `PC_SECRET_KEY`、`PC_PAYMENT_WEBHOOK_SECRET`、`POSTGRES_PASSWORD`、`PC_PUBLIC_BASE_URL`、`PC_CORS_ORIGINS`。然后：

```bash
docker compose up -d --build
```

```bash
docker compose exec api python -m app.cli create-admin --email you@company.com --role owner
```

- 只有 `web` 容器对外发布端口（默认 `127.0.0.1:8080`）；API 与数据库只在内部网络中。
- **HTTPS**：生产环境必须启用 HTTPS（会话 Cookie 带 `Secure`）。在宿主机上用 Caddy / nginx 或云负载均衡终止 TLS，转发到 `127.0.0.1:8080`。转发时请保留 `Host` 头。
- API 容器启动时会自动执行配置安全检查、`alembic upgrade head` 与 `seed`。生产环境的 `seed` 只写入套餐与默认设置，不写入任何演示数据或模拟节点。
- 上线前在后台完成：「系统设置」核对客服微信、客服邮箱与对公转账说明（填写真实收款信息）；「节点与健康」添加真实节点（TCP 检测，官网状态页只显示真实检测的节点）；最后在「套餐与定价」点击“立即正式上线”开始 1 小时上线优惠。
- **日常开通流程**：客户下单并转账 →「订单」中确认收款 → 订阅生效、员工收到“新订阅待开通”通知 → 在订阅详情点击“录入接入信息并开通” → 客户收到通知。到期暂停、恢复、终止与客户申请重置凭据时，员工都会收到对应的待办通知。
- 定时任务（订单超时、到期、暂停/终止、提醒、节点检测）在 API 进程内运行，用 PostgreSQL advisory lock 保证多实例时只有一个执行。
- 每个 API 容器只运行 1 个 worker：登录/注册限流保存在进程内存中。需要水平扩展时，先按 docs/INTEGRATIONS.md 把限流迁移到共享存储。
- 升级：`git pull && docker compose up -d --build`（迁移会自动执行；升级前先备份）。

> Docker 镜像与 Compose 文件已编写，但开发机未安装 Docker，**尚未实际构建运行**；首次部署时请留意构建日志。

### 正式环境（claubridge.online）

在服务器上：`docker compose up -d --build`（`web` 只监听 `127.0.0.1:8080`），然后由宿主机 nginx 终止 HTTPS：

```bash
sudo deploy/setup-host-nginx.sh 证书到期通知邮箱
```

- 配置 `claubridge.online` 的 HTTPS、`www` 与 HTTP 跳转到主域名、拒绝以 IP 或其他域名访问；证书由 Let's Encrypt 签发，`certbot.timer` 自动续期并重载 nginx。
- 上线前默认启用访问密码（并禁止搜索引擎收录）：`sudo scripts/site-access.sh restricted|public|status`；访问密码只保存在服务器 `/etc/nginx/claubridge-gate-credentials.txt`（600）。正式上线时执行 `public`。
- 邮件：`scripts/configure-email.sh`（默认 Zoho：smtppro.zoho.com:465，support@claubridge.online），隐藏输入应用专用密码，先测试登录并发送测试邮件，成功后才写入 `.env` 并重建 API 容器。
- 生产 `.env` 需设置 `PC_PUBLIC_BASE_URL=https://claubridge.online`、`PC_CORS_ORIGINS=["https://claubridge.online"]`、`PC_COOKIE_SECURE=true`。

## 备份与恢复

```bash
scripts/backup.sh
```

默认通过 `docker compose exec db pg_dump` 生成压缩备份到 `./backups/`，校验可读后保留最近 14 份（`KEEP` 可调）。本机 PostgreSQL 使用 `MODE=local`。建议用 cron / launchd 每日执行，并把 `backups/` 同步到另一台机器或对象存储。

```bash
scripts/restore.sh backups/privateconnect-YYYYMMDD-HHMMSS.dump
```

恢复为破坏性操作，脚本要求输入 `RESTORE` 确认，并在恢复期间停止 API。**请定期演练恢复**：本地已验证备份→恢复到新库后数据一致。

备份同时需要妥善保管 `.env` 中的 `PC_SECRET_KEY`——没有它，备份中的接入凭据无法解密。

## 安全设计摘要

- 会话：随机不透明令牌，数据库只存 HMAC 哈希；HttpOnly + SameSite=Lax Cookie；改密码/重置密码会注销其他会话；用户可查看并撤销登录设备。
- 密码：Argon2id；连续 8 次失败锁定 15 分钟；登录/注册/找回密码按 IP 与邮箱限流；找回密码不暴露账号是否存在。
- CSRF：所有写请求要求自定义请求头且 Origin 必须为本站；支付回调除外但必须通过 HMAC 签名与时间戳校验。
- 权限：后端按权限点授权（RBAC），客户只能访问自己的数据；金额、折扣、退款上限全部由后端计算与校验。
- 资金：金额以“分”整数存储；下单幂等键 + 每用户事务锁防止重复下单；支付以 (渠道, 流水号) 唯一约束 + 订单行锁防重放、防重复入账，金额不符与重复支付进入人工处理。
- 审计：登录、凭据查看、订单、收款、退款、订阅操作、配置修改均写入审计日志。
- 不收集客户第三方 AI 账号的密码或 Cookie；不提供规避第三方地区限制或平台安全机制的功能。
