#!/usr/bin/env bash
# Uninstalls CAAT OJ from this host, after exporting the database:
#   1. exports the database (scripts/export.sh) to BACKUP_DIR, outside the
#      checkout; if the export fails, nothing is removed
#   2. stops and disables the web app, removes its systemd unit file
#   3. removes the Nginx site (sites-enabled/ and sites-available/caat-oj)
#   4. removes the containers, their networks, the images built for them and
#      the database volume: every account, problem and submission
# Only the export brings the data back: scripts/install.sh restores it into a fresh
# install (docs/deploy/migrate.md).
#
# Usage: scripts/destroy.sh [--yes]
#   --yes  don't ask (for scripts); otherwise type the project's name
#
# Left in place, listed at the end: the checkout (this script is in it) with its
# .env files, the export, the app user, and the images pulled from Docker Hub.
#
# Run it from the install (/opt/caat-oj) as an administrator who can sudo (see
# scripts/deploy.sh); from anywhere else it stops without removing anything.
#   DOCKER       how to call docker (default: docker if allowed, else "sudo docker")
#   SUDO         how to call sudo (default: sudo)
#   WEB_SERVICE  systemd unit of the web app (default: caat-oj)
#   NGINX_SITE   name of the Nginx site (default: caat-oj)
#   BACKUP_DIR   where the export goes (default: ~/caat-oj-backups)
source "$(dirname "$0")/common.sh"

yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) yes=1 ;;
    -h | --help) sed -n '2,24p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
  shift
done
WEB_SERVICE="${WEB_SERVICE:-caat-oj}"
NGINX_SITE="${NGINX_SITE:-caat-oj}"

$DOCKER compose version >/dev/null 2>&1 || die "需要 Docker Compose v2（$DOCKER compose）"
project="$(sed -n 's/^name: *//p' compose.yaml)"
[ -n "$project" ] || die "compose.yaml 沒有 name:"

unit_file="/etc/systemd/system/$WEB_SERVICE.service"
has_unit=0
if command -v systemctl >/dev/null 2>&1 &&
  systemctl list-unit-files "$WEB_SERVICE.service" 2>/dev/null | grep "^$WEB_SERVICE.service" >/dev/null; then
  has_unit=1
fi
nginx_files=()
for f in "/etc/nginx/sites-enabled/$NGINX_SITE" "/etc/nginx/sites-available/$NGINX_SITE"; do
  if [ -e "$f" ] || [ -L "$f" ]; then nginx_files+=("$f"); fi
done

# ── Only from the install ─────────────────────────────────────────────────────
# compose.yaml names the project, so from any other clone (e.g. the one install.sh
# ran from) this would still remove the installed system's containers and database,
# and list that clone and its owner as the checkout and app user to delete. The
# install is where the web app's unit runs, or, once the unit is gone (an uninstall
# stopped halfway), a checkout with the compose.prod.yaml that installing writes.
unit_root=""
if [ "$has_unit" -eq 1 ]; then
  unit_root="$(systemctl show -P WorkingDirectory "$WEB_SERVICE" 2>/dev/null || true)"
  unit_root="${unit_root%/}"
  unit_root="${unit_root%/web}"
fi
if [ -n "$unit_root" ] && [ "$unit_root" != "$ROOT" ]; then
  die "這裡（${ROOT}）不是安裝目錄：網站服務 ${WEB_SERVICE} 跑在 ${unit_root}。
  到安裝目錄執行：${unit_root}/scripts/destroy.sh
  什麼都沒有刪。"
elif [ -z "$unit_root" ] && [ ! -f compose.prod.yaml ]; then
  die "這裡（${ROOT}）不是安裝目錄：沒有安裝時產生的 compose.prod.yaml，也找不到網站服務 ${WEB_SERVICE}。
  到安裝目錄執行，預設是 /opt/caat-oj/scripts/destroy.sh。
  什麼都沒有刪。"
fi

# ── What goes ─────────────────────────────────────────────────────────────────
info "會刪除的東西（compose 專案「${project}」）"
compose ps -a
volumes="$($DOCKER volume ls -q --filter "label=com.docker.compose.project=$project")"
echo "volume：${volumes:-（沒有）}"
[ "$has_unit" -eq 0 ] || echo "systemd 服務：${WEB_SERVICE}（停止、停用，刪除 ${unit_file}）"
[ ${#nginx_files[@]} -eq 0 ] || echo "Nginx 站台：${nginx_files[*]}"
if db_running && db_has_schema; then
  db_sh 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
    select relname as 資料表, n_live_tup as 約略筆數
      from pg_stat_user_tables where schemaname = \$\$public\$\$ and n_live_tup > 0 order by relname"'
fi

if [ "$yes" -ne 1 ]; then
  echo "先匯出資料庫，再刪除以上全部：容器、網路、建置的映像檔、資料庫 volume、systemd 服務與 Nginx 站台。"
  read -r -p "確定的話，輸入專案名稱「${project}」：" answer
  [ "$answer" = "$project" ] || die "名稱不符，什麼都沒做"
fi

# ── Export ────────────────────────────────────────────────────────────────────
# Before anything is removed: set -e stops the script here if it fails.
export_file=""
if [ -n "$volumes" ]; then
  # The database may be stopped: start it (alone) to export it.
  db_running || compose up -d --wait db
  if db_has_schema; then
    dir="${BACKUP_DIR:-$HOME/caat-oj-backups}"
    (umask 077 && mkdir -p "$dir")
    export_file="$dir/oj-$(date +%Y%m%d-%H%M%S)-uninstall.dump"
    "$ROOT/scripts/export.sh" -o "$export_file"
  else
    info "不用匯出：資料庫還沒有 schema（沒有部署過）"
  fi
else
  info "不用匯出：沒有資料庫 volume"
fi

# ── Remove ────────────────────────────────────────────────────────────────────
if [ "$has_unit" -eq 1 ]; then
  info "停止並移除網站的 systemd 服務（${WEB_SERVICE}）"
  $SUDO systemctl disable --now "$WEB_SERVICE"
  $SUDO rm -f "$unit_file"
  $SUDO systemctl daemon-reload
fi

# Installed for Let's Encrypt; the certificate itself stays.
$SUDO rm -f /etc/letsencrypt/renewal-hooks/deploy/caat-oj-nginx

if [ ${#nginx_files[@]} -gt 0 ]; then
  info "移除 Nginx 站台（${NGINX_SITE}）"
  $SUDO rm -f "${nginx_files[@]}"
  # A broken config would keep serving the old site: check before reloading.
  if $SUDO nginx -t 2>/dev/null; then
    $SUDO systemctl reload nginx
  else
    warn "nginx -t 失敗，沒有 reload：sudo nginx -t 看原因"
  fi
fi

info "刪除容器、網路、建置的映像檔與資料庫 volume"
# --rmi local: the images built here (worker, go-judge), not the ones pulled.
compose down --volumes --rmi local --remove-orphans

left="$($DOCKER volume ls -q --filter "label=com.docker.compose.project=$project")"
[ -z "$left" ] || die "還有 volume 沒刪掉：$left"

info "完成：CAAT OJ 已解除安裝"
if [ -n "$export_file" ]; then
  echo "資料庫匯出在 ${export_file}（含密碼雜湊與 SMTP 設定，請保管好）。"
  echo "重新安裝後要用回這些資料：scripts/install.sh 的「資料」選「使用之前匯出的資料」（docs/deploy/migrate.md）。"
fi
cat <<EOF
沒有動到、需要的話自己刪：
  程式目錄與設定檔   sudo rm -rf ${ROOT}（含 .env、web/.env.local）
  跑網站的帳號       sudo userdel --remove $APP_USER
  下載的映像檔       $DOCKER image rm postgres:17 axllent/mailpit:v1.34.0
EOF
