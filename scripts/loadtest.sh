#!/usr/bin/env bash
# Load test: can this server, as it is set up, take a class sitting an exam, with some of
# them up to no good? Run it once after deploying (and after changing the hardware or
# .env), before students use it, never during an exam (it refuses then).
#
# Usage: scripts/loadtest.sh [-n N] [--troublemakers P] [--minutes M] [--problems ID,…]
#                            [--pace A-B] [--max-wait S] [--yes]
#   -n, --students N    people in all, troublemakers included (default: the largest course's, else 100)
#   --troublemakers P   how many percent of them are troublemakers (default 10; 0 = none)
#   --minutes M         how long (default 5)
#   --problems …        problems from the bank, sent their reference solutions (default: makes
#                       four of medium difficulty)
#   --pace A-B          seconds between a student's presses of 提交 (default 20-60)
#   --max-wait S        95% of submissions judged within S seconds (default 120)
#   --yes               don't ask before starting
#
# It makes a course with an exam and N student accounts (loadtest-0001 …, loadtest-bad-0001 …),
# has them sign in, press 測試 and 提交 and watch their results through Nginx from this
# machine (one IP, like a classroom behind NAT), while the troublemakers send programs that
# wait instead of computing, reload pages and guess passwords. It samples the server and each
# service, reports how long students waited and what was used, and removes all of it
# afterwards, on Ctrl+C or an error too (a run cut short is cleaned up by the next).
# The site is slower meanwhile. web/scripts/loadtest.ts does the work, as the app
# user; e2e/load/rush.mjs plays the students. See docs/deploy/operations.md.
#
# Exit status: 0 it copes, 1 it doesn't (the report says what to change), 2 the test failed.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

WEB_SERVICE="${WEB_SERVICE:-caat-oj}"
for arg in "$@"; do
  case "$arg" in
    -h | --help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
  esac
done

info "檢查網站、資料庫、評測是否在運作"
$SUDO systemctl is-active --quiet "$WEB_SERVICE" || die "網站（systemd 的 ${WEB_SERVICE}）沒有在運作：先 scripts/deploy.sh"
for service in db go-judge worker; do
  [ -n "$(compose ps -q --status running "$service" 2>/dev/null)" ] || die "${service} 沒有在運作：先 scripts/deploy.sh"
done
[ -f web/.next/server/server-reference-manifest.json ] || die "網站還沒建置（web/.next）：先 scripts/deploy.sh"

# Where the kernel counts what each service uses (cgroup v2; without it that part of the
# report is left out). Found here: asking Docker takes rights the app user doesn't have.
usage=()
add_usage() { # add_usage NAME DIRECTORY
  if [ -n "$2" ] && [ -r "$2/cpu.stat" ] && [ -r "$2/memory.current" ]; then usage+=(--cgroup "$1=$2"); fi
}
unit_cgroup() { echo "/sys/fs/cgroup$(systemctl show -p ControlGroup --value "$1" 2>/dev/null)"; }
container_cgroup() {
  local id
  id="$(compose ps -q "$1" 2>/dev/null)"
  [ -z "$id" ] || find /sys/fs/cgroup -maxdepth 4 -type d \( -name "docker-$id.scope" -o -name "$id" \) -print -quit 2>/dev/null
}
add_usage "評測沙箱（go-judge）" "$(container_cgroup go-judge)"
add_usage "評測 worker" "$(container_cgroup worker)"
add_usage "網站（Next.js）" "$(unit_cgroup "$WEB_SERVICE")"
add_usage "資料庫" "$(container_cgroup db)"
add_usage "Nginx" "$(unit_cgroup nginx)"

# As the app user, who can read web/.env.local; the terminal stays, for the question.
set +e
as_app sh -c 'cd web && exec node --env-file=.env.local --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/loadtest.ts "$@"' sh "$@" ${usage[@]+"${usage[@]}"}
status=$?
set -e
exit "$status"
