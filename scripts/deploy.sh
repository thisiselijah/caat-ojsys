#!/usr/bin/env bash
# Deploys CAAT OJ on this host from the current checkout, or updates it to it
# (git pull first). The first install (.env, web/.env.local, compose.prod.yaml,
# the systemd unit and Nginx) is described in README.md「部署」.
#
# Usage: scripts/deploy.sh [--dry-run] [--no-backup] [--yes]
#   --dry-run    check the setup and print the steps, change nothing
#   --no-backup  skip the backup before migrating
#   --yes        don't ask before stopping the site
#
# Steps: check the setup → back up the database (scripts/export.sh) → start the
# database and the sandbox (rebuilt if changed) → stop the web app and the worker
# → npm ci, build, migrate → rebuild and start the worker → start the web app →
# check that it answers. The site is down from "stop" to "start", a few minutes.
# Mailpit is never started, and no volume is ever removed.
#
# Run it as the user that owns the checkout (not root: npm builds there).
#   DOCKER       how to call docker (default: docker; "sudo docker" if needed)
#   SUDO         how to call systemctl (default: sudo)
#   WEB_SERVICE  systemd unit of the web app (default: caat-oj)
#   WEB_URL      where the web app answers locally (default: http://127.0.0.1:3000)
source "$(dirname "$0")/common.sh"

dry=0
backup=1
yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1 ;;
    --no-backup) backup=0 ;;
    --yes) yes=1 ;;
    -h | --help) sed -n '2,23p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
  shift
done
WEB_SERVICE="${WEB_SERVICE:-caat-oj}"
WEB_URL="${WEB_URL:-http://127.0.0.1:3000}"

run() {
  if [ "$dry" -eq 1 ]; then
    printf '    (dry-run) %s\n' "$*"
  else
    "$@"
  fi
}

env_value() { # env_value FILE KEY → the value (quotes stripped), empty if unset
  sed -n "s/^$2=//p" "$1" 2>/dev/null | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

# ── Check the setup ───────────────────────────────────────────────────────────
info "檢查設定（$(git -C "$ROOT" describe --always --dirty 2>/dev/null || echo 'not a git checkout')）"
need git
need node
need npm
need curl
$DOCKER compose version >/dev/null 2>&1 || die "需要 Docker Compose v2（$DOCKER compose）"
[ "$(id -u)" -ne 0 ] || die "請用擁有這個目錄的一般帳號執行，不要用 root"
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 20 ] || die "Node.js 太舊（$(node -v)），至少要 20"

[ -f .env ] || die "找不到 .env（見 README「部署」第 2 步）"
pg_password="$(env_value .env POSTGRES_PASSWORD)"
[ -n "$pg_password" ] && [ "$pg_password" != "oj" ] || die ".env 要設定 POSTGRES_PASSWORD，不能用預設值"
case "$(env_value .env COMPOSE_FILE)" in
  *compose.prod.yaml*) [ -f compose.prod.yaml ] || die ".env 的 COMPOSE_FILE 用了 compose.prod.yaml，但檔案不存在" ;;
  *) warn ".env 的 COMPOSE_FILE 沒有 compose.prod.yaml：沙箱與資料庫不會分開網路，log 也不限大小" ;;
esac

local_env=web/.env.local
[ -f "$local_env" ] || die "找不到 ${local_env}（見 README「部署」第 2 步）"
for key in DATABASE_URL SESSION_SECRET APP_URL GO_JUDGE_URL; do
  [ -n "$(env_value "$local_env" "$key")" ] || die "$local_env 缺少 $key"
done
secret="$(env_value "$local_env" SESSION_SECRET)"
[ "${#secret}" -ge 32 ] || die "SESSION_SECRET 太短（至少 32 字元，用 openssl rand -hex 32 產生）"
case "$(env_value "$local_env" APP_URL)" in
  https://*) ;;
  *) warn "APP_URL 不是 https：正式環境的登入 cookie 只會在 HTTPS 下送出" ;;
esac
grep -q '\$' "$local_env" && warn "$local_env 裡有「\$」：Next.js 會把它當變數展開，密碼可能被改掉"
[ "$(stat -c %a "$local_env" 2>/dev/null || stat -f %Lp "$local_env")" = "600" ] || warn "$local_env 應該只有自己能讀（chmod 600）"

has_unit=0
if command -v systemctl >/dev/null 2>&1 &&
  systemctl list-unit-files "$WEB_SERVICE.service" 2>/dev/null | grep -q "^$WEB_SERVICE.service"; then
  has_unit=1
else
  warn "找不到 systemd 服務 ${WEB_SERVICE}：網站要自己停止與啟動（README「部署」第 3 步）"
fi

if [ "$dry" -eq 0 ] && [ "$yes" -ne 1 ]; then
  read -r -p "部署會讓網站停機幾分鐘，繼續？[y/N] " answer
  [ "$answer" = "y" ] || [ "$answer" = "Y" ] || die "沒有部署"
fi

# ── Back up ───────────────────────────────────────────────────────────────────
if [ "$backup" -eq 1 ] && db_running && db_has_schema; then
  info "備份資料庫"
  run "$ROOT/scripts/export.sh"
else
  info "略過備份（$([ "$backup" -eq 0 ] && echo '--no-backup' || echo '資料庫還沒有資料')）"
fi

# ── Database and sandbox ──────────────────────────────────────────────────────
info "啟動資料庫與沙箱（有改動才重建）"
run compose up -d --build --wait db go-judge

# ── Web app and worker ────────────────────────────────────────────────────────
info "停止網站與 worker"
if [ "$has_unit" -eq 1 ]; then
  run $SUDO systemctl stop "$WEB_SERVICE"
fi
run compose stop worker

info "安裝套件、建置網站、套用 migration"
# devDependencies too: the build and drizzle-kit need them.
run sh -c 'cd web && npm ci && npm run build && npm run db:migrate'

info "重建並啟動 worker"
run compose up -d --build --wait worker

if [ "$has_unit" -eq 1 ]; then
  info "啟動網站"
  run $SUDO systemctl start "$WEB_SERVICE"
fi

# ── Check ─────────────────────────────────────────────────────────────────────
if [ "$dry" -eq 1 ]; then
  info "dry-run 完成：設定沒有問題，以上步驟都沒有執行"
  exit 0
fi
if [ "$has_unit" -eq 1 ]; then
  info "確認網站有回應（${WEB_URL}）"
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null "$WEB_URL/"; then
      info "部署完成：$(git describe --always --dirty 2>/dev/null)。請到「系統監控」確認三張卡都是綠的"
      exit 0
    fi
    sleep 2
  done
  die "網站 60 秒內沒有回應：sudo journalctl -u $WEB_SERVICE -n 50"
fi
info "部署完成，但網站要自己啟動（找不到 systemd 服務 ${WEB_SERVICE}）"
