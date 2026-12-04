#!/usr/bin/env bash
# Temporary public demo of ClauBridge over a free HTTPS tunnel.
#
# TUNNEL_PROVIDER=auto (default): try a Cloudflare Quick Tunnel (https://*.trycloudflare.com) once;
#   if Cloudflare refuses (it rate-limits quick tunnels with HTTP 429), fall back to localhost.run
#   (https://*.lhr.life, over the system ssh; no install, no account).
# TUNNEL_PROVIDER=cloudflare | localhostrun forces one provider.
#
# Client IPs: Cloudflare sets CF-Connecting-IP itself, so it is trusted. localhost.run forwards
# client-supplied X-Forwarded-For / X-Real-IP unchanged, so behind it NO forwarded header is trusted
# (every visitor counts as 127.0.0.1: rate limits become shared and stricter, never weaker).
#
#   scripts/public-tunnel.sh start    # build, migrate, start API + web + tunnel, print the URL
#   scripts/public-tunnel.sh status   # show processes and URL
#   scripts/public-tunnel.sh stop     # stop everything started by this script
#
# Runs in PRODUCTION mode against its own database (privateconnect_public): no demo accounts,
# generated secrets, Secure cookies, API docs disabled. Production modes: bank transfer confirmed by
# staff (PC_PAYMENT_MODE=manual) and staff-delivered access details (PC_PROVISIONER=manual). Everything binds to 127.0.0.1; only the tunnel is public.
# State (secrets, owner credentials, logs, pids) lives in .public/ (git-ignored, mode 700).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATE="$ROOT/.public"
DB_NAME="${PC_PUBLIC_DB:-privateconnect_public}"
API_PORT="${PC_API_PORT:-8100}"
WEB_PORT="${PC_WEB_PORT:-4173}"
VENV="$ROOT/backend/.venv/bin"

mkdir -p "$STATE"; chmod 700 "$STATE"; umask 077

running() { [ -f "$STATE/$1.pid" ] && kill -0 "$(cat "$STATE/$1.pid")" 2>/dev/null; }
# Latest URL the tunnel reported (localhost.run rotates free domains; the newest one wins).
url() { { grep -aEo 'https://[a-z0-9.-]+\.(trycloudflare\.com|lhr\.life)' "$STATE/tunnel.log" 2>/dev/null || true; } | tail -1; }
kill_tree() { pkill -P "$1" 2>/dev/null || true; kill "$1" 2>/dev/null || true; }

stop() {
  for p in tunnel web api; do
    if running "$p"; then kill_tree "$(cat "$STATE/$p.pid")"; echo "stopped $p"; fi
    rm -f "$STATE/$p.pid"
  done
}

status() {
  for p in api web tunnel; do
    if running "$p"; then echo "$p: running (pid $(cat "$STATE/$p.pid"))"; else echo "$p: stopped"; fi
  done
  echo "provider: $(cat "$STATE/provider" 2>/dev/null || echo -)"
  echo "url: $(url)"
}

start() {
  stop >/dev/null 2>&1 || true

  # 1. Secrets: generated once, reused across restarts so sessions and stored credentials survive.
  if [ ! -f "$STATE/secrets.env" ]; then
    gen() { python3 -c "import secrets; print(secrets.token_urlsafe(48))"; }
    printf 'PC_SECRET_KEY=%s\nPC_PAYMENT_WEBHOOK_SECRET=%s\n' "$(gen)" "$(gen)" > "$STATE/secrets.env"
  fi
  set -a; . "$STATE/secrets.env"; set +a

  # 2. Tunnel first, so the API knows its public origin.
  PROVIDER="${TUNNEL_PROVIDER:-auto}"
  PUBLIC_URL=""
  wait_url() { for _ in $(seq 1 "$1"); do PUBLIC_URL="$(url)"; [ -n "$PUBLIC_URL" ] && return 0; running tunnel || return 1; sleep 1; done; return 1; }

  if [ "$PROVIDER" = auto ] || [ "$PROVIDER" = cloudflare ]; then
    tries=1; [ "$PROVIDER" = cloudflare ] && tries=6
    for attempt in $(seq 1 "$tries"); do
      : > "$STATE/tunnel.log"
      nohup cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:$WEB_PORT" >> "$STATE/tunnel.log" 2>&1 &
      echo $! > "$STATE/tunnel.pid"
      wait_url 45 && break
      kill_tree "$(cat "$STATE/tunnel.pid")"
      echo "cloudflare attempt $attempt failed: $(tail -1 "$STATE/tunnel.log")" >&2
      if [ "$attempt" -lt "$tries" ]; then sleep $((attempt * 20)); fi
    done
    if [ -n "$PUBLIC_URL" ]; then echo cloudflare > "$STATE/provider"; fi
  fi

  if [ -z "$PUBLIC_URL" ] && { [ "$PROVIDER" = auto ] || [ "$PROVIDER" = localhostrun ]; }; then
    : > "$STATE/tunnel.log"
    # Reconnect loop: the free tier drops/rotates sessions; each reconnect may print a new domain.
    nohup bash -c 'while true; do
        ssh -T -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
            -o ExitOnForwardFailure=yes -R 80:127.0.0.1:'"$WEB_PORT"' nokey@localhost.run < /dev/null
        echo "[tunnel] disconnected at $(date), reconnecting in 5s"; sleep 5
      done' >> "$STATE/tunnel.log" 2>&1 &
    echo $! > "$STATE/tunnel.pid"
    if wait_url 45; then echo localhostrun > "$STATE/provider"; fi
  fi
  [ -n "$PUBLIC_URL" ] || { echo "no tunnel provider produced a URL; see $STATE/tunnel.log" >&2; stop; exit 1; }
  echo "$PUBLIC_URL" > "$STATE/url"

  export PC_ENV=production
  export PC_DATABASE_URL="postgresql+psycopg://localhost/$DB_NAME"
  export PC_PAYMENT_MODE=manual PC_PROVISIONER=manual
  export PC_COOKIE_SECURE=true
  if [ "$(cat "$STATE/provider")" = cloudflare ]; then
    export PC_TRUST_PROXY_HEADERS=true PC_CLIENT_IP_HEADER=cf-connecting-ip
  else
    export PC_TRUST_PROXY_HEADERS=false   # localhost.run passes client-supplied IP headers through
  fi
  export PC_PUBLIC_BASE_URL="$PUBLIC_URL" PC_CORS_ORIGINS="[\"$PUBLIC_URL\"]"
  export PC_RUN_SCHEDULER=true

  # 3. Database: isolated from the development database; schema + reference data only (no demo data).
  psql -lqt | cut -d'|' -f1 | grep -qw "$DB_NAME" || createdb "$DB_NAME"
  (cd "$ROOT/backend" && "$VENV/python" -c "from app.core.config import get_settings; get_settings().assert_production_ready()" \
     && "$VENV/alembic" upgrade head >/dev/null && "$VENV/python" -m app.cli seed)

  # 4. Owner account: created once with a random password, written only to a 0600 file.
  if [ ! -f "$STATE/admin-credentials.txt" ]; then
    ADMIN_EMAIL="${PC_PUBLIC_ADMIN_EMAIL:-admin@example.com}"
    ADMIN_PW="$(python3 -c "import secrets,string; a=string.ascii_letters+string.digits; print('Pc-' + ''.join(secrets.choice(a) for _ in range(22)) + '!9')")"
    (cd "$ROOT/backend" && PC_ADMIN_PASSWORD="$ADMIN_PW" "$VENV/python" -m app.cli create-admin --email "$ADMIN_EMAIL" --name 站点所有者 --role owner)
    printf 'Admin portal: <public URL>/admin\nEmail: %s\nPassword: %s\n' "$ADMIN_EMAIL" "$ADMIN_PW" > "$STATE/admin-credentials.txt"
  fi

  # 5. API (127.0.0.1 only; one worker because rate limits are in-process).
  (cd "$ROOT/backend" && nohup "$VENV/uvicorn" app.main:app --host 127.0.0.1 --port "$API_PORT" --workers 1 --no-server-header \
     >> "$STATE/api.log" 2>&1 & echo $! > "$STATE/api.pid")

  # 6. Web: production build served by `vite preview`, proxying /api to the API.
  (cd "$ROOT/frontend" && npm run build >/dev/null)
  (cd "$ROOT/frontend" && PC_WEB_PORT="$WEB_PORT" PC_API_ORIGIN="http://127.0.0.1:$API_PORT" \
     nohup npx vite preview >> "$STATE/web.log" 2>&1 & echo $! > "$STATE/web.pid")

  for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$WEB_PORT/api/health" >/dev/null 2>&1 && break; sleep 1; done
  status
  echo "owner credentials: $STATE/admin-credentials.txt"
}

case "${1:-}" in
  start) start ;;
  stop) stop ;;
  status) status ;;
  *) echo "usage: $0 start|stop|status" >&2; exit 2 ;;
esac
