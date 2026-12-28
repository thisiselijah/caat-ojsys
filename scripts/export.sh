#!/usr/bin/env bash
# Exports the database (pg_dump) to a file only you can read.
#
# Usage: scripts/export.sh [-o FILE] [--sql] [--problems-only]
#   -o FILE          where to write (default: $BACKUP_DIR/oj-<date>-<time>.dump,
#                    BACKUP_DIR defaults to ~/caat-oj-backups, outside the repo)
#   --sql            plain SQL instead of pg_dump's custom format
#   --problems-only  only the problem bank: problems, their languages and test cases
#                    (SQL, default oj-problems-<date>-<time>.sql). No accounts, courses,
#                    assignments, submissions or settings; authors are left out.
#
# The dump holds password hashes and settings (SMTP password included): keep it
# private, and copy it to another machine. Restore (stop the web app and the
# worker first):
#   docker compose exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --single-transaction' < FILE
# The problem bank holds the reference answers and the hidden test cases: private too.
# It goes into a database without problems, from scripts/install.sh (「全新安裝，匯入題庫」)
# or by hand once the schema is there (scripts/deploy.sh):
#   docker compose exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < FILE
source "$(dirname "$0")/common.sh"

out=""
format="custom"
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="${2:?-o needs a file}"; shift 2 ;;
    --sql) format="sql"; shift ;;
    --problems-only) format="problems"; shift ;;
    -h | --help) sed -n '2,19p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
done

# The problem bank as SQL that psql loads in one transaction: a COPY per table, all read
# in one snapshot. Columns are listed from the database, so the file follows the schema
# it came from; loaded into a newer one, columns added since get their defaults.
PROBLEM_TABLES="problems problem_languages subtasks testcases" # parents first
export_problems() {
  local t script
  script='\set ON_ERROR_STOP 1
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT $sql$-- CAAT OJ 題庫匯出（scripts/export.sh --problems-only）
-- 題目、各語言的程式碼（含參考解答）與測資，包括隱藏測資：不要給學生。
-- 不含帳號、課程、作業、提交與系統設定；題目的作者留空，驗證狀態要重新「儲存並驗證」。
-- 只能匯入還沒有題目的資料庫，題號照舊：scripts/install.sh 選「全新安裝，匯入題庫」。$sql$;
SELECT $sql$-- 內容：$sql$ || (SELECT count(*) FROM public.problems) || $sql$ 題，$sql$
  || (SELECT count(*) FROM public.testcases) || $sql$ 筆測資；資料庫 $sql$
  || (SELECT count(*) FROM drizzle.__drizzle_migrations) || $sql$ 個 migration$sql$;
SELECT $sql$\set ON_ERROR_STOP 1
BEGIN;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.problems) THEN
    RAISE EXCEPTION $msg$這個資料庫已經有題目了：題庫匯出檔只能匯入還沒有題目的資料庫$msg$;
  END IF;
END $$;$sql$;'
  for t in $PROBLEM_TABLES; do
    # Authors are accounts, which aren't exported: none.
    script+="
SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS cols,
  string_agg(CASE WHEN table_name = 'problems' AND column_name = 'created_by' THEN 'NULL' ELSE quote_ident(column_name) END,
    ', ' ORDER BY ordinal_position) AS sel
  FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t' \gset
SELECT 'COPY public.$t (' || :'cols' || ') FROM stdin;';
COPY (SELECT :sel FROM public.$t ORDER BY 1, 2) TO STDOUT;
SELECT '\.';"
  done
  script+='
SELECT $sql$-- 新的題目、測資從匯入的編號之後接著編
DO $$ BEGIN
  PERFORM setval(pg_get_serial_sequence($q$public.problems$q$, $q$id$q$), max(id)) FROM public.problems HAVING max(id) IS NOT NULL;
  PERFORM setval(pg_get_serial_sequence($q$public.testcases$q$, $q$id$q$), max(id)) FROM public.testcases HAVING max(id) IS NOT NULL;
END $$;
COMMIT;$sql$;
COMMIT;'
  printf '%s\n' "$script" | compose exec -T db sh -c 'psql -X -q -At -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
}

db_running || die "資料庫容器沒有在跑（docker compose up -d --wait db）"

if [ -z "$out" ]; then
  dir="${BACKUP_DIR:-$HOME/caat-oj-backups}"
  (umask 077 && mkdir -p "$dir")
  case "$format" in
    custom) out="$dir/oj-$(date +%Y%m%d-%H%M%S).dump" ;;
    sql) out="$dir/oj-$(date +%Y%m%d-%H%M%S).sql" ;;
    problems) out="$dir/oj-problems-$(date +%Y%m%d-%H%M%S).sql" ;;
  esac
fi
case "$(cd "$(dirname "$out")" && pwd)/" in
  "$ROOT"/*) warn "備份檔在 repo 裡（${out}），小心不要 commit" ;;
esac

info "匯出$([ "$format" = problems ] && echo 題庫 || echo 資料庫)到 $out"
umask 077
tmp="$out.partial"
trap 'rm -f "$tmp"' EXIT
if [ "$format" = problems ]; then
  export_problems >"$tmp"
  [ "$(tail -n 1 "$tmp")" = "COMMIT;" ] || die "匯出不完整"
elif [ "$format" = sql ]; then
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
[ "$format" != problems ] || echo "    $(sed -n '5{s/^-- 內容：//p;q;}' "$out")"
