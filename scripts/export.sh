#!/usr/bin/env bash
# Exports the database (pg_dump) to a file only you can read.
#
# Usage: scripts/export.sh [-o FILE] [--sql]
#   -o FILE   where to write (default: $BACKUP_DIR/oj-<date>-<time>.dump,
#             BACKUP_DIR defaults to ~/caat-oj-backups, outside the repo)
#   --sql     plain SQL instead of pg_dump's custom format
#
# The dump holds password hashes and settings (SMTP password included): keep it
# private, and copy it to another machine. Restore (stop the web app and the
# worker first):
#   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --single-transaction' < FILE
source "$(dirname "$0")/common.sh"

out=""
format="custom"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="${2:?-o needs a file}"; shift 2 ;;
    --sql) format="sql"; shift ;;
    -h | --help) sed -n '2,14p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
done

db_running || die "資料庫容器沒有在跑（docker compose up -d --wait db）"

if [ -z "$out" ]; then
  dir="${BACKUP_DIR:-$HOME/caat-oj-backups}"
  (umask 077 && mkdir -p "$dir")
  out="$dir/oj-$(date +%Y%m%d-%H%M%S).$([ "$format" = sql ] && echo sql || echo dump)"
fi
case "$(cd "$(dirname "$out")" && pwd)/" in
  "$ROOT"/*) warn "備份檔在 repo 裡（${out}），小心不要 commit" ;;
esac

info "匯出資料庫到 $out"
umask 077
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT
if [ "$format" = sql ]; then
  db_sh 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$tmp"
  grep -q 'PostgreSQL database dump complete' "$tmp" || die "匯出不完整"
else
  db_sh 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$tmp"
  # Read it back: a dump that can't be listed can't be restored either.
  compose exec -T db pg_restore --list <"$tmp" >/dev/null || die "匯出的檔案讀不回來"
fi
mv "$tmp" "$out"
trap - EXIT

info "完成：${out}（$(du -h "$out" | cut -f1)）"
