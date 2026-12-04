# 外部系统接入指南

所有外部系统都隔离在 `backend/app/providers/` 与 `backend/app/services/notify.py` 的接口之后。业务规则（金额校验、幂等、状态机、审计）**不需要改动**：接入真实系统只需实现接口并在配置中启用。

> **前置条件：** 真实支付与真实网络开通在完成以下事项前保持禁用：营业主体与收款资质、支付渠道商户审核、网络服务相关的经营许可与合规评估、用户协议与隐私政策的法务审核。`PC_ENV=production` 下设置任何 `live` 模式都会让 API 拒绝启动，直到实现并移除该保护。

## 1. 支付渠道

接口：`app/providers/payments.py` 中的 `PaymentProvider`

```python
class PaymentProvider(Protocol):
    name: str
    def verify_webhook(self, body: bytes, headers: dict[str, str]) -> PaymentEvent: ...
    def refund(self, provider_txn_id: str, amount_cents: int) -> RefundResult: ...
```

步骤：

1. 实现 `verify_webhook`：按渠道规范校验签名（证书/公钥）、时间戳与防重放，返回 `PaymentEvent(order_no, provider_txn_id, amount_cents, succeeded, raw)`。验签失败必须抛出异常。
2. 实现 `refund`：调用渠道退款接口，返回渠道退款单号；失败抛异常（`billing.refund` 会回滚，不会记录退款）。
3. 新增下单后的“发起支付”步骤（生成二维码 / 跳转链接），在 `app/api/portal.py` 中替代 `mock-pay` 路由；前端 `OrderDetail.tsx` 的“在线支付”标签展示二维码。
4. 新增回调路由（参照 `public.py` 中的 `/api/payments/webhook/mock`），调用同一个 `billing.apply_payment_event`。该函数已处理：重复回调（`duplicate`）、金额不符（`mismatch`，不开通，通知员工）、订单已关闭后到账与重复支付（`double_paid`，通知员工人工退款）。
5. 在 `refund_provider_for` 中注册新渠道；把密钥放入环境变量（不要写入数据库或代码）。
6. 移除 `config.assert_production_ready` 中对 `payment_mode == "live"` 的拦截，并补充针对新渠道的测试（可复用 `tests/test_lifecycle.py` 中的回调测试）。

对账建议：每日拉取渠道账单，与 `payments` 表按 `provider_txn_id` 核对；差异进入人工处理。

## 2. 服务开通（网络资源）

接口：`app/providers/provisioning.py` 中的 `Provisioner`

```python
class Provisioner(Protocol):
    def provision(self, sub_no: str, node_code: str) -> ProvisionResult: ...
    def suspend(self, external_ref: str) -> None: ...
    def resume(self, external_ref: str) -> None: ...
    def terminate(self, external_ref: str) -> None: ...
    def rotate_credential(self, external_ref: str) -> str: ...
```

- 每个方法必须**幂等**（同一 `sub_no` 重复 `provision` 返回同一资源），因为调度任务与员工“重试开通”都可能重复调用。
- 失败抛 `ProvisionError(用户可读的中文说明)`；订阅状态不受影响，服务标记为 `failed` 并通知员工，后台可一键重试。支付不会因开通失败而丢失。
- 接入凭据由平台用 `PC_SECRET_KEY` 派生的密钥加密存储，客户查看时会写审计日志。
- 节点健康检查已支持真实 TCP 检测（节点的检测方式选“TCP 连通性检测”），无需额外开发。

## 3. 邮件

当前 `OutboxMailer` 只把邮件写入 `email_outbox` 表，可在后台“邮件发件箱”查看（用于验证模板与触发时机）。接入真实邮件：

1. 实现 `Mailer.send`，调用 SMTP 或邮件服务商 API。
2. 推荐保留 outbox：先写表，再由 `jobs.run_cycle` 中的投递任务发送并记录状态，失败可重试。
3. 发件域名配置 SPF / DKIM / DMARC。

## 4. 共享限流与多实例

`app/core/ratelimit.py` 的限流器保存在进程内存中，因此每个 API 容器只运行 1 个 worker。需要多实例时：

1. 用 Redis（`INCR` + `EXPIRE`，或滑动窗口 Lua 脚本）实现相同的 `hit(key, limit, window)` 接口。
2. 部署 Redis，并把限流器切换为 Redis 实现。
3. 之后可以提高 uvicorn worker 数或扩容 API 容器。定时任务已用 advisory lock 保证只执行一次，无需改动。

## 5. 短信 / 微信通知（可选）

在 `notify.notify` 中按用户偏好增加渠道。不要通过非官方接口自动化个人微信账号。客服微信号目前作为人工联系方式展示与复制，后台可配置。
