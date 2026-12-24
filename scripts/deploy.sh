#!/usr/bin/env bash
# Deploys CAAT OJ on this host from the current checkout: the first time once
# the setup in docs/deploy/install.md is done (.env, web/.env.local,
# compose.prod.yaml, the systemd unit), and after every update
# (sudo -u <app user> git pull first).
#
# Usage: scripts/deploy.sh [--dry-run] [--no-backup] [--yes]
#   --dry-run    check the setup and print the steps, change nothing
#   --no-backup  skip the backup before migrating
#   --yes        don't ask before stopping the site
#
# Steps: check the setup → start the database, the sandbox and the TikZ renderer (rebuilt if
# changed) → back up the database (scripts/export.sh) → stop the web app and the
# worker → npm ci, build, migrate → rebuild and start the worker → start the web
# app → check that it answers. The site is down from "stop" to "start", a few
# minutes; if a step fails there, it stays down and the script says how to go on.
# Mailpit is never started, and no volume is ever removed.
#
# Run it as an administrator who can sudo, not as root: git and npm run as the
# owner of the checkout (the app user), docker and systemctl through sudo.
#   DOCKER       how to call docker (default: docker if allowed, else "sudo docker")
#   SUDO         how to call sudo (default: sudo)
#   APP_USER     the app user (default: the owner of the checkout)
#   WEB_SERVICE  systemd unit of the web app (default: caat-oj)
#   WEB_URL      where the web app answers locally (default: http://127.0.0.1:3000)
#   BACKUP_DIR   where backups go (default: ~/caat-oj-backups)
source "$(dirname "$0")/common.sh"

dry=0
backup=1
yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1 ;;
    --no-backup) backup=0 ;;
    --yes) yes=1 ;;
    -h | --help) sed -n '2,27p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
  shift
done
WEB_SERVICE="${WEB_SERVICE:-caat-oj}"
WEB_URL="${WEB_URL:-http://127.0.0.1:3000}"
GUIDE="docs/deploy/install.md"

run() {
  if [ "$dry" -eq 1 ]; then
    printf '    (dry-run) %s\n' "$*"
  else
    "$@"
  fi
}

# KEY's value in the env file on stdin (quotes stripped), empty if unset.
env_value() { sed -n "s/^$1=//p" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }
# The env files are the app user's, readable by them alone.
read_app_file() { as_app cat "$1" 2>/dev/null; }

# ── Check the setup ───────────────────────────────────────────────────────────
commit="$(repo_git rev-parse --short HEAD 2>/dev/null || echo '?')"
info "檢查設定（版本 ${commit}，以 ${APP_USER} 執行 git 與 npm）"
need git
need node
need npm
need curl
[ "$(id -u)" -ne 0 ] || die "請用可以 sudo 的管理員帳號執行，不要用 root（git 與 npm 會以 ${APP_USER} 執行）"
[ "$APP_USER" != root ] || die "程式目錄屬於 root：應該屬於跑網站的帳號（見 ${GUIDE}）"
$DOCKER compose version >/dev/null 2>&1 || die "需要 Docker Compose v2（$DOCKER compose）"

# The Node.js the code needs: web/package.json "engines" (Map.groupBy, and the
# user:create / user:password scripts are TypeScript run by node itself).
node_min="$(node -e '
  const want = require("./web/package.json").engines.node.replace(/^>=\s*/, "").split(".").map(Number);
  const have = process.versions.node.split(".").map(Number);
  for (let i = 0; i < want.length; i++) {
    if ((have[i] ?? 0) !== want[i]) {
      if ((have[i] ?? 0) < want[i]) { console.log(want.join(".")); process.exit(1); }
      break;
    }
  }')" || die "Node.js 太舊（$(node -v)），至少要 ${node_min}"

# Nothing changed by hand: what gets built (and run by docker as root) is what was pulled.
dirty="$(repo_git --no-optional-locks status --porcelain --untracked-files=no)"
[ -z "$dirty" ] || die "程式目錄有沒 commit 的修改，不部署（看清楚是誰改的，再 git checkout -- 或 git stash）：
$dirty"

env_file="$(read_app_file .env)" || die "找不到 .env（見 ${GUIDE}「設定」）"
pg_password="$(env_value POSTGRES_PASSWORD <<<"$env_file")"
[ -n "$pg_password" ] && [ "$pg_password" != "oj" ] || die ".env 要設定 POSTGRES_PASSWORD，不能用預設值"
case "$(env_value COMPOSE_FILE <<<"$env_file")" in
  *compose.prod.yaml*)
    [ -f compose.prod.yaml ] || die ".env 的 COMPOSE_FILE 用了 compose.prod.yaml，但檔案不存在"
    # Installed before the tikz container: it gets the default network (nothing else is on it) and uncapped logs.
    grep -q '^ *tikz:' compose.prod.yaml ||
      warn "compose.prod.yaml 沒有 tikz（畫圖的容器）：在 services 加「tikz: { networks: [tikz], logging: *logging }」、在 networks 加「tikz:」（見 scripts/templates/compose.prod.yaml）"
    ;;
  *) warn ".env 的 COMPOSE_FILE 沒有 compose.prod.yaml：sandbox 與資料庫不會分開網路，log 也不限大小" ;;
esac

local_env=web/.env.local
local_file="$(read_app_file "$local_env")" || die "找不到 ${local_env}（見 ${GUIDE}「設定」）"
for key in DATABASE_URL SESSION_SECRET APP_URL GO_JUDGE_URL; do
  [ -n "$(env_value "$key" <<<"$local_file")" ] || die "$local_env 缺少 $key"
done
secret="$(env_value SESSION_SECRET <<<"$local_file")"
[ "${#secret}" -ge 32 ] || die "SESSION_SECRET 太短（至少 32 字元，用 openssl rand -hex 32 產生）"
case "$(env_value APP_URL <<<"$local_file")" in
  https://*) ;;
  *) warn "APP_URL 不是 https：正式環境的登入 cookie 只會在 HTTPS 下送出" ;;
esac
grep -q '\$' <<<"$local_file" && warn "$local_env 裡有「\$」：Next.js 會把它當變數展開，密碼可能被改掉"
[ "$(as_app stat -c %a "$local_env" 2>/dev/null || as_app stat -f %Lp "$local_env")" = "600" ] ||
  warn "$local_env 應該只有 ${APP_USER} 能讀（chmod 600）"
# The web app's password must be the database's, or the migration fails with the site already down.
url_password="$(node -e 'try { console.log(decodeURIComponent(new URL(process.argv[1]).password)) } catch { }' \
  "$(env_value DATABASE_URL <<<"$local_file")")"
[ "$url_password" = "$pg_password" ] ||
  die "$local_env 的 DATABASE_URL 密碼和 .env 的 POSTGRES_PASSWORD 不同（資料庫用的是第一次建立時 .env 的值）"

# The tikz image's first build downloads TeX Live (tikz/Dockerfile: the default of TL_REPO).
if ! $DOCKER image inspect caat-ojsys-tikz >/dev/null 2>&1; then
  tl_repo="$(env_value TIKZ_TL_REPO <<<"$env_file")"
  tl_repo="${tl_repo:-https://ftp.math.utah.edu/pub/tex/historic/systems/texlive/2025/tlnet-final}"
  curl -fsS -o /dev/null --max-time 20 -r 0-0 "$tl_repo/install-tl-unx.tar.gz" ||
    die "連不到 TeX Live 的下載點（${tl_repo}）：畫圖的容器第一次建置要下載它。換一個鏡像站：.env 加 TIKZ_TL_REPO=（見 tikz/README.md）"
fi

# The build downloads Noto Serif TC from Google Fonts (src/fonts/index.ts).
curl -fsS -o /dev/null --max-time 15 "https://fonts.googleapis.com/css2?family=Noto+Serif+TC" ||
  die "連不到 fonts.googleapis.com（原因是上面 curl 的訊息）：build 要從這裡下載中文字型"
curl -sS -o /dev/null --max-time 15 https://fonts.gstatic.com/ ||
  die "連不到 fonts.gstatic.com（原因是上面 curl 的訊息）：build 要從這裡下載中文字型"

has_unit=0
# Not grep -q: it may exit before systemctl is done writing, and under pipefail the
# SIGPIPE that systemctl gets then fails the check.
if command -v systemctl >/dev/null 2>&1 &&
  systemctl list-unit-files "$WEB_SERVICE.service" 2>/dev/null | grep "^$WEB_SERVICE.service" >/dev/null; then
  has_unit=1
else
  warn "找不到 systemd 服務 ${WEB_SERVICE}：網站要自己停止與啟動（${GUIDE}「啟動」）"
fi

if [ "$dry" -eq 0 ] && [ "$yes" -ne 1 ]; then
  read -r -p "部署 ${commit} 會讓網站停機幾分鐘，繼續？[y/N] " answer
  [ "$answer" = "y" ] || [ "$answer" = "Y" ] || die "沒有部署"
fi

# ── Database and sandbox ──────────────────────────────────────────────────────
# First, so that the backup sees the database even if it had been stopped.
info "啟動資料庫、sandbox 與畫圖服務（有改動才重建；畫圖服務第一次要下載 TeX Live）"
run compose up -d --build --wait db go-judge tikz

# ── Back up ───────────────────────────────────────────────────────────────────
backup_file=""
if [ "$backup" -eq 0 ]; then
  info "略過備份（--no-backup）"
elif [ "$dry" -eq 1 ]; then
  info "備份資料庫"
  run "$ROOT/scripts/export.sh"
elif db_has_schema; then
  info "備份資料庫"
  dir="${BACKUP_DIR:-$HOME/caat-oj-backups}"
  (umask 077 && mkdir -p "$dir")
  backup_file="$dir/oj-$(date +%Y%m%d-%H%M%S)-before-${commit}.dump"
  "$ROOT/scripts/export.sh" -o "$backup_file"
else
  info "略過備份（資料庫還沒有 schema：第一次部署）"
fi

# ── Only a database at the current baseline ───────────────────────────────────
# web/drizzle is one baseline. Drizzle runs every migration newer than the last
# one recorded, so on a database built by older migrations it would run the
# baseline on top of its tables and fail, with the site already down. Such a
# database stops here instead, while the site is still up and before anything
# changes. v0.1.1 brings it up to the migrations this baseline replaces (the
# baseline keeps the timestamp of the last of them, so then nothing more is needed).
if [ "$dry" -eq 0 ] && db_has_schema; then
  baseline_when="$(sed -n '/"when"/{s/[^0-9]//g;p;q;}' web/drizzle/meta/_journal.json)"
  last_when="$(db_sh 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select coalesce(max(created_at), 0) from drizzle.__drizzle_migrations"')"
  if [ -n "$baseline_when" ] && [ "$last_when" -lt "$baseline_when" ]; then
    die "資料庫是舊版的 migration 建的：這一版只支援目前的 baseline，沒辦法直接升級。
  先部署 v0.1.1 把資料庫升上來，再部署這一版：
    sudo -u $APP_USER git -C $ROOT checkout v0.1.1 && scripts/deploy.sh
    sudo -u $APP_USER git -C $ROOT checkout main && scripts/deploy.sh
  （比合併前的 migration 0025 還舊的，v0.1.1 會再說要先部署哪一版。）網站沒有停，資料庫也沒有改動。"
  fi
fi

# ── Web app and worker ────────────────────────────────────────────────────────
# From here the site is down. If a step fails, say where things stand.
# The offline C/C++ reference (web/public/cppreference) behind the editor's 「C++ 參考」 link.
# Before anything stops: it is a download, and not worth failing the deploy over.
info "C/C++ 參考文件（cppreference）"
run as_app sh -c 'cd web && npm run --silent cppreference' ||
  warn "下載 C/C++ 參考文件失敗（github.com）：網站照常運作，只是編輯器旁沒有「C++ 參考」；之後再部署一次即可"

deployed_file="$ROOT/.git/caat-oj-deployed"
previous="$(as_app cat "$deployed_file" 2>/dev/null || true)"
step=""
state="網站和 worker 目前都停著"
on_exit() {
  local code=$?
  [ "$code" -ne 0 ] && [ -n "$step" ] || return 0
  printf '\n\033[31m部署在「%s」失敗：%s。\033[0m\n' "$step" "$state" >&2
  {
    echo "- 修好原因後重新執行 scripts/deploy.sh（會再備份一次；不想要就加 --no-backup）。"
    if [ -n "$previous" ]; then
      echo "- 或回到上一次部署成功的版本 ${previous:0:7}："
      echo "    sudo -u $APP_USER git -C $ROOT checkout $previous && scripts/deploy.sh --no-backup"
      echo "  這次的 migration 若已套用，先還原備份${backup_file:+ $backup_file}（docs/deploy/operations.md「備份與還原」）。"
    fi
  } >&2
}
trap on_exit EXIT
[ "$dry" -eq 1 ] && trap - EXIT

info "停止網站與 worker"
step="停止網站與 worker"
if [ "$has_unit" -eq 1 ]; then
  run $SUDO systemctl stop "$WEB_SERVICE"
fi
run compose stop worker

info "安裝套件（以 ${APP_USER} 執行）"
step="安裝套件（npm ci）"
# devDependencies too, even if NODE_ENV=production is set: the build and drizzle-kit need them.
run as_app sh -c 'cd web && npm ci --include=dev'
info "建置網站"
step="建置網站（npm run build）"
run as_app sh -c 'cd web && npm run build'
info "套用 migration"
step="套用 migration（npm run db:migrate）"
run as_app sh -c 'cd web && npm run db:migrate'

info "重建並啟動 worker"
step="重建並啟動 worker"
run compose up -d --build --wait worker

state="worker 已經啟動，網站沒有"
if [ "$has_unit" -eq 1 ]; then
  info "啟動網站"
  step="啟動網站"
  run $SUDO systemctl start "$WEB_SERVICE"
fi

# ── Check ─────────────────────────────────────────────────────────────────────
if [ "$dry" -eq 1 ]; then
  info "dry-run 完成：設定沒有問題，以上步驟都沒有執行"
  exit 0
fi
if [ "$has_unit" -eq 1 ]; then
  info "確認網站有回應（${WEB_URL}）"
  step="確認網站有回應（sudo journalctl -u $WEB_SERVICE -n 50）"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fs -o /dev/null "$WEB_URL/"; then ok=1; break; fi # quiet: refused until it's up
    sleep 2
  done
  [ "$ok" -eq 1 ] || die "網站 60 秒內沒有回應：sudo journalctl -u $WEB_SERVICE -n 50"
fi
step=""
as_app sh -c 'git -C "$1" rev-parse HEAD > "$2"' sh "$ROOT" "$deployed_file" ||
  warn "記不下這次部署的版本（${deployed_file}）"
if [ "$has_unit" -eq 1 ]; then
  info "部署完成：${commit}。請到「系統監控」確認三張卡都是綠的"
else
  info "部署完成：${commit}，但網站要自己啟動（找不到 systemd 服務 ${WEB_SERVICE}）"
fi
