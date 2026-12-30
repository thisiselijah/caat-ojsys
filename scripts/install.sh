#!/usr/bin/env bash
# First install of CAAT OJ on this host, as a simple TUI (whiptail, which Ubuntu
# ships; plain prompts without it). Asks everything first, shows a summary, then
# does what docs/deploy/install.md describes:
#   app user and checkout → compose.prod.yaml, .env, web/.env.local → systemd
#   unit → (restore an export) → scripts/deploy.sh → first teacher (and a problem
#   bank from export.sh --problems-only) → TLS certificate and Nginx → a final check.
# Steps already done are skipped (existing settings are kept), so it can be run
# again after fixing whatever stopped it.
#
# Two kinds of install: a server with a domain (Let's Encrypt or certificate files;
# Nginx answers that domain only), or a one-off install in a computer lab reached by
# its LAN IP (a self-signed certificate for that IP; Nginx answers any address; no mail).
#
# Usage: scripts/install.sh [--dry-run] [--plain]
#   --dry-run  ask everything and print the steps, change nothing
#   --plain    plain prompts instead of whiptail
#
# Run it from a clone of the repo (any directory), on the branch to deploy, as an
# administrator who can sudo, not as root. The checkout in INSTALL_DIR is cloned
# from this one (its HEAD), so the server needs no access to the repo.
#   INSTALL_DIR  where to install (default: /opt/caat-oj)
#   OJ_USER      the account that runs the web app (default: oj)
START_DIR="$PWD" # common.sh changes to the repo; paths typed here are relative to this
source "$(dirname "$0")/common.sh"

dry=0
plain=0
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry=1 ;;
    --plain) plain=1 ;;
    -h | --help) sed -n '2,19p' "$0"; exit 0 ;;
    *) die "不認得的參數：$1（見 --help）" ;;
  esac
  shift
done
SRC="$ROOT"
TARGET="${INSTALL_DIR:-/opt/caat-oj}"
OJ="${OJ_USER:-oj}"
TEMPLATES="$SRC/scripts/templates"

# ── UI: whiptail, or plain prompts ────────────────────────────────────────────
UI=plain
if [ "$plain" -eq 0 ] && [ -t 0 ] && [ -t 1 ] && command -v whiptail >/dev/null 2>&1; then UI=whiptail; fi
TITLE="CAAT OJ 安裝"
W=76

# ── Failures ──────────────────────────────────────────────────────────────────
# Two kinds. Expected ones end in die, which says the one reason that was found (each
# check has its own message; when a tool fails, its output is shown and matched).
# Anything else is a bug here: set -e would end the script without a word, so the
# command is named instead (as written in this file: no values, so no passwords).
died=0
failed=""
stage=""      # the step running now; empty while asking and once done
work_dir=""   # temporary files, removed on exit
acme_site=""  # Nginx site that only exists while certbot validates
keepalive=""
db_made_here=0
die() {
  died=1
  # In a pipe or $( ) this is a subshell: the file tells the script itself.
  [ -z "$work_dir" ] || : >"$work_dir/died"
  printf '\033[31merror:\033[0m %s\n' "$*" >&2
  exit 1
}
set -E
trap 'failed="第 ${LINENO} 行：${BASH_COMMAND}"' ERR
on_exit() {
  local code=$?
  trap - ERR
  set +e
  [ -z "$keepalive" ] || kill "$keepalive" 2>/dev/null
  [ ! -e "${work_dir:-/nonexistent}/died" ] || died=1
  [ -z "$work_dir" ] || $SUDO rm -rf "$work_dir"
  if [ -n "$acme_site" ]; then $SUDO rm -f "$acme_site"; $SUDO systemctl reload nginx 2>/dev/null; fi
  [ "$code" -ne 0 ] || return 0
  if [ "$code" -eq 130 ] || [ "$code" -eq 143 ]; then
    printf '\n' >&2
    warn "安裝被中斷"
  elif [ "$died" -eq 0 ]; then
    printf '\033[31merror:\033[0m %s\n' "install.sh 沒有預期到的錯誤（結束碼 ${code}），${failed:-位置不明}" >&2
  fi
  [ -n "$stage" ] || return 0
  printf '\n%s\n' "安裝沒有完成，停在「${stage}」。" >&2
  if [ "$db_made_here" -eq 1 ]; then
    # Left in place, a second run would find data in it: a restore refuses that. Nobody
    # has used it yet: the install didn't finish.
    $SUDO systemctl stop caat-oj >/dev/null 2>&1
    if compose_at down --volumes --remove-orphans >/dev/null 2>&1; then
      echo "  資料庫：這次建立的已經刪掉，下次從空的開始。" >&2
      [ "$data" != restore ] || echo "  匯出檔：${dump} 沒有動。" >&2
    else
      echo "  資料庫：這次建立的沒刪掉。再執行一次前先執行 cd $TARGET && $DOCKER compose down --volumes" >&2
    fi
  elif [ "${stage%%/*}" -ge 4 ]; then
    echo "  資料庫：保留，沒有動。" >&2
  fi
  echo "  設定檔與密碼：已經產生的都保留。" >&2
  echo "  排除上面的原因後，再執行一次 scripts/install.sh，會從沒完成的地方接著做。" >&2
}
trap on_exit EXIT

asking=1         # until the summary is confirmed: Esc cancels
software_added=0 # set once apt installed what was missing: then not quite nothing changed
cancelled() {
  clear 2>/dev/null || true
  if [ "$software_added" -eq 1 ]; then die "已取消：只裝了缺少的軟體，其他什麼都沒改"; else die "已取消，什麼都沒改"; fi
}

# Sets box_h (and scroll, when the terminal is too low) for TEXT in a box W wide, plus
# EXTRA rows. Lines wrap, and Chinese characters are two columns: 3 bytes in UTF-8.
box_h=0
scroll=""
fit() { # fit TEXT EXTRA
  local line chars bytes max
  box_h="$2"
  scroll=""
  while IFS= read -r line; do
    chars=${#line}
    bytes="$(LC_ALL=C; printf %s "${#line}")"
    box_h=$((box_h + 1 + (chars + (bytes - chars) / 2) / (W - 5)))
  done <<<"$1"
  max="$(tput lines 2>/dev/null || echo 24)"
  if [ "$box_h" -gt "$max" ]; then box_h="$max"; scroll=--scrolltext; fi
}

ui_msg() { # ui_msg TEXT
  if [ "$UI" = whiptail ]; then
    fit "$1" 7
    # Esc: not a reason to stop once nothing is asked any more.
    whiptail --title "$TITLE" ${scroll:+"$scroll"} --msgbox "$1" "$box_h" $W || [ "$asking" -eq 0 ] || cancelled
  else
    printf '\n%s\n' "$1"
    read -r -p "（按 Enter 繼續）" _ || echo # end of input: a message needs no answer
  fi
}

ui_yesno() { # ui_yesno TEXT → 0 yes, 1 no
  if [ "$UI" = whiptail ]; then
    local rc=0
    fit "$1" 7
    whiptail --title "$TITLE" ${scroll:+"$scroll"} --yes-button "是" --no-button "否" --yesno "$1" "$box_h" $W || rc=$?
    [ "$rc" -le 1 ] || cancelled # Esc is 255: not a "no"
    return "$rc"
  else
    local a
    printf '\n%s\n' "$1"
    read -r -p "[y/N] " a || cancelled
    [ "$a" = y ] || [ "$a" = Y ]
  fi
}

ui_input() { # ui_input VAR TEXT [DEFAULT]
  local __r
  if [ "$UI" = whiptail ]; then
    fit "$2" 8
    __r="$(whiptail --title "$TITLE" --inputbox "$2" "$box_h" $W -- "${3:-}" 3>&1 1>&2 2>&3)" || cancelled
  else
    printf '\n%s\n' "$2"
    read -r -p "${3:+[$3] }> " __r || cancelled
    __r="${__r:-${3:-}}"
  fi
  printf -v "$1" '%s' "$__r"
}

ui_password() { # ui_password VAR TEXT
  local __r
  if [ "$UI" = whiptail ]; then
    fit "$2" 8
    __r="$(whiptail --title "$TITLE" --passwordbox "$2" "$box_h" $W 3>&1 1>&2 2>&3)" || cancelled
  else
    printf '\n%s\n' "$2"
    IFS= read -r -s -p "> " __r || cancelled # IFS: spaces around a password are part of it
    echo
  fi
  printf -v "$1" '%s' "$__r"
}

ui_menu() { # ui_menu VAR TEXT TAG ITEM [TAG ITEM …]
  local var="$1" text="$2" __r
  shift 2
  if [ "$UI" = whiptail ]; then
    fit "$text" $(($# / 2 + 8))
    __r="$(whiptail --title "$TITLE" --notags --menu "$text" "$box_h" $W $(($# / 2)) "$@" 3>&1 1>&2 2>&3)" ||
      cancelled
  else
    local tags=() i=1
    printf '\n%s\n' "$text"
    while [ $# -gt 0 ]; do
      printf '  %d) %s\n' "$i" "$2"
      tags+=("$1")
      shift 2
      i=$((i + 1))
    done
    while :; do
      read -r -p "選擇 [1] > " __r || cancelled
      __r="${__r:-1}"
      if [[ "$__r" =~ ^[0-9]+$ ]] && [ "$__r" -ge 1 ] && [ "$__r" -le ${#tags[@]} ]; then
        __r="${tags[$((__r - 1))]}"
        break
      fi
    done
  fi
  printf -v "$var" '%s' "$__r"
}

# A path as a shell would read it: spaces around it trimmed, then quotes around it
# ('…' or "…") or a terminal's drag-and-drop escapes (My\ Drive) undone, and a leading
# ~ made the home directory. The answer is never run through a shell, so these would
# otherwise stay in the name.
clean_path() {
  local p="$1"
  p="${p#"${p%%[![:space:]]*}"}"
  p="${p%"${p##*[![:space:]]}"}"
  if [[ "$p" =~ ^\"(.*)\"$ || "$p" =~ ^\'(.*)\'$ ]]; then
    p="${BASH_REMATCH[1]}"
  else
    p="$(printf '%s' "$p" | sed 's/\\\(.\)/\1/g')"
  fi
  # shellcheck disable=SC2088 # the ~ that was typed, not one to expand
  case "$p" in
    "~") p="$HOME" ;;
    "~/"*) p="$HOME/${p#"~/"}" ;;
    "" | /*) ;;
    *) p="$START_DIR/$p" ;; # Nginx would look for it in /etc/nginx
  esac
  printf '%s' "$p"
}

# Asks until CHECK (a function: value → error message, or nothing) passes.
ask() { # ask VAR CHECK TEXT [DEFAULT]
  local var="$1" check="$2" text="$3" default="${4:-}" __a err
  while :; do
    ui_input __a "$text" "$default"
    case "$check" in check_dump | check_problems | check_cert | check_key) __a="$(clean_path "$__a")" ;; esac
    err="$($check "$__a" || true)"
    [ -z "$err" ] && break
    ui_msg "$err"
    default="$__a"
  done
  printf -v "$var" '%s' "$__a"
}

# ── Steps: printed, and only printed with --dry-run ───────────────────────────
run() {
  if [ "$dry" -eq 1 ]; then printf '    (dry-run) %s\n' "$*"; else "$@"; fi
}
# Writes stdin to FILE as OWNER with MODE (secrets: their content is never printed).
# Whole or not at all: a second run keeps a settings file it finds.
put() { # put OWNER MODE FILE
  if [ "$dry" -eq 1 ]; then
    printf '    (dry-run) 寫入 %s（%s，%s）\n' "$3" "$1" "$2"
    cat >/dev/null
  elif [ "$1" = root ]; then
    $SUDO sh -c 'umask 077; cat > "$1.new" && chmod "$2" "$1.new" && mv -f "$1.new" "$1"' sh "$3" "$2" ||
      die "寫不進 $3"
  else
    $SUDO -u "$1" sh -c 'umask 077; cat > "$1.new" && chmod "$2" "$1.new" && mv -f "$1.new" "$1"' sh "$3" "$2" ||
      die "帳號 $1 寫不進 $3"
  fi
}
as_oj() { $SUDO -H -u "$OJ" "$@"; }

# ── Checks of what is typed ───────────────────────────────────────────────────
is_ipv4() {
  [[ "$1" =~ ^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$ ]] || return 1
  local n
  for n in "${BASH_REMATCH[@]:1}"; do [ "$((10#$n))" -le 255 ] || return 1; done
}
check_domain() {
  if is_ipv4 "$1"; then
    echo "「$1」是 IP：只用 IP 連線的話，重新執行並選「電腦教室，一次性」"
  elif ! [[ "$1" =~ ^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$ ]]; then
    echo "「$1」不是網域名稱（例如 oj.example.edu.tw，不含 https:// 與斜線）"
  fi
}
check_ipv4() { is_ipv4 "$1" || echo "「$1」不是 IPv4 位址（例如 192.168.1.10）"; }
check_host() { [[ "$1" =~ ^[A-Za-z0-9.:-]+$ ]] || echo "「$1」不是主機名稱或 IP"; }
check_mail_domain() { [ -z "$1" ] || check_domain "$1"; }
check_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ] || echo "「$1」不是連接埠號碼"; }
check_count() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 64 ] || echo "請輸入 1 到 64"; }
check_account() { [[ "$1" =~ ^[A-Za-z0-9_.-]{2,64}$ ]] || echo "帳號用 2–64 個英數字、底線、點或減號"; }
# The rules of web/src/lib/new-password.ts, which user:create applies in step 6: asked
# again here rather than failing there.
check_teacher_password() { # check_teacher_password ACCOUNT PASSWORD
  local account pass
  account="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  pass="$(printf '%s' "$2" | tr '[:upper:]' '[:lower:]')"
  if [ "${#2}" -lt 12 ] || [ "${#2}" -gt 256 ]; then
    echo "教師的密碼長度需為 12–256 字元"
  elif grep -qxF -e "$pass" "$SRC/web/src/lib/weak-passwords.ts"; then
    echo "這個密碼太常見，很容易被猜到，請換一個"
  elif [[ "$account" == *"$pass"* ]] || { [ "${#account}" -ge 4 ] && [[ "$pass" == *"$account"* ]]; }; then
    echo "密碼不能包含帳號，也不能是帳號的一部分"
  fi
}
check_email() {
  [ -z "$1" ] || [[ "$1" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+$ ]] || echo "「$1」不是 email"
}
check_mail_from() { # goes in double quotes in .env.local, where Next.js expands $
  if [[ "$1" == *[\"\$\\\`]* ]]; then
    echo "寄件者不能有 \" \$ \\ \`"
  elif ! [[ "$1" =~ ^([^\<\>]*\<)?[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\>?$ ]]; then
    echo "「$1」裡沒有 email（例如 CAAT OJ <no-reply@example.edu.tw>）"
  fi
}
check_file() { # one message, or nothing when FILE can be read
  if [ -z "$1" ]; then echo "沒有輸入路徑"
  elif ! $SUDO test -e "$1"; then echo "沒有「$1」這個檔案"
  elif ! $SUDO test -f "$1"; then echo "「$1」不是檔案"
  elif ! $SUDO test -s "$1"; then echo "「$1」是空的"
  fi
}
check_dump() { # pg_dump -Fc files start with PGDMP
  local err
  err="$(check_file "$1")"
  if [ -n "$err" ]; then echo "$err"
  elif [ "$($SUDO head -c 5 "$1" | tr -d '\0')" != PGDMP ]; then
    echo "「$1」不是 pg_dump -Fc 的匯出檔（scripts/export.sh、destroy.sh 產生的 .dump）"
  fi
}
check_problems() { # export.sh --problems-only files start with this line
  local err
  err="$(check_file "$1")"
  if [ -n "$err" ]; then echo "$err"
  elif [ "$($SUDO head -n 1 "$1" | tr -d '\0')" != "-- CAAT OJ 題庫匯出（scripts/export.sh --problems-only）" ]; then
    echo "「$1」不是題庫匯出檔（scripts/export.sh --problems-only 產生的 .sql）"
  fi
}
# What Nginx would refuse in step 7, or browsers after it: said now, one by one.
check_cert() {
  local err
  err="$(check_file "$1")"
  if [ -n "$err" ]; then echo "$err"
  elif [[ "$1" =~ [^A-Za-z0-9._/@+-] ]]; then
    echo "路徑「$1」有空白或特殊字元，不能寫進 Nginx 設定：先把檔案放到別的路徑"
  elif ! $SUDO openssl x509 -in "$1" -noout 2>/dev/null; then
    echo "「$1」不是 PEM 格式的憑證（開頭要是 -----BEGIN CERTIFICATE-----）"
  elif ! $SUDO openssl x509 -in "$1" -noout -checkend 0 >/dev/null 2>&1; then
    echo "憑證已經過期：$($SUDO openssl x509 -in "$1" -noout -enddate | cut -d= -f2)"
  elif [[ "$($SUDO openssl x509 -in "$1" -noout -checkhost "$domain" 2>&1)" == *"does NOT match"* ]]; then
    echo "這張憑證不是給 ${domain} 的，它的名稱是：$($SUDO openssl x509 -in "$1" -noout -ext subjectAltName 2>/dev/null | sed -n '2s/^ *//p')"
  fi
}
check_key() {
  local err
  err="$(check_file "$1")"
  if [ -n "$err" ]; then echo "$err"
  elif [[ "$1" =~ [^A-Za-z0-9._/@+-] ]]; then
    echo "路徑「$1」有空白或特殊字元，不能寫進 Nginx 設定：先把檔案放到別的路徑"
  elif $SUDO grep ENCRYPTED "$1" >/dev/null 2>&1; then
    echo "「$1」有密碼保護，Nginx 開機時讀不到：先用 openssl pkey -in 原檔 -out 新檔 去掉密碼"
  elif ! $SUDO openssl pkey -in "$1" -noout 2>/dev/null; then
    echo "「$1」不是 PEM 格式的私鑰（開頭要是 -----BEGIN … PRIVATE KEY-----）"
  elif ! is_pair "$cert" "$1"; then
    echo "這把私鑰和憑證 ${cert} 不是一對"
  fi
}
is_pair() { # is_pair CERT KEY
  local public
  public="$($SUDO openssl pkey -in "$2" -pubout 2>/dev/null)" && [ -n "$public" ] &&
    [ "$public" = "$($SUDO openssl x509 -in "$1" -noout -pubkey 2>/dev/null)" ]
}

# What certbot has for $domain from an earlier install (destroy.sh leaves it). Sets le_state:
#   none     nothing
#   ok       good for another day at least, for this domain, with its key: used as it is
#   expired  certbot renews it
#   broken   no use to anyone (no key, or another one's): put aside for a new one
#   other    good, but for other names: maybe another site's, so not touched
# and le_until (its last day), le_why (what is wrong with it).
le_state=none le_until="" le_why=""
look_for_letsencrypt() {
  local live="/etc/letsencrypt/live/$domain" conf="/etc/letsencrypt/renewal/$domain.conf" end
  le_state=none le_until="" le_why=""
  # -L: a link to a file that is gone.
  if ! $SUDO test -d "$live" && ! $SUDO test -L "$live" && ! $SUDO test -e "$conf"; then return; fi
  if ! $SUDO openssl x509 -in "$live/fullchain.pem" -noout 2>/dev/null; then
    le_state=broken le_why="憑證檔不見了或壞了"
  elif ! is_pair "$live/fullchain.pem" "$live/privkey.pem"; then
    le_state=broken le_why="私鑰不見了，或和憑證不是一對"
  elif [[ "$($SUDO openssl x509 -in "$live/fullchain.pem" -noout -checkhost "$domain" 2>&1)" == *"does NOT match"* ]]; then
    le_state=other
    le_why="它的名稱是 $($SUDO openssl x509 -in "$live/fullchain.pem" -noout -ext subjectAltName 2>/dev/null | sed -n '2s/^ *//p')"
  else
    end="$($SUDO openssl x509 -in "$live/fullchain.pem" -noout -enddate | cut -d= -f2)"
    le_until="$(date -d "$end" +%Y/%m/%d 2>/dev/null || echo "$end")"
    if $SUDO openssl x509 -in "$live/fullchain.pem" -noout -checkend 86400 >/dev/null 2>&1; then le_state=ok
    elif $SUDO test -e "$conf"; then le_state=expired le_why="${le_until} 到期"
    else le_state=broken le_why="${le_until} 到期，也沒有 certbot 的續期設定"; fi
  fi
}
check_any() { :; }

# ── This host ─────────────────────────────────────────────────────────────────
compose_at() { (cd "$TARGET" && $DOCKER compose "$@"); }
db_query() { # db_query SQL → the bare result
  compose_at exec -T db sh -c 'psql -X -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1" </dev/null
}
# The database volume's name, or nothing. Fails when docker does: "couldn't ask" must
# never be read as "there is none", since on_exit removes a database this run made.
db_volume() {
  local project
  project="$($SUDO sed -n 's/^name: *//p' "$TARGET/compose.yaml")" && [ -n "$project" ] || return 1
  $DOCKER volume ls -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.volume=pgdata"
}
# IPv4 addresses (ips) and the one with the default route (route_ip). On a VM with a
# bridged network, the LAN address isn't necessarily the one with the default route:
# all of them are listed. Docker's own bridges are left out: students can't reach those.
host_ips() {
  ips="$(ip -4 -o addr show scope global 2>/dev/null |
    awk '$2 !~ /^(docker|br-|veth)/ { sub(/\/.*/, "", $4); printf "%s ", $4 }' || true)"
  route_ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
}
# Addresses NAME resolves to. Not loopback: cloud images put their own name in
# /etc/hosts as 127.0.1.1, which says nothing about DNS.
resolve() {
  { getent ahosts "$1" 2>/dev/null || true; } | awk '$1 !~ /^(127\.|::1$)/ && !seen[$1]++ { printf "%s ", $1 }'
}
port_owner() { # the program other than Nginx that listens on PORT, if any
  { $SUDO ss -Hltnp "sport = :$1" 2>/dev/null || true; } | sed -n '/"nginx"/!s/.*users:(("\([^"]*\)".*/\1/p' | head -n 1
}
ufw_blocks() { # ufw is on, and no rule lets PORT in
  local rules
  command -v ufw >/dev/null 2>&1 || return 1
  rules="$($SUDO ufw status 2>/dev/null || true)"
  [[ "$rules" == "Status: active"* ]] || return 1
  rules="$(grep -E 'ALLOW|LIMIT' <<<"$rules" || true)"
  case "$1" in
    80) ! grep -E '(^|[ ,])80(,|/tcp| )|Nginx (Full|HTTP )|WWW( Full)? ' <<<"$rules" >/dev/null ;;
    443) ! grep -E '(^|[ ,])443(,|/tcp| )|Nginx (Full|HTTPS)|WWW (Full|Secure)' <<<"$rules" >/dev/null ;;
  esac
}

# ── Before asking: what this host has ─────────────────────────────────────────
[ "$(id -u)" -ne 0 ] || die "請用可以 sudo 的管理員帳號執行，不要用 root"
[ "$(uname -s)" = Linux ] || [ "$dry" -eq 1 ] || die "只能裝在 Linux 主機上（要預覽步驟用 --dry-run）"
repo_git rev-parse HEAD >/dev/null 2>&1 || die "${SRC} 不是 git clone：要從 clone 執行（docs/deploy/install.md）"
branch="$(repo_git rev-parse --abbrev-ref HEAD)"
[ "$branch" != HEAD ] || die "這個 clone 不在任何分支上：先 git checkout 要部署的分支"
head="$(repo_git rev-parse HEAD)"
commit="${head:0:7}"
origin="$(repo_git remote get-url origin 2>/dev/null || true)"
if [ -n "$SUDO" ]; then
  command -v "$SUDO" >/dev/null 2>&1 || die "這台主機沒有 ${SUDO}"
  info "安裝需要 sudo 權限"
  # Not sudo -v: it asks for a password even with NOPASSWD (cloud images' default
  # admin has no password at all). Running a command caches the credentials the same.
  $SUDO true || die "sudo 沒有成功，原因是上面 sudo 的訊息"
fi
installed=0
if $SUDO test -d "$TARGET/.git"; then
  installed=1
elif [ -n "$($SUDO ls -A "$TARGET" 2>/dev/null)" ]; then
  die "${TARGET} 裡已經有東西，但不是 CAAT OJ 的程式目錄：移走它，或用 INSTALL_DIR 指定別的目錄"
fi

ui_msg "這個工具會在這台主機安裝 CAAT OJ（分支 ${branch}，版本 ${commit}）：

  1. 建立跑網站的帳號 ${OJ}，把程式放到 ${TARGET}
  2. 產生設定檔與密碼
  3. 建立 systemd 服務，建置並啟動網站、資料庫、worker
  4. 建立第一個教師帳號（或還原之前匯出的資料、匯入題庫）
  5. 申請 HTTPS 憑證，設定 Nginx

先問完所有問題、確認後才開始，中途可以按 Esc 取消。$([ "$dry" -eq 1 ] && printf '\n\n（--dry-run：只列出步驟，不會改任何東西）')"


# What this host lacks. apt can add most of it, from the same places the manual install
# (docs/deploy/install.md) uses: Ubuntu's own packages, then Docker's and NodeSource's
# repositories. What it can't is only listed.
node_want="$(sed -n 's/.*"node": *">=\([0-9.]*\)".*/\1/p' "$SRC/web/package.json")"
apt_updated=0
apt_install() { # apt_install PACKAGE… — the package lists fetched once (a fresh cloud image has none)
  # Waits for the lock: a fresh cloud image is often still running unattended-upgrades.
  if [ "$apt_updated" -eq 0 ]; then
    run $SUDO apt-get -o DPkg::Lock::Timeout=300 update -q || die "apt-get update 失敗，原因是上面 apt 的訊息"
    apt_updated=1
  fi
  run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y -q "$@" ||
    die "apt 裝不了 $*，原因是上面 apt 的訊息"
  [ "$dry" -eq 1 ] || software_added=1
}
add_apt_repo() { # add_apt_repo NAME KEY_URL SOURCE_LINE (signed by /etc/apt/keyrings/NAME.asc)
  run $SUDO install -m 0755 -d /etc/apt/keyrings
  run $SUDO curl -fsSL "$2" -o "/etc/apt/keyrings/$1.asc" ||
    die "下載不到 $1 套件庫的金鑰（$2），原因是上面 curl 的訊息"
  run $SUDO chmod a+r "/etc/apt/keyrings/$1.asc"
  run $SUDO sh -c 'printf "%s\n" "$1" > "$2"' sh "$3" "/etc/apt/sources.list.d/$1.list"
  apt_updated=0
}
check_software() {
  missing=()  # what to tell
  manual=()   # of those, what this script can't install
  apt_pkgs=()
  need_docker=0
  need_node=0
  for c in git curl openssl; do command -v "$c" >/dev/null 2>&1 || { missing+=("$c"); apt_pkgs+=("$c"); }; done
  command -v systemctl >/dev/null 2>&1 || [ "$dry" -eq 1 ] || { missing+=("systemd"); manual+=("systemd"); }
  if ! $DOCKER compose version >/dev/null 2>&1; then
    if command -v docker >/dev/null 2>&1; then
      # A Docker from elsewhere (Ubuntu's docker.io, a snap): left alone, Docker's own
      # packages would fight with it.
      missing+=("Docker Compose v2（這台已經有 Docker，但沒有 compose）")
      manual+=("Docker Compose v2：https://docs.docker.com/compose/install/linux/")
    else
      missing+=("Docker Engine 與 Compose v2")
      need_docker=1
    fi
  fi
  if ! command -v node >/dev/null 2>&1; then
    missing+=("Node.js ${node_want} 以上")
    need_node=1
  else
    local node_path node_min
    node_path="$(command -v node)"
    case "$node_path" in
      /home/* | /root/*)
        # nvm and the like: the oj account can't use it, and it comes first on this PATH.
        missing+=("裝在系統路徑的 Node.js（現在的 ${node_path} 在家目錄裡，${OJ} 用不到）")
        manual+=("系統的 Node.js：先移除家目錄裡的 Node.js（例如 nvm），或讓 /usr/bin 排在 PATH 前面，再執行一次")
        return ;;
    esac
    # Same check as deploy.sh: web/package.json "engines".
    node_min="$(node -e '
      const want = require(process.argv[1]).engines.node.replace(/^>=\s*/, "").split(".").map(Number);
      const have = process.versions.node.split(".").map(Number);
      for (let i = 0; i < want.length; i++) {
        if ((have[i] ?? 0) !== want[i]) {
          if ((have[i] ?? 0) < want[i]) { console.log(want.join(".")); process.exit(1); }
          break;
        }
      }' "$SRC/web/package.json")" || { missing+=("Node.js ${node_min} 以上（現在是 $(node -v)）"); need_node=1; }
    # NodeSource's package has npm in it; Ubuntu's own nodejs doesn't.
    if [ "$need_node" -eq 0 ] && ! command -v npm >/dev/null 2>&1; then
      missing+=("npm（這台有 Node.js，但沒有 npm）")
      apt_pkgs+=(npm)
    fi
  fi
}
check_software

# Docker's and NodeSource's repositories are for Debian and Ubuntu (and what is built on
# Ubuntu, such as Mint, by its Ubuntu release).
os_id=""
os_codename=""
if [ -r /etc/os-release ]; then
  # shellcheck disable=SC1091
  os_id="$(. /etc/os-release; [ -n "${UBUNTU_CODENAME:-}" ] && echo ubuntu || echo "${ID:-}")"
  # shellcheck disable=SC1091
  os_codename="$(. /etc/os-release; echo "${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}")"
fi
if [ ${#missing[@]} -gt 0 ] && [ ${#manual[@]} -eq 0 ] && command -v apt-get >/dev/null 2>&1 &&
  { [ "$need_docker" -eq 0 ] || { [[ "$os_id" =~ ^(ubuntu|debian)$ ]] && [ -n "$os_codename" ]; }; }; then
  ui_yesno "這台主機還缺：

$(printf '  - %s\n' "${missing[@]}")

現在用 apt 安裝嗎？$([ "$need_docker" -eq 1 ] && printf '\n  Docker：加入 Docker 官方的 apt 套件庫（download.docker.com）')$([ "$need_node" -eq 1 ] && printf '\n  Node.js：加入 NodeSource 的 apt 套件庫（deb.nodesource.com），裝 %s 版' "${node_want%%.*}")
選「否」就停在這裡，自己裝好後再執行一次。" || die "缺少必要的軟體：$(IFS=、; echo "${missing[*]}")"
  [ "$need_docker" -eq 0 ] && [ "$need_node" -eq 0 ] || apt_pkgs+=(ca-certificates curl)
  [ ${#apt_pkgs[@]} -eq 0 ] || apt_install "${apt_pkgs[@]}"
  if [ "$need_docker" -eq 1 ]; then
    add_apt_repo docker "https://download.docker.com/linux/${os_id}/gpg" \
      "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/${os_id} ${os_codename} stable"
  fi
  if [ "$need_node" -eq 1 ]; then
    add_apt_repo nodesource https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
      "deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_${node_want%%.*}.x nodistro main"
  fi
  pkgs=()
  [ "$need_docker" -eq 0 ] || pkgs+=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
  [ "$need_node" -eq 0 ] || pkgs+=(nodejs)
  [ ${#pkgs[@]} -eq 0 ] || apt_install "${pkgs[@]}"
  if [ "$dry" -eq 0 ]; then
    hash -r
    check_software # what apt couldn't fix is listed below
  else
    missing=()
  fi
fi
if [ ${#missing[@]} -gt 0 ]; then
  own=""
  [ ${#manual[@]} -eq 0 ] || own="$(printf '\n\n要自己處理的：\n'; printf '  - %s\n' "${manual[@]}")"
  ui_msg "這台主機還缺：

$(printf '  - %s\n' "${missing[@]}")${own}

裝好後再執行一次。需求見 docs/deploy/index.md「需要準備」。"
  die "缺少必要的軟體：$(IFS=、; echo "${missing[*]}")"
fi
if [ "$dry" -eq 0 ] && ! docker_error="$($DOCKER info 2>&1 >/dev/null)"; then
  die "Docker 有裝，但連不上它的服務（sudo systemctl start docker 可以啟動）：
${docker_error}"
fi

# ── Questions ─────────────────────────────────────────────────────────────────
# Set through printf -v (ui_input, ui_menu): named here for the reader and ShellCheck.
mode="" data="" tls="" domain="" dump="" problems_file="" teacher="" teacher_pass="" teacher_pass2=""
smtp_host="" smtp_port="" smtp_user="" concurrency="" cert="" key="" le_email="" old_url=""
update_target=0
target_head="$head"
teacher_kept=0
if [ "$installed" -eq 1 ]; then
  ui_yesno "${TARGET} 已經有程式了（安裝過，或上次裝到一半）。

接下來會沿用已經完成的部分：設定檔、密碼、資料庫都保留，只補做還沒做的步驟。繼續？" || cancelled
  # What gets built is what is there, which may not be the version of this clone.
  target_head="$($SUDO git -c safe.directory="$TARGET" -C "$TARGET" rev-parse HEAD)" ||
    die "讀不到 ${TARGET} 的版本，原因是上面 git 的訊息"
  if [ "$target_head" != "$head" ]; then
    if repo_git merge-base --is-ancestor "$target_head" "$head" 2>/dev/null &&
      ui_yesno "${TARGET} 是比較舊的版本 ${target_head:0:7}，這個 clone 是 ${commit}。

要更新到 ${commit} 嗎？選「否」就沿用 ${target_head:0:7}。"; then
      update_target=1
    else
      commit="${target_head:0:7}"
      ui_msg "沿用 ${TARGET} 裡的版本 ${commit}（不是這個 clone 的 ${head:0:7}）。"
    fi
  fi
fi

ui_menu mode "部署方式：

  正式主機：有網域，用 Let's Encrypt 或現有的憑證，只接受用網域連線。
  電腦教室：只在區網用 IP 連線，例如考試當天才開的伺服器。
            自動產生自簽憑證（學生的瀏覽器會警告，略過即可），不寄信。" \
  server "正式主機（有網域，長期使用）" \
  classroom "電腦教室，一次性（只用區網 IP）"

# A run that got past step 6 leaves its data done: kept, and neither asked nor done
# again, whether it stopped at 7 or finished (to change the certificate, or add Nginx).
# Only while its database is still there (destroy.sh removes it but keeps the checkout).
data_mark="$TARGET/.git/caat-install-data" # in .git: no clean-tree check sees it
data_done=0
if [ "$installed" -eq 1 ] && $SUDO test -f "$data_mark"; then
  volume="$(db_volume)" || die "問不到 Docker 有沒有 OJ 的資料庫，原因是上面 docker 的訊息"
  [ -z "$volume" ] || data_done=1
fi
if [ "$data_done" -eq 1 ]; then
  data="$($SUDO sed -n 's/^data=//p' "$data_mark")"
  teacher="$($SUDO sed -n 's/^teacher=//p' "$data_mark")"
  ui_msg "資料庫沿用現有的，不再問、也不再做。
要換成別的資料，先執行 ${TARGET}/scripts/destroy.sh 再安裝。"
else
ui_menu data "資料：重新安裝或搬家時，用 export.sh、destroy.sh 匯出的 .dump 檔；
只要題目（例如換學期、電腦教室考試）用 export.sh --problems-only 匯出的題庫 .sql 檔" \
  new "全新安裝，建立第一個教師帳號" \
  problems "全新安裝，匯入題庫（不含帳號、課程、提交）" \
  restore "使用之前匯出的資料"
fi
if [ "$data_done" -eq 1 ]; then
  :
elif [ "$data" = restore ]; then
  # shellcheck disable=SC2012 # our own file names, and find can't sort by time
  latest="$(ls -t "$HOME"/caat-oj-backups/*.dump 2>/dev/null | head -n 1 || true)"
  ask dump check_dump "匯出檔的路徑：" "$latest"
elif [ "$data" = problems ]; then
  # shellcheck disable=SC2012
  latest="$(ls -t "$HOME"/caat-oj-backups/oj-problems-*.sql 2>/dev/null | head -n 1 || true)"
  ask problems_file check_problems "題庫匯出檔的路徑：" "$latest"
fi

# Settings already written by an earlier run are kept: only the domain is asked (for Nginx).
settings_kept=0
if $SUDO test -f "$TARGET/.env" 2>/dev/null && $SUDO test -f "$TARGET/web/.env.local" 2>/dev/null; then
  settings_kept=1
  old_url="$($SUDO sed -n 's#^APP_URL=https\{0,1\}://##p' "$TARGET/web/.env.local" | tr -d '"/' | tail -n 1)"
fi
if [ "$mode" = classroom ]; then
  host_ips
  if is_ipv4 "${old_url:-}"; then default_ip="$old_url"; else default_ip="${route_ip:-${ips%% *}}"; fi
  ask domain check_ipv4 "學生連線用的 IP（這台主機在電腦教室網路上的 IPv4）。
這台主機的 IPv4：${ips:-（找不到）}
使用當天這個 IP 不能變：開始前確認一次，過程中不要重開機。" "$default_ip"
else
  if is_ipv4 "$old_url"; then default_domain=""; else default_domain="$old_url"; fi
  ask domain check_domain "網站的網域（學生連線用的網址）：" "${default_domain:-oj.example.edu.tw}"
fi
new_app_url=0
if [ "$settings_kept" -eq 1 ] && [ "$old_url" != "$domain" ]; then
  ui_yesno "設定檔裡的網址是 https://${old_url:-（沒有）}，和剛才填的 ${domain} 不同。信裡的連結用的是設定檔的網址。

要把設定檔改成 https://${domain} 嗎？" && new_app_url=1
fi
mail_domain=""
smtp_url=""
mail_from=""
if [ "$settings_kept" -eq 1 ]; then
  ui_msg "${TARGET} 已經有 .env 與 web/.env.local：沿用裡面的設定與密碼（學校信箱、SMTP、同時評測份數都不再問）。
要改的話，之後到網站的「系統設定」，或直接編輯那兩個檔案。"
else
if [ "$mode" = server ]; then
ask mail_domain check_mail_domain "學校信箱的網域：驗證信寄到 <學號>@<這個網域>（不知道可以留空，之後在「系統設定」填）：" "${domain#*.}"

if ui_yesno "現在設定寄信用的 SMTP 嗎？

邀請學生、忘記密碼都要寄信。選「否」的話，之後到網站的「系統設定」填。"; then
  ask smtp_host check_host "SMTP 主機：" "smtp.${mail_domain:-example.edu.tw}"
  ask smtp_port check_port "SMTP 連接埠（587 = STARTTLS，465 = TLS）：" "587"
  ask smtp_user check_any "SMTP 帳號（不用登入就留空）："
  smtp_pass=""
  [ -z "$smtp_user" ] || ui_password smtp_pass "SMTP 密碼："
  ask mail_from check_mail_from "寄件者：" "CAAT OJ <no-reply@${mail_domain:-$domain}>"
  smtp_url="$(node -e '
    const [host, port, user, pass] = process.argv.slice(1), e = encodeURIComponent;
    console.log(`${port === "465" ? "smtps" : "smtp"}://${user ? e(user) + (pass ? ":" + e(pass) : "") + "@" : ""}${host}:${port}`);' \
    "$smtp_host" "$smtp_port" "$smtp_user" "$smtp_pass")"
fi
fi

cpus="$(nproc 2>/dev/null || echo 4)"
mem_gb="$(awk '/^MemTotal:/ { print int($2 / 1048576) }' /proc/meminfo 2>/dev/null || echo 4)"
# The same as go-judge's own default (worker/go-judge.Dockerfile): CPUs − 1 (the site and the
# database need one), at most one per GB beyond the first, at least 1. Measured on 4 CPUs:
# 3 at once judged 1.9 times as many as 1 (docs/dev/testing.md#壓力測試).
suggested=$((cpus - 1)); [ "$suggested" -le $((mem_gb - 1)) ] || suggested=$((mem_gb - 1)); [ "$suggested" -ge 1 ] || suggested=1
ask concurrency check_count "同時評測幾份（WORKER_CONCURRENCY；每份最多用 1 GB 記憶體，這台有 ${cpus} 顆 CPU、${mem_gb} GB 記憶體）：" \
  "$suggested"
fi

if [ "$data" != restore ] && [ "$data_done" -eq 0 ]; then
  ask teacher check_account "第一個教師帳號：" "teacher"
  while :; do
    ui_password teacher_pass "教師「${teacher}」的密碼（至少 12 個字元，不能太常見或包含帳號）："
    ui_password teacher_pass2 "再輸入一次密碼："
    problem="$(check_teacher_password "$teacher" "$teacher_pass")"
    if [ -n "$problem" ]; then
      ui_msg "$problem"
    elif [ "$teacher_pass" != "$teacher_pass2" ]; then
      ui_msg "兩次輸入的密碼不一致"
    else
      break
    fi
  done
fi

if [ "$mode" = classroom ]; then
  # Made in step 7 for the IP asked above; no question: Let's Encrypt can't issue one
  # for a LAN address.
  tls=selfsigned
  cert=/etc/ssl/certs/caat-oj.crt
  key=/etc/ssl/private/caat-oj.key
else
look_for_letsencrypt
le_choice="用 Let's Encrypt 免費申請"
le_note="Let's Encrypt 需要 DNS 已經指到這台、80 port 連得進來；"
case "$le_state" in
  ok)
    le_choice="沿用現有的 Let's Encrypt 憑證（${le_until} 到期）"
    le_note="這台已經有 ${domain} 的 Let's Encrypt 憑證，可以直接沿用；" ;;
  expired | broken)
    le_choice="用 Let's Encrypt 重新申請"
    le_note="這台有 ${domain} 的 Let's Encrypt 憑證，但不能沿用：
${le_why}。重新申請需要 DNS 已經指到這台、80 port 連得進來；" ;;
esac
ui_menu tls "HTTPS 憑證：網站一定要走 HTTPS，否則登不進去。
${le_note}
跳過的話網站只在本機 127.0.0.1:3000，之後照 docs/deploy/install.md 設定。" \
  letsencrypt "$le_choice" \
  files "已經有憑證檔（例如學校提供的）" \
  interim "還沒有憑證：先用自簽的，只能用網域連線" \
  skip "先跳過 Nginx"
fi
certbot_reason="" # why there is no Let's Encrypt certificate, when it was refused
interim_ip="" # Let's Encrypt without DNS yet: the IP used until it works
case "$tls" in
  letsencrypt)
    [ "$le_state" != other ] ||
      die "/etc/letsencrypt/live/${domain} 是別的網站的憑證：${le_why}。
不去動它。用 sudo certbot certificates 確認，不需要的話 sudo certbot delete --cert-name ${domain}，再執行一次"
    # A new record can take minutes to hours, and Let's Encrypt validates through it.
    # Until then: a self-signed certificate for the domain and an IP, and Nginx answers
    # that IP as well. The next run, once DNS works, gets the real one.
    if [ "$le_state" = ok ]; then
      # Nothing to validate: neither DNS nor an account is needed.
      cert="/etc/letsencrypt/live/$domain/fullchain.pem"
      key="/etc/letsencrypt/live/$domain/privkey.pem"
    elif [ -z "$(resolve "$domain")" ]; then
      host_ips
      ui_msg "還查不到 ${domain} 的 DNS 紀錄，現在申請不到 Let's Encrypt 憑證。

先用自簽憑證裝好，網站暫時用 https://<IP> 連線：
  - 瀏覽器會警告憑證不受信任，略過即可
  - 信裡的連結用網域，DNS 生效前打不開
DNS 生效後再執行一次 scripts/install.sh，換成 Let's Encrypt（資料都保留）。"
      ask interim_ip check_ipv4 "暫時連線用的 IP。這台主機的 IPv4：${ips:-（找不到）}
從外面經過 NAT 連進來的話，填轉送到這台的那個對外 IP。" "${route_ip:-${ips%% *}}"
      cert=/etc/ssl/certs/caat-oj.crt
      key=/etc/ssl/private/caat-oj.key
    else
      ask le_email check_email "Let's Encrypt 帳號的 email（可留空）："
      ui_yesno "申請憑證要同意 Let's Encrypt 的服務條款：
https://letsencrypt.org/repository/

同意嗎？" || cancelled
      cert="/etc/letsencrypt/live/$domain/fullchain.pem"
      key="/etc/letsencrypt/live/$domain/privkey.pem"
    fi
    ;;
  files)
    ask cert check_cert "憑證檔（含中繼憑證的 fullchain）的路徑："
    ask key check_key "私鑰檔的路徑："
    ;;
  interim)
    cert=/etc/ssl/certs/caat-oj.crt
    key=/etc/ssl/private/caat-oj.key
    ;;
esac
if [ "$tls" != skip ]; then
  needed=(nginx)
  if [ "$tls" = letsencrypt ] && [ -z "$interim_ip" ]; then needed+=(certbot); fi
  for port in 80 443; do
    owner="$(port_owner "$port")"
    [ -z "$owner" ] || die "${port} port 已經被 ${owner} 佔用，Nginx 用不了：先停掉它（sudo ss -ltnp 'sport = :${port}'）"
  done
  for c in "${needed[@]}"; do
    command -v "$c" >/dev/null 2>&1 && continue
    if [ "$dry" -eq 1 ]; then
      warn "還沒有 ${c}：實際安裝時會問要不要用 apt 安裝"
    elif ! command -v apt-get >/dev/null 2>&1; then
      die "還沒有 ${c}，這台也沒有 apt：請自己安裝"
    elif ui_yesno "還沒有 ${c}，現在用 apt 安裝嗎？"; then
      apt_install "$c"
    else
      die "還沒有 ${c}：自己裝好後再執行一次"
    fi
  done
  [ "$dry" -eq 1 ] || [ -d /etc/nginx/sites-enabled ] ||
    die "這個 Nginx 沒有 /etc/nginx/sites-enabled（不是 Ubuntu、Debian 套件庫裝的？）：HTTPS 選「先跳過」，再照 docs/deploy/install.md 手動設定"
fi

# ── Summary ───────────────────────────────────────────────────────────────────
case "$tls" in
  letsencrypt)
    if [ -n "$interim_ip" ]; then tls_label="DNS 生效前先用自簽憑證（${domain} 與 ${interim_ip}），之後再執行一次換成 Let's Encrypt"
    elif [ "$le_state" = ok ]; then tls_label="沿用現有的 Let's Encrypt（${le_until} 到期）"
    else tls_label="Let's Encrypt"; fi ;;
  files) tls_label="$cert" ;;
  interim) tls_label="先用自簽憑證，只能用 ${domain} 連線，之後再執行一次換成正式憑證" ;;
  selfsigned) tls_label="自簽憑證（自動產生，給 ${domain}）" ;;
  *) tls_label="先跳過 Nginx" ;;
esac
if [ "$settings_kept" -eq 1 ]; then
  mail_label="（沿用設定檔）"
  smtp_label="（沿用設定檔）"
  concurrency_label="（沿用設定檔）"
else
  concurrency_label="${concurrency} 份"
  if [ "$mode" = classroom ]; then
    mail_label="（不寄信：學生帳號用課程裡的「直接建立帳號並加入」）"
    smtp_label="$mail_label"
  else
    mail_label="${mail_domain:-（之後在系統設定填）}"
    smtp_label="（之後在系統設定填）"
    [ -z "$smtp_url" ] || smtp_label="${smtp_host}:${smtp_port}，寄件者 ${mail_from}"
  fi
fi
if [ "$data_done" -eq 1 ]; then
  data_label="沿用現有的資料庫"
else
  case "$data" in
    new) data_label="全新，教師帳號 ${teacher}" ;;
    problems)
      data_label="全新，教師帳號 ${teacher}；匯入題庫 ${problems_file}
             （$($SUDO sed -n '5s/^-- 內容：//p' "$problems_file")）" ;;
    *) data_label="還原 ${dump}" ;;
  esac
fi
summary="確認以下設定，按「是」開始安裝（會花幾分鐘$([ "$data_done" -eq 0 ] || echo "；要重新建置時，網站會停幾分鐘")）：

  部署方式   $([ "$mode" = classroom ] && echo "電腦教室，一次性（只用區網 IP）" || echo "正式主機")
  程式       ${TARGET}（分支 ${branch}，版本 ${commit}；帳號 ${OJ}）
  網址       https://${domain}
  學校信箱   ${mail_label}
  SMTP       ${smtp_label}
  同時評測   ${concurrency_label}
  資料       ${data_label}
  HTTPS      ${tls_label}"
ui_yesno "$summary" || cancelled
asking=0
if [ "$UI" = whiptail ]; then clear || true; fi

# ── Install ───────────────────────────────────────────────────────────────────
# Keep sudo's timestamp fresh: the build takes minutes. Its output goes nowhere: the
# last sleep would otherwise hold a pipe open after the script is done.
( while sleep 50; do kill -0 $$ 2>/dev/null || exit; $SUDO -n true; done ) >/dev/null 2>&1 &
keepalive=$!
work_dir="$(mktemp -d /tmp/caat-oj-XXXXXX)" || die "建不了暫存目錄（/tmp 滿了，或不能寫入）"

begin() { stage="$1"; info "$1"; }

begin "1/7 帳號 ${OJ} 與程式目錄 ${TARGET}"
if id "$OJ" >/dev/null 2>&1; then
  echo "    帳號 ${OJ} 已經存在"
else
  run $SUDO useradd --system --create-home --home-dir "/var/lib/$OJ" --shell /usr/sbin/nologin "$OJ"
fi
# Through a bundle: the app user can't read this clone (it may be in a home directory).
make_bundle() {
  bundle="$work_dir/caat-oj.bundle"
  run repo_git bundle create "$bundle" "$branch" || die "git bundle 失敗，原因是上面 git 的訊息"
  run chmod 755 "$work_dir"
  run chmod 644 "$bundle"
}
target_git() { (cd / && run $SUDO -H -u "$OJ" git -C "$TARGET" "$@"); }
if [ "$update_target" -eq 1 ]; then
  make_bundle
  target_git fetch -q "$bundle" "$branch" || die "${TARGET} 讀不了新版本，原因是上面 git 的訊息"
  target_git merge -q --ff-only FETCH_HEAD || die "${TARGET} 更新不了，原因是上面 git 的訊息（裡面的檔案被改過？sudo -u $OJ git -C $TARGET status）"
  echo "    ${TARGET} 更新到 ${commit}"
elif [ "$installed" -eq 1 ]; then
  echo "    ${TARGET} 已經有程式（${commit}），不重新 clone"
else
  [ -z "$(repo_git --no-optional-locks status --porcelain --untracked-files=no)" ] ||
    warn "這個 clone 有沒 commit 的修改：不會帶過去，裝的是 ${commit}"
  make_bundle
  run $SUDO install -d -o "$OJ" -g "$OJ" "$TARGET"
  (cd / && run $SUDO -H -u "$OJ" git clone -q -b "$branch" "$bundle" "$TARGET") ||
    die "複製程式到 ${TARGET} 失敗，原因是上面 git 的訊息"
  [ -z "$origin" ] || target_git remote set-url origin "$origin"
fi

begin "2/7 設定檔"
if $SUDO test -f "$TARGET/compose.prod.yaml" 2>/dev/null; then
  echo "    compose.prod.yaml 已經存在，保留"
else
  put "$OJ" 644 "$TARGET/compose.prod.yaml" <"$TEMPLATES/compose.prod.yaml"
fi
if [ "$settings_kept" -eq 1 ]; then
  echo "    .env 與 web/.env.local 已經存在，保留"
  if [ "$new_app_url" -eq 1 ]; then
    local_env="$($SUDO cat "$TARGET/web/.env.local")" || die "讀不到 ${TARGET}/web/.env.local"
    { sed '/^APP_URL=/d' <<<"$local_env"; echo "APP_URL=https://$domain"; } | put "$OJ" 600 "$TARGET/web/.env.local"
    echo "    APP_URL 改成 https://${domain}"
  fi
elif $SUDO test -f "$TARGET/.env"; then
  die "有 ${TARGET}/.env，但沒有 web/.env.local。兩個檔案的資料庫密碼要一致，不能只補一個：刪掉 .env 再執行，或照 docs/deploy/install.md 手動補上"
elif $SUDO test -f "$TARGET/web/.env.local"; then
  die "有 ${TARGET}/web/.env.local，但沒有 .env。兩個檔案的資料庫密碼要一致，不能只補一個：刪掉 web/.env.local 再執行，或照 docs/deploy/install.md 手動補上"
else
  db_password="$(openssl rand -hex 24)"
  put "$OJ" 600 "$TARGET/.env" <<EOF
COMPOSE_FILE=compose.yaml:compose.prod.yaml
POSTGRES_PASSWORD=$db_password
WORKER_CONCURRENCY=$concurrency
EOF
  {
    echo "DATABASE_URL=postgres://oj:$db_password@127.0.0.1:5432/oj"
    echo "SESSION_SECRET=$(openssl rand -hex 32)"
    echo "GO_JUDGE_URL=http://127.0.0.1:5050"
    echo "APP_URL=https://$domain"
    [ -z "$mail_domain" ] || echo "STUDENT_EMAIL_DOMAIN=$mail_domain"
    [ -z "$smtp_url" ] || echo "SMTP_URL=$smtp_url"
    [ -z "$mail_from" ] || echo "MAIL_FROM=\"$mail_from\""
  } | put "$OJ" 600 "$TARGET/web/.env.local"
fi

begin "3/7 systemd 服務 caat-oj"
sed -e "s#/usr/bin/node#$(command -v node)#" -e "s#^User=oj#User=$OJ#" -e "s#/opt/caat-oj#$TARGET#g" \
  "$TEMPLATES/caat-oj.service" | put root 644 /etc/systemd/system/caat-oj.service
run $SUDO systemctl daemon-reload
run $SUDO systemctl enable docker caat-oj

# Whether this run makes the database (step 4 or deploy.sh): if so, a failure from here
# on removes it again (on_exit). One that was here before is never touched.
if [ "$dry" -eq 0 ]; then
  volume="$(db_volume)" || die "問不到 Docker 有沒有 OJ 的資料庫，原因是上面 docker 的訊息"
  [ -n "$volume" ] || db_made_here=1
  # From a database that is gone (destroy.sh): must not vouch for the next one.
  [ "$data_done" -eq 1 ] || $SUDO rm -f "$data_mark"
fi
if [ "$data_done" -eq 1 ]; then
  begin "4/7 資料庫（沿用現有的）"
elif [ "$data" = restore ]; then
  begin "4/7 還原匯出檔"
  run compose_at up -d --wait db || die "資料庫的容器起不來，原因是上面 docker 的訊息（log：cd $TARGET && $DOCKER compose logs db）"
  if [ "$dry" -eq 1 ]; then
    run compose_at exec -T db pg_restore … "< $dump"
  else
    has_schema="$(db_query 'select to_regclass($$drizzle.__drizzle_migrations$$) is not null')" ||
      die "查不了資料庫，原因是上面 psql 的訊息"
    [ "$has_schema" = f ] ||
      die "這台已經有 OJ 的資料庫，裡面有資料，不會用匯出檔蓋掉它。
  要用匯出檔：先執行 ${TARGET}/scripts/destroy.sh（會先匯出現在的資料），再安裝
  要留著現在的資料：重新執行，「資料」選「全新安裝」，既有的資料不會動"
    # shellcheck disable=SC2024 # read as root on purpose
    $SUDO cat "$dump" | compose_at exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --single-transaction' ||
      die "還原 ${dump} 失敗，原因是上面 pg_restore 的訊息"
  fi
else
  begin "4/7 全新的資料庫（deploy.sh 會建立）"
fi

begin "5/7 建置並啟動（scripts/deploy.sh）"
# Only the certificate or Nginx left to do: no need to stop the site for a build.
deployed="$($SUDO cat "$TARGET/.git/caat-oj-deployed" 2>/dev/null || true)"
if [ "$data_done" -eq 1 ] && [ "$update_target" -eq 0 ] && [ "$new_app_url" -eq 0 ] &&
  [ "$deployed" = "$target_head" ] && curl -fs -o /dev/null --max-time 10 http://127.0.0.1:3000/; then
  echo "    這一版已經部署好，網站也有回應，不重新建置"
else
  run "$TARGET/scripts/deploy.sh" --yes ||
    die "deploy.sh 沒有完成，原因在上面。修好後重新執行的是 install.sh（還有後面的步驟）"
fi

if [ "$data" = problems ]; then begin "6/7 教師帳號與題庫"; else begin "6/7 教師帳號"; fi
if [ "$data_done" -eq 1 ]; then
  echo "    沿用現有的"
elif [ "$data" = restore ]; then
  echo "    用匯出檔裡的帳號登入"
elif [ "$dry" -eq 1 ]; then
  run npm run user:create -- "$teacher" teacher
else
  identity="$(db_query "select identity from users where account = '$teacher'")" || die "查不了帳號，原因是上面 psql 的訊息"
  case "$identity" in
    "")
      printf '%s\n' "$teacher_pass" | (cd "$TARGET/web" && as_oj npm run --silent user:create -- "$teacher" teacher) ||
        die "建立教師帳號 ${teacher} 失敗，原因是上面的訊息"
      ;;
    teacher)
      teacher_kept=1
      warn "教師帳號 ${teacher} 本來就有了：密碼沒有改，還是原本的（忘記的話：cd $TARGET/web && sudo -u $OJ -H npm run user:password -- $teacher）"
      ;;
    *) die "帳號 ${teacher} 已經有人用了，身分是 ${identity}，不是教師：再執行一次，換一個帳號名稱" ;;
  esac
fi
if [ "$data" = problems ] && [ "$data_done" -eq 0 ]; then
  if [ "$dry" -eq 1 ]; then
    run compose_at exec -T db psql … "< $problems_file"
  else
    # The file refuses a database that has problems already.
    count="$(db_query 'select count(*) from problems')" || die "查不了題目，原因是上面 psql 的訊息"
    if [ "$count" -gt 0 ]; then
      warn "資料庫裡已經有 ${count} 題：沒有匯入 ${problems_file}（題庫只能匯入沒有題目的資料庫）"
    else
      $SUDO cat "$problems_file" | compose_at exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' ||
        die "匯入 ${problems_file} 失敗，原因是上面 psql 的訊息"
      echo "    已匯入題庫：$(db_query 'select count(*) from problems') 題"
    fi
  fi
fi

# The data is done: from here on a failure keeps the database, and the next run skips
# steps 4 and 6 (above, data_done) instead of finding data it may not overwrite.
db_made_here=0
if [ "$dry" -eq 0 ] && [ "$data_done" -eq 0 ]; then
  printf 'data=%s\nteacher=%s\n' "$data" "${teacher:-}" | put root 600 "$data_mark"
fi

# ── HTTPS and Nginx ───────────────────────────────────────────────────────────
self_signed() { # self_signed SUBJECT_ALT_NAME
  # Kept when it is still good for the same names; made again when the IP changed.
  if is_pair "$cert" "$key" && $SUDO openssl x509 -in "$cert" -noout -checkend 2592000 >/dev/null 2>&1 &&
    [ "$($SUDO openssl x509 -in "$cert" -noout -ext subjectAltName 2>/dev/null | sed -n '2s/[ ]//gp' | sed 's/IPAddress:/IP:/g')" = "$1" ]; then
    echo "    沿用現有的自簽憑證（$1）"
    return
  fi
  run $SUDO sh -c 'umask 077
    out="$(openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=$1" \
      -addext "subjectAltName=$2" -keyout "$3" -out "$4" 2>&1)" || { printf "%s\n" "$out" >&2; exit 1; }
    chmod 644 "$4"' sh "$domain" "$1" "$key" "$cert" || die "產生自簽憑證失敗，原因是上面 openssl 的訊息"
}

reload_nginx() {
  run $SUDO systemctl reload-or-restart nginx ||
    die "Nginx 起不來。它的訊息：
$($SUDO journalctl -u nginx -n 10 --no-pager -o cat 2>/dev/null || true)"
}

# The reason certbot failed, from what it printed (LOG): one of them, not a list to try.
explain_certbot() { # explain_certbot LOG
  local log="$1" here
  host_ips
  here="${domain} 現在指到 $(resolve "$domain")；這台主機的 IP 是 ${ips:-（找不到）}（在 NAT 後面的話，兩者本來就不同）"
  if grep -E 'Type: *dns' "$log" >/dev/null; then
    if awk -v d="$domain" '!/^#/ { for (i = 2; i <= NF; i++) if ($i == d) f = 1 } END { exit !f }' /etc/hosts; then
      echo "公開的 DNS 查不到 ${domain}：這筆只寫在這台主機的 /etc/hosts 裡"
    else
      echo "公開的 DNS 查不到 ${domain}，這台主機用的 DNS 伺服器卻查得到：剛設定還沒傳到外面，等一下再執行一次（dig @1.1.1.1 ${domain} 查得到就可以）"
    fi
  elif grep -E 'Type: *connection' "$log" >/dev/null; then
    if ufw_blocks 80; then
      echo "這台主機的防火牆（ufw）擋住了 80 port：sudo ufw allow 'Nginx Full'"
    else
      echo "Let's Encrypt 從外面連不到 ${domain} 的 80 port。這台的 ufw 沒有擋，要看前面的防火牆或 NAT 轉送。
  ${here}"
    fi
  elif grep -E 'Type: *unauthorized' "$log" >/dev/null; then
    echo "${domain} 的 80 port 有回應，但回應的不是這台主機：DNS 指到別台，或 80 port 轉送到別台。
  ${here}"
  elif grep -E 'Type: *caa' "$log" >/dev/null; then
    echo "${domain} 的 CAA 紀錄不允許 Let's Encrypt 發憑證：請網域的管理者加上 letsencrypt.org"
  elif grep -iE 'rateLimited|too many (certificates|failed|new)' "$log" >/dev/null; then
    echo "申請太多次，被 Let's Encrypt 暫時限制：上面的訊息有寫什麼時候可以再試"
  elif grep -iE 'invalidContact|invalid email|unable to parse email|contact email' "$log" >/dev/null; then
    echo "Let's Encrypt 不接受這個 email（${le_email}）：再執行一次，換一個或留空"
  elif grep -iE 'rejectedIdentifier|Cannot issue for' "$log" >/dev/null; then
    echo "Let's Encrypt 不發憑證給 ${domain} 這個名稱（不是公開的網域）"
  elif grep -iE 'Another instance of Certbot' "$log" >/dev/null; then
    echo "另一個 certbot 正在執行：等它結束再試"
  elif grep -iE 'ValueError: Requesting |NewConnectionError|Max retries|NameResolutionError|ConnectTimeout|ReadTimeout|Network is unreachable' "$log" >/dev/null; then
    echo "這台主機連不出去到 Let's Encrypt（acme-v02.api.letsencrypt.org 的 443 port）"
  else
    echo "原因是上面 certbot 的訊息（完整紀錄：/var/log/letsencrypt/letsencrypt.log）"
  fi
}

letsencrypt() {
  if [ "$le_state" = ok ]; then
    echo "    沿用現有的 Let's Encrypt 憑證（${domain}，${le_until} 到期）"
  else
    if [ "$le_state" = broken ]; then
      # certbot refuses a name whose files are damaged. Moved, not deleted.
      local aside part
      aside="/etc/letsencrypt/caat-oj-broken-$(date +%Y%m%d-%H%M%S)"
      warn "現有的 Let's Encrypt 憑證不能用（${le_why}），移到 ${aside}，重新申請"
      run $SUDO install -d -m 700 "$aside"
      for part in live archive renewal; do
        local from="/etc/letsencrypt/$part/$domain"
        [ "$part" != renewal ] || from="$from.conf"
        if $SUDO test -e "$from" || $SUDO test -L "$from"; then run $SUDO mv "$from" "$aside/$part"; fi
      done
    fi
    # Validated through /var/www/html on port 80, by a site of its own: whatever is
    # there now (Ubuntu's default, ours for another name or certificate) may not serve it.
    # 00-: read first, so it wins over another site with the same name.
    run $SUDO install -d /var/www/html
    [ "$dry" -eq 1 ] || acme_site=/etc/nginx/sites-enabled/00-caat-oj-acme
    { echo "server {"
      echo "  listen 80;"
      [ "$ipv6" -eq 0 ] || echo "  listen [::]:80;"
      echo "  server_name $domain;"
      echo "  location /.well-known/acme-challenge/ { root /var/www/html; }"
      echo "}"; } | put root 644 /etc/nginx/sites-enabled/00-caat-oj-acme
    if [ "$dry" -eq 0 ] && ! nginx_error="$($SUDO nginx -t 2>&1)"; then
      # Ours from an earlier install, e.g. its certificate was deleted? It is written
      # again below, so it only has to be out of the way.
      if [ -L /etc/nginx/sites-enabled/caat-oj ]; then $SUDO mv /etc/nginx/sites-enabled/caat-oj "$work_dir/enabled"; fi
      if other_error="$($SUDO nginx -t 2>&1)"; then
        warn "原本的 OJ 站台設定 Nginx 讀不了，先停用，等一下重新產生：
${nginx_error}"
      else
        [ ! -L "$work_dir/enabled" ] || $SUDO mv "$work_dir/enabled" /etc/nginx/sites-enabled/caat-oj
        die "Nginx 現有的設定就有錯，和 OJ 無關，要先修好：
${other_error}"
      fi
    fi
    reload_nginx
    if [ -n "$le_email" ]; then contact=(-m "$le_email"); else contact=(--register-unsafely-without-email); fi
    if [ "$dry" -eq 1 ]; then
      run $SUDO certbot certonly --webroot -w /var/www/html -d "$domain" "${contact[@]}"
    elif ! $SUDO certbot certonly --webroot -w /var/www/html -d "$domain" --cert-name "$domain" \
      --non-interactive --agree-tos "${contact[@]}" 2>&1 | tee "$work_dir/certbot.log"; then
      certbot_reason="$(explain_certbot "$work_dir/certbot.log")"
      # DNS works, only the certificate is missing: no reason to leave the site down, or
      # open to its IP from the run before DNS worked. A site with a certificate of its
      # own (files) stays as it is.
      if grep -E 'Type: *dns' "$work_dir/certbot.log" >/dev/null ||
        { [ -e /etc/nginx/sites-available/caat-oj ] &&
          ! grep -E 'ssl_certificate +(/etc/ssl/certs/caat-oj\.crt|/etc/letsencrypt/live/)' /etc/nginx/sites-available/caat-oj >/dev/null; }; then
        die "申請不到憑證：${certbot_reason}"
      fi
      warn "申請不到憑證，先用自簽的：${certbot_reason}"
      $SUDO rm -f /etc/nginx/sites-enabled/00-caat-oj-acme
      acme_site=""
      tls=interim
      cert=/etc/ssl/certs/caat-oj.crt
      key=/etc/ssl/private/caat-oj.key
      self_signed "DNS:$domain"
      return
    fi
    run $SUDO rm -f /etc/nginx/sites-enabled/00-caat-oj-acme
    acme_site=""
  fi
  # certbot only replaces the files when it renews; Nginx keeps the certificate it has in
  # memory, and would serve it until it expires. Hooks here run after every renewal,
  # also of certificates requested by hand.
  run $SUDO install -d /etc/letsencrypt/renewal-hooks/deploy
  put root 755 /etc/letsencrypt/renewal-hooks/deploy/caat-oj-nginx <<'EOF'
#!/bin/sh
# From CAAT OJ's scripts/install.sh: Nginx reads a renewed certificate only on reload.
nginx -t -q && systemctl reload nginx
EOF
  # What renews: a timer of the apt package, or of the snap.
  if [ "$dry" -eq 1 ] || systemctl cat certbot.timer >/dev/null 2>&1; then
    run $SUDO systemctl enable --now certbot.timer
  elif ! systemctl cat snap.certbot.renew.timer >/dev/null 2>&1; then
    warn "這個 certbot 沒有自動續期的 timer：憑證 90 天後會過期。用 apt 的 certbot，或自己每天執行 sudo certbot renew"
  fi
}

# Puts our site in place, or everything back as it was: a config Nginx refuses would
# stop every site at its next restart.
install_site() { # the config on stdin
  local site=/etc/nginx/sites-available/caat-oj enabled=/etc/nginx/sites-enabled/caat-oj
  local default=/etc/nginx/sites-enabled/default had_default=0 had_site=0 error=""
  if [ "$dry" -eq 0 ]; then
    if [ -L "$default" ]; then had_default=1; fi
    if [ -e "$enabled" ]; then had_site=1; $SUDO cp "$site" "$work_dir/site.old"; fi
  fi
  put root 644 "$site"
  run $SUDO ln -sf "$site" "$enabled"
  run $SUDO rm -f "$default"
  if [ "$dry" -eq 0 ] && ! error="$($SUDO nginx -t 2>&1)"; then
    $SUDO cp "$site" "$site.rejected"
    $SUDO rm -f "$enabled"
    if $SUDO nginx -t >/dev/null 2>&1; then
      error="Nginx 不接受產生的設定（留在 ${site}.rejected），已經換回原本的：
${error}"
    else
      error="Nginx 現有的設定就有錯，和 OJ 無關，要先修好：
$($SUDO nginx -t 2>&1 || true)"
    fi
    if [ "$had_site" -eq 1 ]; then $SUDO cp "$work_dir/site.old" "$site"; $SUDO ln -sf "$site" "$enabled"; fi
    [ "$had_default" -eq 0 ] || $SUDO ln -sf /etc/nginx/sites-available/default "$default"
    die "$error"
  fi
  reload_nginx
}

if [ "$tls" = skip ]; then
  begin "7/7 略過 Nginx"
else
  begin "7/7 HTTPS 憑證與 Nginx"
  ipv6=1
  [ -f /proc/net/if_inet6 ] && [ "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6 2>/dev/null || echo 0)" = 0 ] || ipv6=0
  if [ -n "$interim_ip" ]; then self_signed "DNS:$domain,IP:$interim_ip"
  elif [ "$tls" = selfsigned ]; then self_signed "IP:$domain"
  elif [ "$tls" = interim ]; then self_signed "DNS:$domain"
  elif [ "$tls" = letsencrypt ]; then letsencrypt
  fi
  sed -e "s#/etc/letsencrypt/live/oj.example.edu.tw/fullchain.pem#$cert#" \
    -e "s#/etc/letsencrypt/live/oj.example.edu.tw/privkey.pem#$key#" \
    -e "s#oj\.example\.edu\.tw#$domain#g" \
    "$TEMPLATES/nginx.conf" |
    if [ "$ipv6" -eq 1 ]; then cat; else grep -v 'listen \[::\]'; fi |
    if [ "$tls" = letsencrypt ]; then cat; else grep -v "acme-challenge\|Let's Encrypt 續期"; fi |
    if [ "$mode" = classroom ] || [ -n "$interim_ip" ]; then
      # Reached by IP: browsers send no SNI then, so the server that refuses unknown
      # names has to go and ours becomes the default. No HSTS for a self-signed
      # certificate on an address that may belong to another machine tomorrow.
      sed -e '/^# 用 IP 或其他網域名稱連進來的一律不理/,/^}/d' \
        -e 's/^\(  listen [^;]*\);/\1 default_server;/' \
        -e '/Strict-Transport-Security/d' -e '/瀏覽器一年內只用 HTTPS/d'
    elif [ "$tls" = interim ]; then sed -e '/Strict-Transport-Security/d' -e '/瀏覽器一年內只用 HTTPS/d'
    else cat; fi >"$work_dir/site.new"
  install_site <"$work_dir/site.new"
fi

# ── Done ──────────────────────────────────────────────────────────────────────
stage=""
[ "$dry" -eq 0 ] || { info "dry-run 完成：以上步驟都沒有執行"; exit 0; }

# Asks the site through Nginx on this host. Sets problem (nothing when it answers) and
# verify (OpenSSL's code for the certificate: 0 = trusted here).
check_site() {
  local rc=0 code
  problem=""
  code="$(curl -sk -o /dev/null --max-time 20 -w '%{http_code}' \
    --resolve "$domain:443:127.0.0.1" "https://$domain/")" || rc=$?
  # Asked again without -k: with it curl loads no CAs, and trusts no certificate (20).
  verify="$(curl -s -o /dev/null --max-time 20 -w '%{ssl_verify_result}' \
    --resolve "$domain:443:127.0.0.1" "https://$domain/")" || true
  case "$rc" in
    0) ;;
    7) problem="Nginx 沒有在 443 port 接受連線（sudo journalctl -u nginx -n 20）"; return ;;
    28) problem="網站 20 秒內沒有回應（sudo journalctl -u caat-oj -n 50）"; return ;;
    35) problem="Nginx 有回應，但拒絕了 ${domain} 的 HTTPS 連線（sudo nginx -T 看 443 的 server_name 與憑證）"; return ;;
    *) problem="curl 連不上，結束碼 ${rc}（curl -vk --resolve ${domain}:443:127.0.0.1 https://${domain}/）"; return ;;
  esac
  case "$code" in
    200) ;;
    502) problem="Nginx 正常，但後面的網站沒有在執行（sudo journalctl -u caat-oj -n 50）" ;;
    504) problem="Nginx 正常，但後面的網站太久沒有回應（sudo journalctl -u caat-oj -n 50）" ;;
    *) problem="網站回應 HTTP ${code}（sudo journalctl -u caat-oj -n 50）" ;;
  esac
}
title="安裝完成。"
check="（略過了 Nginx：網站只在本機 127.0.0.1:3000。要補上 HTTPS，再執行一次 scripts/install.sh）"
if [ "$tls" != skip ]; then
  # Nginx changes its workers a moment after the reload returns.
  for _ in 1 2 3 4 5; do sleep 1; check_site; [ -n "$problem" ] || break; done
  if [ -n "$problem" ]; then
    title="都裝好了，但網站連不上："
    check="$problem"
  elif [ -n "$interim_ip" ]; then
    check="DNS 生效前先用 https://${interim_ip} 連線（自簽憑證，瀏覽器會警告，略過即可）。
DNS 生效後再執行一次 scripts/install.sh，換成 Let's Encrypt。"
  elif [ "$tls" = interim ]; then
    check="https://${domain} 回應正常，只能用這個網域連線，直接打 IP 會斷線。
憑證是自簽的，瀏覽器會警告，略過即可。有正式憑證、或可以申請時，再執行一次 scripts/install.sh。"
    [ -z "$certbot_reason" ] || check+="
這次申請不到 Let's Encrypt：${certbot_reason}"
  elif [ "$tls" = selfsigned ]; then
    check="https://${domain} 回應正常。憑證是自簽的：學生的瀏覽器第一次連線會警告，略過即可。"
  else
    check="https://${domain} 回應正常。"
    # OpenSSL's verify codes.
    case "$verify" in
      0) ;;
      18) check+="
但憑證是自簽的：學生的瀏覽器會警告。" ;;
      19) check+="
但憑證是這台主機不認得的 CA 發的：沒有安裝那個 CA 的瀏覽器會警告。" ;;
      20 | 21)
        if [ "$($SUDO grep -c 'BEGIN CERTIFICATE' "$cert")" -eq 1 ]; then
          check+="
但憑證檔裡只有一張憑證，沒有中繼憑證：有些瀏覽器會警告。請換成 fullchain。"
        else
          check+="
但憑證檔裡的中繼憑證，接不到這台主機信任的 CA：瀏覽器可能會警告。"
        fi ;;
      *) check+="
但這台主機不信任它的憑證（OpenSSL 代碼 ${verify}）：瀏覽器可能會警告。" ;;
    esac
  fi
  if ufw_blocks 443; then
    check+="
這台的防火牆（ufw）擋住了 443 port，別台電腦連不進來：sudo ufw allow 'Nginx Full'"
  fi
fi
# Saved in 「系統設定」 (came with a restore): wins over APP_URL.
if [ "$mode" = server ]; then
  saved_url="$(db_query "select value from system_settings where key = 'app_url'" 2>/dev/null || true)"
  if [ -n "$saved_url" ] && [ "${saved_url%/}" != "https://$domain" ]; then
    check+="
「系統設定」裡存的網址是 ${saved_url}，信裡的連結會用它：請改成 https://${domain}。"
  fi
fi
if [ "$data" = restore ]; then login="原本的教師帳號"
elif [ "$teacher_kept" -eq 1 ]; then login="教師帳號 ${teacher}（原本的密碼）"
else login="教師帳號 ${teacher} "
fi
if [ "$mode" = classroom ]; then
ui_msg "${title}${check}

接下來（docs/deploy/install.md「電腦教室，一次性部署」）：
  1. 用${login}登入 https://${domain}，「系統監控」三張卡都要是綠的
  2. $([ "$data" = problems ] && echo "匯入的題目要逐題「儲存並驗證」（驗證結果沒有匯出），確認參考解 AC" || echo "建一題並「儲存並驗證」，確認參考解 AC")
  3. 在課程裡用「直接建立帳號並加入」建立學生帳號（不寄信）
  4. 找一台學生電腦試連，確認略過憑證警告後登得進去
  5. 用完後匯出成績與提交：${TARGET}/scripts/export.sh"
else
ui_msg "${title}${check}

接下來（docs/deploy/install.md「快速檢查」）：
  1. 用${login}登入，「系統監控」三張卡都要是綠的
  2. 在「系統設定」寄一封測試信
  3. $([ "$data" = problems ] && echo "匯入的題目要逐題「儲存並驗證」（驗證結果沒有匯出），確認參考解 AC" || echo "建一題並「儲存並驗證」，確認參考解 AC")
  4. 用一個學生帳號走完邀請、收信、測試、提交
  5. 設定每天備份（docs/deploy/operations.md「每天備份」）

之後更新：sudo -u ${OJ} git -C ${TARGET} pull，再 ${TARGET}/scripts/deploy.sh"
fi
if [ -n "${problem:-}" ]; then die "$problem"; fi
info "完成"
