#!/bin/bash
# Configure ClauBridge's outgoing email (SMTP) on a Docker Compose deployment.
#
#   scripts/configure-email.sh                # Zoho Mail defaults for support@claubridge.online
#   SMTP_HOST=... SMTP_USER=... scripts/configure-email.sh   # any other SMTP provider
#
# Asks for the SMTP (application-specific) password with hidden input. It is never echoed, logged or
# passed on a command line. Steps: test login + send a test email (nothing changes if this fails) ->
# back up .env -> write the PC_SMTP_* settings (mode 600) -> recreate the API container (no rebuild)
# -> confirm the API sees a ready email service.
set -euo pipefail
APP="${APP:-$(cd "$(dirname "$0")/.." && pwd)}"
ENV="$APP/.env"
SMTP_HOST="${SMTP_HOST:-smtppro.zoho.com}"
SMTP_PORT="${SMTP_PORT:-465}"
SMTP_SECURITY="${SMTP_SECURITY:-ssl}"          # ssl (implicit TLS, 465) or starttls (587)
SMTP_USER="${SMTP_USER:-support@claubridge.online}"
SMTP_FROM_ADDR="${SMTP_FROM_ADDR:-$SMTP_USER}"
SMTP_FROM_NAME="${SMTP_FROM_NAME:-ClauBridge Support}"
cd "$APP"
[ -f "$ENV" ] || { echo "找不到 $ENV"; exit 1; }

echo "== ClauBridge 邮件配置"
echo "   SMTP：$SMTP_HOST:$SMTP_PORT（$SMTP_SECURITY）  用户名：$SMTP_USER"
echo "   发件人：$SMTP_FROM_NAME <$SMTP_FROM_ADDR>"
read -rsp "SMTP 应用专用密码（输入时不显示）: " SMTP_PASS; echo
SMTP_PASS="$(printf '%s' "$SMTP_PASS" | tr -d '[:space:]')"
[ -n "$SMTP_PASS" ] || { echo "密码不能为空"; exit 1; }
read -rp "测试邮件收件人 [$SMTP_FROM_ADDR]: " TEST_TO; TEST_TO="${TEST_TO:-$SMTP_FROM_ADDR}"

echo "== 1/3 测试 SMTP 登录并发送测试邮件到 $TEST_TO"
export SMTP_HOST SMTP_PORT SMTP_SECURITY SMTP_USER SMTP_FROM_ADDR SMTP_FROM_NAME TEST_TO
SMTP_PASS="$SMTP_PASS" python3 - <<'PY'
import os, smtplib, ssl, sys
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
e = os.environ
m = EmailMessage()
m["From"] = formataddr((e["SMTP_FROM_NAME"], e["SMTP_FROM_ADDR"]))
m["To"], m["Subject"] = e["TEST_TO"], "ClauBridge 邮件服务测试"
m["Message-ID"] = make_msgid(domain=e["SMTP_FROM_ADDR"].split("@")[-1])
m.set_content("这是一封测试邮件：ClauBridge 已可以通过此邮箱发送注册验证码与找回密码邮件。")
ctx = ssl.create_default_context()
try:
    if e["SMTP_SECURITY"] == "ssl":
        s = smtplib.SMTP_SSL(e["SMTP_HOST"], int(e["SMTP_PORT"]), timeout=20, context=ctx)
    else:
        s = smtplib.SMTP(e["SMTP_HOST"], int(e["SMTP_PORT"]), timeout=20)
    with s:
        if e["SMTP_SECURITY"] == "starttls":
            s.starttls(context=ctx)
        s.login(e["SMTP_USER"], e["SMTP_PASS"])
        s.send_message(m)
except smtplib.SMTPAuthenticationError:
    sys.exit("登录失败：请确认用户名正确，并使用应用专用密码（不是邮箱登录密码）。配置未修改。")
except Exception as ex:
    sys.exit(f"发送失败：{type(ex).__name__}: {ex}。配置未修改。")
print("测试邮件已发送，请查收（也请检查垃圾邮件）。")
PY

echo "== 2/3 写入配置（.env，权限 600；原文件备份为 .env.bak-email-时间）"
umask 077
cp "$ENV" "$ENV.bak-email-$(date +%Y%m%d-%H%M%S)"
tmp="$(mktemp)"
grep -vE '^(PC_EMAIL_MODE|PC_SMTP_[A-Z_]+)=' "$ENV" > "$tmp" || true
{
  echo "PC_EMAIL_MODE=smtp"
  echo "PC_SMTP_HOST=$SMTP_HOST"
  echo "PC_SMTP_PORT=$SMTP_PORT"
  echo "PC_SMTP_SECURITY=$SMTP_SECURITY"
  echo "PC_SMTP_USERNAME=$SMTP_USER"
  echo "PC_SMTP_PASSWORD=$SMTP_PASS"
  echo "PC_SMTP_FROM=$SMTP_FROM_NAME <$SMTP_FROM_ADDR>"
} >> "$tmp"
install -m 600 "$tmp" "$ENV"; rm -f "$tmp"
unset SMTP_PASS

echo "== 3/3 重新创建 API 容器以加载配置（不重建镜像）"
docker compose up -d api >/dev/null 2>&1
for _ in $(seq 1 40); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q api)")" = healthy ] && break; sleep 3
done
docker compose exec -T web nginx -s reload </dev/null >/dev/null 2>&1 || true
ready=$(docker compose exec -T api python -c "from app.core.config import get_settings; print(get_settings().email_delivery_ready)" </dev/null)
if [ "$ready" = "True" ]; then
  echo "完成：邮件服务已启用，注册验证码与找回密码邮件将从 $SMTP_FROM_ADDR 发出。"
else
  echo "API 未识别到邮件配置，请检查 $ENV。"; exit 1
fi
