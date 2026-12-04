#!/usr/bin/env bash
# Restore a dump produced by backup.sh. DESTRUCTIVE: replaces the current database contents.
#   scripts/restore.sh backups/privateconnect-20261203-033000.dump
#   MODE=local scripts/restore.sh <file>
set -euo pipefail
cd "$(dirname "$0")/.."
FILE="${1:?用法：scripts/restore.sh <备份文件>}"
MODE="${MODE:-docker}"
[ -s "$FILE" ] || { echo "找不到备份文件：$FILE" >&2; exit 1; }

echo "即将用 $FILE 覆盖当前数据库，现有数据将被替换。"
read -r -p "输入 RESTORE 确认：" ans
[ "$ans" = "RESTORE" ] || { echo "已取消"; exit 1; }

if [ "$MODE" = "docker" ]; then
  docker compose stop api
  docker compose exec -T db pg_restore -U privateconnect -d privateconnect --clean --if-exists --no-owner < "$FILE"
  docker compose start api
else
  pg_restore -d "${PGDATABASE:-privateconnect}" --clean --if-exists --no-owner "$FILE"
fi
echo "恢复完成。请登录后台核对最近订单与订阅。"
