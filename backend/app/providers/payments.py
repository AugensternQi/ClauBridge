"""Payment provider boundary.

Only two implementations exist and both are safe:
  * MockPaymentProvider   — a simulated cashier. Events are HMAC-signed exactly like a real
                            provider webhook and go through the same verification + handler.
  * manual confirmation   — staff mark an order paid after checking a bank transfer.

A real provider (WeChat Pay / Alipay / Stripe) implements `PaymentProvider` and is enabled
with PC_PAYMENT_MODE=live — deliberately not implemented until licensing and merchant
agreements are in place.
"""

import json
import secrets
import time
from dataclasses import dataclass
from typing import Protocol

from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import hmac_sign, hmac_verify


@dataclass
class PaymentEvent:
    provider: str
    provider_txn_id: str
    order_no: str
    amount_cents: int
    status: str  # succeeded | failed
    raw: dict


@dataclass
class RefundResult:
    ok: bool
    provider_ref: str | None
    error: str | None = None


class PaymentProvider(Protocol):
    name: str

    def verify_webhook(self, body: bytes, headers: dict[str, str]) -> PaymentEvent: ...
    def refund(self, provider_txn_id: str, amount_cents: int) -> RefundResult: ...


class MockPaymentProvider:
    name = "mock"

    def simulate(self, order_no: str, amount_cents: int, succeed: bool) -> tuple[bytes, dict[str, str]]:
        """Build the webhook a provider would POST to us. Used by the simulated cashier."""
        payload = {
            "id": "evt_" + secrets.token_hex(8),
            "type": "payment.succeeded" if succeed else "payment.failed",
            "txn_id": "simtxn_" + secrets.token_hex(10),
            "order_no": order_no,
            "amount_cents": amount_cents,
            "ts": int(time.time()),
        }
        body = json.dumps(payload, separators=(",", ":")).encode()
        return body, {"x-mock-signature": hmac_sign(body, get_settings().payment_webhook_secret)}

    def verify_webhook(self, body: bytes, headers: dict[str, str]) -> PaymentEvent:
        sig = headers.get("x-mock-signature", "")
        if not hmac_verify(body, sig, get_settings().payment_webhook_secret):
            raise AppError("支付回调签名无效", "invalid_signature", 400)
        data = json.loads(body)
        if abs(time.time() - int(data.get("ts", 0))) > 600:
            raise AppError("支付回调已过期", "stale_webhook", 400)
        return PaymentEvent(
            provider=self.name,
            provider_txn_id=str(data["txn_id"]),
            order_no=str(data["order_no"]),
            amount_cents=int(data["amount_cents"]),
            status="succeeded" if data["type"] == "payment.succeeded" else "failed",
            raw=data,
        )

    def refund(self, provider_txn_id: str, amount_cents: int) -> RefundResult:
        return RefundResult(ok=True, provider_ref="simrf_" + secrets.token_hex(8))


class ManualRefund:
    """Refunds for manually-confirmed payments are paid back out-of-band by staff."""

    name = "manual"

    def refund(self, provider_txn_id: str, amount_cents: int) -> RefundResult:
        return RefundResult(ok=True, provider_ref="manual_" + secrets.token_hex(6))


mock_provider = MockPaymentProvider()


def refund_provider_for(provider: str):
    if provider == "mock":
        return mock_provider
    if provider == "manual":
        return ManualRefund()
    raise AppError(f"不支持的支付渠道：{provider}")
