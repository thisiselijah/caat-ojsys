# Shared by scripts/*.sh: run from anywhere, they work on the repo they live in.
# Not meant to be run on its own.
#
# Environment:
#   DOCKER   how to call docker, e.g. "sudo docker" (default: docker)
#   SUDO     how to call systemctl (default: sudo; empty when already root)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DOCKER="${DOCKER:-docker}"
SUDO="${SUDO-sudo}"

info() { printf '\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() {
  printf '\033[31merror:\033[0m %s\n' "$*" >&2
  exit 1
}

# docker compose, with the project's .env (COMPOSE_FILE, POSTGRES_PASSWORD …).
compose() { $DOCKER compose "$@"; }

# Runs inside the db container, where POSTGRES_USER / POSTGRES_DB are set.
# stdin is /dev/null: `exec -T` would otherwise eat what the user types next.
db_sh() { compose exec -T db sh -c "$1" </dev/null; }
# SQL from stdin, all or nothing on the first error.
psql_db() { compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -X -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'; }

db_running() { [ -n "$(compose ps -q --status running db 2>/dev/null)" ]; }
db_name() { db_sh 'printf %s "$POSTGRES_DB"'; }

# The app's schema exists (migrations have been applied at least once).
db_has_schema() {
  [ "$(db_sh 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select to_regclass(\$\$drizzle.__drizzle_migrations\$\$) is not null"')" = "t" ]
}

need() { command -v "$1" >/dev/null 2>&1 || die "需要 $1，但找不到這個指令"; }
