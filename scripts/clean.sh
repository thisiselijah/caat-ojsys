#!/usr/bin/env bash
# Deletes every row of the app's tables (schema "public"), keeping the tables,
# the migration history and the database itself. Ids start again from 1.
# Everything goes: accounts, courses, problems, submissions — and the system
# settings unless --keep-settings. A backup is made first (scripts/export.sh).
#
# Usage: scripts/clean.sh [--keep-settings] [--no-backup] [--yes]
#   --keep-settings   keep 系統設定 (they no longer name who changed them)
#   --no-backup       skip the backup
#   --yes             don't ask (for scripts); otherwise type the database name
#
# Afterwards nobody can log in: create the first teacher with
#   cd web && sudo -u <app user> -H npm run user:create -- <帳號> teacher
source "$(dirname "$0")/common.sh"

keep_settings=0
backup=1
yes=0
while [ $# -gt 0 ]; do
  case "$1" in
    --keep-settings) keep_settings=1 ;;
    --no-backup) backup=0 ;;
    --yes) yes=1 ;;
    -h | --help) sed -n '2,15p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
  shift
done

db_running || die "資料庫容器沒有在跑（docker compose up -d --wait db）"
db_has_schema || die "資料庫還沒有 schema（還沒跑過 migration），沒有東西可清"
name="$(db_name)"

info "資料庫「${name}」目前的資料"
db_sh 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
  select relname as 資料表, n_live_tup as 約略筆數
    from pg_stat_user_tables where schemaname = \$\$public\$\$ order by relname"'

if [ "$yes" -ne 1 ]; then
  echo "以上資料會全部刪除$([ $keep_settings -eq 1 ] && echo "（保留系統設定）")，資料表結構保留。"
  read -r -p "確定的話，輸入資料庫名稱「${name}」：" answer
  [ "$answer" = "$name" ] || die "名稱不符，什麼都沒做"
fi

if [ "$backup" -eq 1 ]; then
  "$ROOT/scripts/export.sh"
fi

info "清除資料"
# One transaction: all or nothing. TRUNCATE … CASCADE follows the foreign keys,
# so the settings are set aside first when they are kept (they reference users).
psql_db <<SQL
BEGIN;
$([ $keep_settings -eq 1 ] && echo "CREATE TEMP TABLE kept_settings ON COMMIT DROP AS SELECT key, value, updated_at FROM system_settings;")
DO \$\$
DECLARE
  tables text;
BEGIN
  SELECT string_agg(format('%I.%I', schemaname, tablename), ', ')
    INTO tables
    FROM pg_tables
   WHERE schemaname = 'public';
  IF tables IS NOT NULL THEN
    EXECUTE 'TRUNCATE ' || tables || ' RESTART IDENTITY CASCADE';
  END IF;
END
\$\$;
$([ $keep_settings -eq 1 ] && echo "INSERT INTO system_settings (key, value, updated_at) SELECT key, value, updated_at FROM kept_settings;")
COMMIT;
SQL

left="$(db_sh 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "
  select coalesce(sum(n), 0) from (
    select (xpath(\$\$/row/c/text()\$\$, query_to_xml(format(\$\$select count(*) as c from %I.%I\$\$, schemaname, tablename), false, true, \$\$\$\$)))[1]::text::int as n
      from pg_tables where schemaname = \$\$public\$\$ and tablename <> \$\$system_settings\$\$) t"')"
[ "$left" = "0" ] || die "清除後還剩 $left 筆資料"

info "完成：資料已清空，資料表與 migration 紀錄都在"
echo "建立第一個教師帳號：cd web && sudo -u ${APP_USER} -H npm run user:create -- <帳號> teacher"
