#!/usr/bin/env bash
# Logical backup of the ClauBridge database (internal name: privateconnect) (custom format, compressed).
#   scripts/backup.sh                 # docker compose deployment (default)
#   MODE=local scripts/backup.sh      # local PostgreSQL, uses PC_DATABASE_URL-style env or `privateconnect`
# Keeps the newest $KEEP files in $BACKUP_DIR. Schedule with cron/launchd, e.g. daily at 03:30.
set -euo pipefail
cd "$(dirname "$0")/.."

BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP="${KEEP:-14}"
MODE="${MODE:-docker}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$BACKUP_DIR/privateconnect-$STAMP.dump"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077

if [ "$MODE" = "docker" ]; then
  docker compose exec -T db pg_dump -U privateconnect -d privateconnect -Fc > "$OUT.partial"
else
  pg_dump -d "${PGDATABASE:-privateconnect}" -Fc > "$OUT.partial"
fi

# Refuse to keep an empty/corrupt dump: pg_restore must be able to read its table of contents.
if [ "$MODE" = "docker" ]; then
  check() { docker compose exec -T db pg_restore -l < "$1" >/dev/null 2>&1; }
else
  check() { pg_restore -l "$1" >/dev/null 2>&1; }
fi
if [ ! -s "$OUT.partial" ] || ! check "$OUT.partial"; then
  rm -f "$OUT.partial"; echo "备份失败：导出文件无效" >&2; exit 1
fi
mv "$OUT.partial" "$OUT"
echo "已备份：$OUT ($(du -h "$OUT" | cut -f1))"

# Rotate.
ls -1t "$BACKUP_DIR"/privateconnect-*.dump 2>/dev/null | tail -n +"$((KEEP + 1))" | while read -r old; do rm -f "$old"; done
