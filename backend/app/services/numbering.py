import secrets
from datetime import datetime
from zoneinfo import ZoneInfo

CN = ZoneInfo("Asia/Shanghai")
_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"  # no 0/O/1/I — readable over WeChat


def human_no(prefix: str, now: datetime) -> str:
    """e.g. PC2612031A7KQ3 — date for support triage + 6 random chars (32^6 ≈ 1e9 per day)."""
    return prefix + now.astimezone(CN).strftime("%y%m%d") + "".join(secrets.choice(_ALPHABET) for _ in range(6))


def fmt_yuan(cents: int) -> str:
    yuan, fen = divmod(cents, 100)
    return f"¥{yuan:,}" if fen == 0 else f"¥{yuan:,}.{fen:02d}"


def fmt_date(dt: datetime) -> str:
    return dt.astimezone(CN).strftime("%Y年%m月%d日 %H:%M")
