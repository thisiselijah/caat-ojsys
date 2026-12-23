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

software_added=0 # set once apt installed what was missing: then not quite nothing changed
cancelled() {
  clear 2>/dev/null || true
  if [ "$software_added" -eq 1 ]; then die "已取消：只裝了缺少的軟體，其他什麼都沒改"; else die "已取消，什麼都沒改"; fi
}
lines_of() { printf '%s\n' "$1" | wc -l | tr -d ' '; }

ui_msg() { # ui_msg TEXT
  if [ "$UI" = whiptail ]; then
    whiptail --title "$TITLE" --msgbox "$1" $(($(lines_of "$1") + 8)) $W
  else
    printf '\n%s\n' "$1"
    read -r -p "（按 Enter 繼續）" _ || echo # end of input: a message needs no answer
  fi
}

ui_yesno() { # ui_yesno TEXT → 0 yes, 1 no
  if [ "$UI" = whiptail ]; then
    whiptail --title "$TITLE" --yes-button "是" --no-button "否" --yesno "$1" $(($(lines_of "$1") + 8)) $W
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
    __r="$(whiptail --title "$TITLE" --inputbox "$2" $(($(lines_of "$2") + 9)) $W "${3:-}" 3>&1 1>&2 2>&3)" || cancelled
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
    __r="$(whiptail --title "$TITLE" --passwordbox "$2" $(($(lines_of "$2") + 9)) $W 3>&1 1>&2 2>&3)" || cancelled
  else
    printf '\n%s\n' "$2"
    read -r -s -p "> " __r || cancelled
    echo
  fi
  printf -v "$1" '%s' "$__r"
}

ui_menu() { # ui_menu VAR TEXT TAG ITEM [TAG ITEM …]
  local var="$1" text="$2" __r
  shift 2
  if [ "$UI" = whiptail ]; then
    __r="$(whiptail --title "$TITLE" --notags --menu "$text" $(($(lines_of "$text") + $# / 2 + 9)) $W $(($# / 2)) "$@" 3>&1 1>&2 2>&3)" ||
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
  case "$p" in
    "~") p="$HOME" ;;
    "~/"*) p="$HOME/${p#"~/"}" ;;
  esac
  printf '%s' "$p"
}

# Asks until CHECK (a function: value → error message, or nothing) passes.
ask() { # ask VAR CHECK TEXT [DEFAULT]
  local var="$1" check="$2" text="$3" default="${4:-}" __a err
  while :; do
    ui_input __a "$text" "$default"
    case "$check" in check_file | check_dump | check_problems) __a="$(clean_path "$__a")" ;; esac
    err="$($check "$__a")"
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
put() { # put OWNER MODE FILE
  if [ "$dry" -eq 1 ]; then
    printf '    (dry-run) 寫入 %s（%s，%s）\n' "$3" "$1" "$2"
    cat >/dev/null
  elif [ "$1" = root ]; then
    $SUDO sh -c 'umask 077; cat > "$1" && chmod "$2" "$1"' sh "$3" "$2"
  else
    $SUDO -u "$1" sh -c 'umask 077; cat > "$1" && chmod "$2" "$1"' sh "$3" "$2"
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
check_file() { [ -n "$1" ] && $SUDO test -r "$1" || echo "讀不到「$1」"; }
check_dump() { # pg_dump -Fc files start with PGDMP
  check_file "$1"
  [ -z "$1" ] || ! $SUDO test -r "$1" || [ "$($SUDO head -c 5 "$1")" = PGDMP ] ||
    echo "「$1」不是 pg_dump -Fc 的匯出檔（scripts/export.sh、destroy.sh 產生的 .dump）"
}
check_problems() { # export.sh --problems-only files start with this line
  check_file "$1"
  [ -z "$1" ] || ! $SUDO test -r "$1" || [ "$($SUDO head -n 1 "$1")" = "-- CAAT OJ 題庫匯出（scripts/export.sh --problems-only）" ] ||
    echo "「$1」不是題庫匯出檔（scripts/export.sh --problems-only 產生的 .sql）"
}
check_any() { :; }

# ── Before asking: what this host has ─────────────────────────────────────────
[ "$(id -u)" -ne 0 ] || die "請用可以 sudo 的管理員帳號執行，不要用 root"
[ "$(uname -s)" = Linux ] || [ "$dry" -eq 1 ] || die "只能裝在 Linux 主機上（要預覽步驟用 --dry-run）"
branch="$(repo_git rev-parse --abbrev-ref HEAD)"
[ "$branch" != HEAD ] || die "這個 clone 不在任何分支上：先 git checkout 要部署的分支"
commit="$(repo_git rev-parse --short HEAD)"
origin="$(repo_git remote get-url origin 2>/dev/null || true)"
installed=0
[ -d "$TARGET/.git" ] && installed=1
if [ -n "$SUDO" ]; then
  info "安裝需要 sudo 權限"
  # Not sudo -v: it asks for a password even with NOPASSWD (cloud images' default
  # admin has no password at all). Running a command caches the credentials the same.
  $SUDO true || die "這個帳號不能 sudo"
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
  if [ "$apt_updated" -eq 0 ]; then run $SUDO apt-get update -q; apt_updated=1; fi
  run $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y -q "$@"
}
add_apt_repo() { # add_apt_repo NAME KEY_URL SOURCE_LINE (signed by /etc/apt/keyrings/NAME.asc)
  run $SUDO install -m 0755 -d /etc/apt/keyrings
  run $SUDO curl -fsSL "$2" -o "/etc/apt/keyrings/$1.asc"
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
  fi
}
check_software

# Docker's and NodeSource's repositories are for Debian and Ubuntu (and what is built on
# Ubuntu, such as Mint, by its Ubuntu release).
os_id=""
os_codename=""
if [ -r /etc/os-release ]; then
  os_id="$(. /etc/os-release; [ -n "${UBUNTU_CODENAME:-}" ] && echo ubuntu || echo "${ID:-}")"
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
    software_added=1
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
  die "缺少必要的軟體"
fi

# ── Questions ─────────────────────────────────────────────────────────────────
if [ "$installed" -eq 1 ]; then
  ui_yesno "${TARGET} 已經有程式了（之前裝到一半？）。

接下來會沿用已經完成的部分：已有的設定檔和密碼都保留，只補做還沒做的步驟。繼續？" || cancelled
fi

ui_menu mode "部署方式：

  正式主機：有網域，用 Let's Encrypt 或現有的憑證，只接受用網域連線。
  電腦教室：只在區網用 IP 連線，例如考試當天才開的伺服器。
            自動產生自簽憑證（學生的瀏覽器會警告，略過即可），不寄信。" \
  server "正式主機（有網域，長期使用）" \
  classroom "電腦教室，一次性（只用區網 IP）"

# An earlier run that got past step 6 (and stopped at 7, e.g. DNS not there yet for
# Let's Encrypt) left its data done: kept, and neither asked nor done again. Only while
# its database is still there (destroy.sh removes it but keeps the checkout).
data_mark="$TARGET/.git/caat-install-data" # in .git: no clean-tree check sees it
data_done=0
if [ "$installed" -eq 1 ] && $SUDO test -f "$data_mark" 2>/dev/null &&
  [ -n "$($DOCKER volume ls -q --filter "label=com.docker.compose.project=$($SUDO sed -n 's/^name: *//p' "$TARGET/compose.yaml")" \
    --filter "label=com.docker.compose.volume=pgdata" 2>/dev/null)" ]; then
  data_done=1
  data="$($SUDO sed -n 's/^data=//p' "$data_mark")"
  teacher="$($SUDO sed -n 's/^teacher=//p' "$data_mark")"
  ui_msg "上次安裝已經$(case "$data" in restore) echo "還原好資料" ;; problems) echo "建立教師帳號 ${teacher}、匯入題庫" ;; *) echo "建立教師帳號 ${teacher}" ;; esac)，這次沿用，不再問、也不再做。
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
  latest="$(ls -t "$HOME"/caat-oj-backups/*.dump 2>/dev/null | head -n 1 || true)"
  ask dump check_dump "匯出檔的路徑：" "$latest"
elif [ "$data" = problems ]; then
  latest="$(ls -t "$HOME"/caat-oj-backups/oj-problems-*.sql 2>/dev/null | head -n 1 || true)"
  ask problems_file check_problems "題庫匯出檔的路徑：" "$latest"
fi

# Settings already written by an earlier run are kept: only the domain is asked (for Nginx).
settings_kept=0
if $SUDO test -f "$TARGET/.env" 2>/dev/null && $SUDO test -f "$TARGET/web/.env.local" 2>/dev/null; then
  settings_kept=1
  old_url="$($SUDO sed -n 's#^APP_URL=https\{0,1\}://##p' "$TARGET/web/.env.local" | tr -d '"/' | tail -n 1)"
fi
# This host's IPv4 addresses (ips) and the one with the default route (route_ip).
# On a VM with a bridged network, the LAN address isn't necessarily the one with
# the default route: all of them are listed.
# Docker's own bridges (docker0, br-…) are left out: students can't reach those.
host_ips() {
  ips="$(ip -4 -o addr show scope global 2>/dev/null |
    awk '$2 !~ /^(docker|br-|veth)/ { sub(/\/.*/, "", $4); printf "%s ", $4 }' || true)"
  route_ip="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.* src \([0-9.]*\).*/\1/p' || true)"
}
if [ "$mode" = classroom ]; then
  host_ips
  if is_ipv4 "${old_url:-}"; then default_ip="$old_url"; else default_ip="${route_ip:-${ips%% *}}"; fi
  ask domain check_ipv4 "學生連線用的 IP（這台主機在電腦教室網路上的 IPv4）。
這台主機的 IPv4：${ips:-（找不到）}
使用當天這個 IP 不能變：開始前確認一次，過程中不要重開機。" "$default_ip"
else
  if is_ipv4 "${old_url:-}"; then old_url=""; fi
  ask domain check_domain "網站的網域（學生連線用的網址，DNS 要已經指到這台主機）：" "${old_url:-oj.example.edu.tw}"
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
  ask mail_from check_any "寄件者：" "CAAT OJ <no-reply@${mail_domain:-$domain}>"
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
    ui_password teacher_pass "教師「${teacher}」的密碼（至少 8 個字元）："
    ui_password teacher_pass2 "再輸入一次密碼："
    if [ "${#teacher_pass}" -lt 8 ] || [ "${#teacher_pass}" -gt 256 ]; then
      ui_msg "密碼長度需為 8–256 字元"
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
ui_menu tls "HTTPS 憑證：網站一定要走 HTTPS，否則登不進去。
Let's Encrypt 需要 DNS 已經指到這台、80 port 連得進來；
跳過的話網站只在本機 127.0.0.1:3000，之後照 docs/deploy/install.md 設定。" \
  letsencrypt "用 Let's Encrypt 免費申請" \
  files "已經有憑證檔（例如學校提供的）" \
  skip "先跳過 Nginx"
fi
interim_ip="" # Let's Encrypt without DNS yet: the IP used until it works
case "$tls" in
  letsencrypt)
    # A new record can take minutes to hours, and Let's Encrypt validates through it.
    # Until then: a self-signed certificate for the domain and an IP, and Nginx answers
    # that IP as well. The next run, once DNS works, gets the real one.
    if ! getent ahosts "$domain" >/dev/null 2>&1; then
      host_ips
      ui_msg "還查不到 ${domain} 的 DNS 紀錄（剛設定的可能要幾分鐘到幾小時才生效），現在申請不到 Let's Encrypt 憑證。

先用自簽憑證（同時給 ${domain} 與這台的 IP）裝好，網站暫時用 https://<IP> 連線：
  - 瀏覽器會警告憑證不受信任，略過即可
  - 信裡的連結（邀請、重設密碼）用網域，DNS 生效前打不開
DNS 生效後再執行一次 scripts/install.sh，換成 Let's Encrypt（資料都保留，不會重新問）。"
      ask interim_ip check_ipv4 "暫時連線用的 IP。這台主機的 IPv4：${ips:-（找不到）}
從外面經過 NAT 連進來的話，填轉送到這台的那個對外 IP。" "${route_ip:-${ips%% *}}"
      cert=/etc/ssl/certs/caat-oj.crt
      key=/etc/ssl/private/caat-oj.key
    else
      ask le_email check_any "Let's Encrypt 用來通知憑證到期的 email（可留空）："
      ui_yesno "申請憑證要同意 Let's Encrypt 的服務條款：
https://letsencrypt.org/repository/

同意嗎？" || cancelled
      cert="/etc/letsencrypt/live/$domain/fullchain.pem"
      key="/etc/letsencrypt/live/$domain/privkey.pem"
    fi
    ;;
  files)
    ask cert check_file "憑證檔（含中繼憑證的 fullchain）的路徑："
    ask key check_file "私鑰檔的路徑："
    ;;
esac
if [ "$tls" != skip ]; then
  for c in nginx $([ "$tls" = letsencrypt ] && echo certbot); do
    command -v "$c" >/dev/null 2>&1 && continue
    if [ "$dry" -eq 1 ]; then
      warn "還沒有 ${c}：實際安裝時會問要不要用 apt 安裝"
    elif command -v apt-get >/dev/null 2>&1 && ui_yesno "還沒有 ${c}，現在用 apt 安裝嗎？"; then
      apt_install "$c"
    else
      die "需要 ${c}"
    fi
  done
fi

# ── Summary ───────────────────────────────────────────────────────────────────
case "$tls" in
  letsencrypt) tls_label="$([ -n "$interim_ip" ] && echo "DNS 生效前先用自簽憑證（${domain} 與 ${interim_ip}），之後再執行一次換成 Let's Encrypt" || echo "Let's Encrypt")" ;;
  files) tls_label="$cert" ;;
  selfsigned) tls_label="自簽憑證（自動產生，給 ${domain}）" ;;
  *) tls_label="先跳過 Nginx" ;;
esac
no_mail="（不寄信：學生帳號用課程裡的「直接建立帳號並加入」）"
summary="確認以下設定，按「是」開始安裝（會花幾分鐘）：

  部署方式   $([ "$mode" = classroom ] && echo "電腦教室，一次性（只用區網 IP）" || echo "正式主機")
  程式       ${TARGET}（分支 ${branch}，版本 ${commit}；帳號 ${OJ}）
  網址       https://${domain}
  學校信箱   $([ "$settings_kept" -eq 1 ] && echo "（沿用設定檔）" || { [ "$mode" = classroom ] && echo "$no_mail" || echo "${mail_domain:-（之後在系統設定填）}"; })
  SMTP       $([ "$settings_kept" -eq 1 ] && echo "（沿用設定檔）" || { [ "$mode" = classroom ] && echo "$no_mail" || { [ -n "$smtp_url" ] && echo "${smtp_host}:${smtp_port}，寄件者 ${mail_from}" || echo "（之後在系統設定填）"; }; })
  同時評測   $([ "$settings_kept" -eq 1 ] && echo "（沿用設定檔）" || echo "${concurrency} 份")
  資料       $([ "$data_done" -eq 1 ] && echo "沿用上次安裝的資料庫" || case "$data" in
    new) echo "全新，教師帳號 ${teacher}" ;;
    problems) echo "全新，教師帳號 ${teacher}；匯入題庫 ${problems_file}
             （$($SUDO sed -n '5s/^-- 內容：//p' "$problems_file")）" ;;
    *) echo "還原 ${dump}" ;;
  esac)
  HTTPS      ${tls_label}"
ui_yesno "$summary" || cancelled
[ "$UI" = whiptail ] && clear

# ── Install ───────────────────────────────────────────────────────────────────
# Keep sudo's timestamp fresh: the build takes minutes.
( while sleep 50; do kill -0 $$ 2>/dev/null || exit; $SUDO -n true 2>/dev/null; done ) &
keepalive=$!
stage=""
on_exit() {
  local code=$?
  kill "$keepalive" 2>/dev/null || true
  [ -z "${bundle_dir:-}" ] || rm -rf "$bundle_dir"
  [ "$code" -ne 0 ] && [ -n "$stage" ] || return 0
  echo >&2
  warn "安裝停在「${stage}」（上面是錯誤訊息）"
  if [ "${db_made_here:-0}" -eq 1 ]; then
    # Left in place, a second run would find data in it: a restore refuses that, and a
    # new install already has its teacher. Nobody has used it yet: the install didn't finish.
    $SUDO systemctl stop caat-oj >/dev/null 2>&1 || true
    if compose_at down --volumes --remove-orphans >/dev/null 2>&1; then
      echo "  這次建立的資料庫已經刪掉，再執行一次會從空的資料庫開始$([ "$data" = restore ] && echo "（匯出檔 ${dump} 還在）" || true)。" >&2
    else
      warn "這次建立的資料庫沒刪掉：再執行一次前先執行 cd $TARGET && $DOCKER compose down --volumes"
    fi
  fi
  if [ "${stage%% *}" = 7/7 ] && [ "${tls:-}" = letsencrypt ]; then
    echo "  資料庫與網站都保留。DNS 還沒生效、或 80 port 連不進來的話，等好了再執行一次 scripts/install.sh，" >&2
    echo "  只會補做 HTTPS 與 Nginx（中間會再建置一次網站）。" >&2
  fi
  echo "  修好後再執行一次 scripts/install.sh：已完成的步驟會跳過，已產生的設定與密碼會保留。" >&2
  echo "  手動完成的話，從 docs/deploy/install.md 對應的段落接著做。" >&2
}
trap on_exit EXIT

info "1/7 帳號 ${OJ} 與程式目錄 ${TARGET}"
stage="1/7 帳號 ${OJ} 與程式目錄 ${TARGET}"
if id "$OJ" >/dev/null 2>&1; then
  echo "    帳號 ${OJ} 已經存在"
else
  run $SUDO useradd --system --create-home --home-dir "/var/lib/$OJ" --shell /usr/sbin/nologin "$OJ"
fi
if [ "$installed" -eq 1 ]; then
  echo "    ${TARGET} 已經有程式，不重新 clone"
elif [ "$(cd "$SRC" && pwd -P)" = "$(cd "$TARGET" 2>/dev/null && pwd -P)" ]; then
  echo "    就是這個目錄"
else
  [ -z "$(repo_git --no-optional-locks status --porcelain --untracked-files=no)" ] ||
    warn "這個 clone 有沒 commit 的修改：不會帶過去，裝的是 ${commit}"
  # Through a bundle: the app user can't read this clone (it may be in a home directory).
  bundle_dir="$(mktemp -d /tmp/caat-oj-XXXXXX)"
  bundle="$bundle_dir/caat-oj.bundle"
  run repo_git bundle create "$bundle" "$branch"
  run chmod 755 "$bundle_dir"
  run chmod 644 "$bundle"
  run $SUDO install -d -o "$OJ" -g "$OJ" "$TARGET"
  run sh -c "cd / && $SUDO -u '$OJ' git clone -q -b '$branch' '$bundle' '$TARGET'"
  if [ -n "$origin" ]; then
    run sh -c "cd / && $SUDO -u '$OJ' git -C '$TARGET' remote set-url origin '$origin'"
  fi
  rm -rf "$bundle_dir"
  bundle_dir=""
fi

info "2/7 設定檔"
stage="2/7 設定檔"
if $SUDO test -f "$TARGET/compose.prod.yaml" 2>/dev/null; then
  echo "    compose.prod.yaml 已經存在，保留"
else
  put "$OJ" 644 "$TARGET/compose.prod.yaml" <"$TEMPLATES/compose.prod.yaml"
fi
if [ "$settings_kept" -eq 1 ]; then
  echo "    .env 與 web/.env.local 已經存在，保留（裡面的密碼要和已建立的資料庫一致）"
elif $SUDO test -f "$TARGET/.env" 2>/dev/null || $SUDO test -f "$TARGET/web/.env.local" 2>/dev/null; then
  die "只有 .env 或 web/.env.local 其中一個：兩個要一起產生（密碼要一致）。刪掉那一個再執行，或照 docs/deploy/install.md 手動補上"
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

info "3/7 systemd 服務 caat-oj"
stage="3/7 systemd 服務 caat-oj"
sed -e "s#/usr/bin/node#$(command -v node)#" -e "s#^User=oj#User=$OJ#" -e "s#/opt/caat-oj#$TARGET#g" \
  "$TEMPLATES/caat-oj.service" | put root 644 /etc/systemd/system/caat-oj.service
run $SUDO systemctl daemon-reload
run $SUDO systemctl enable docker caat-oj

compose_at() { (cd "$TARGET" && $DOCKER compose "$@"); }
# Whether this run makes the database (step 4 or deploy.sh): if so, a failure from here
# on removes it again (on_exit). One that was here before is never touched.
db_made_here=0
if [ "$dry" -eq 0 ]; then
  project="$($SUDO sed -n 's/^name: *//p' "$TARGET/compose.yaml")"
  [ -n "$($DOCKER volume ls -q --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.volume=pgdata")" ] || db_made_here=1
fi
if [ "$data_done" -eq 1 ]; then
  info "4/7 資料庫（沿用上次安裝的）"
  stage="4/7 資料庫（沿用上次安裝的）"
elif [ "$data" = restore ]; then
  info "4/7 還原匯出檔"
  stage="4/7 還原匯出檔"
  run compose_at up -d --wait db
  if [ "$dry" -eq 0 ] && [ "$(compose_at exec -T db sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select to_regclass(\$\$drizzle.__drizzle_migrations\$\$) is not null"' </dev/null)" = t ]; then
    die "資料庫已經有資料了，不還原（避免蓋掉）。要蓋掉的話照 docs/deploy/operations.md「還原到正在運作的系統」"
  fi
  if [ "$dry" -eq 1 ]; then
    run compose_at exec -T db pg_restore … "< $dump"
  else
    $SUDO cat "$dump" | compose_at exec -T db sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --single-transaction'
  fi
else
  info "4/7 全新的資料庫（deploy.sh 會建立）"
  stage="4/7 全新的資料庫（deploy.sh 會建立）"
fi

info "5/7 建置並啟動（scripts/deploy.sh）"
stage="5/7 建置並啟動（scripts/deploy.sh）"
run "$TARGET/scripts/deploy.sh" --yes

# Not stage="…$([ … ] && echo …)": an assignment fails with its last command
# substitution, and set -e then ends the script here without a word.
stage="6/7 教師帳號"
[ "$data" != problems ] || stage="6/7 教師帳號與題庫"
info "$stage"
if [ "$data_done" -eq 1 ]; then
  echo "    上次安裝已經完成"
elif [ "$data" = restore ]; then
  echo "    用匯出檔裡的帳號登入"
elif [ "$dry" -eq 1 ]; then
  run npm run user:create -- "$teacher" teacher "（密碼由這個工具輸入）"
elif printf '%s\n' "$teacher_pass" | (cd "$TARGET/web" && as_oj npm run --silent user:create -- "$teacher" teacher); then
  :
else
  warn "沒有建立教師帳號（已經有了？）。之後可以：cd $TARGET/web && sudo -u $OJ -H npm run user:create -- <帳號> teacher"
fi
if [ "$data" = problems ] && [ "$data_done" -eq 0 ]; then
  # The file refuses a database that has problems already (an earlier run imported it).
  if [ "$dry" -eq 1 ]; then
    run compose_at exec -T db psql … "< $problems_file"
  elif [ "$(compose_at exec -T db sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select exists (select 1 from problems)"' </dev/null)" = t ]; then
    echo "    已經有題目了（之前匯入過？），不再匯入"
  else
    $SUDO cat "$problems_file" | compose_at exec -T db sh -c 'psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
    echo "    已匯入題庫：$(compose_at exec -T db sh -c 'psql -X -At -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "select count(*) from problems"' </dev/null) 題"
  fi
fi

# The data is done: from here on a failure keeps the database, and the next run skips
# steps 4 and 6 (above, data_done) instead of finding data it may not overwrite.
db_made_here=0
if [ "$dry" -eq 0 ] && [ "$data_done" -eq 0 ]; then
  printf 'data=%s\nteacher=%s\n' "$data" "${teacher:-}" | put root 600 "$data_mark"
fi

if [ "$tls" = skip ]; then
  info "7/7 略過 Nginx"
  stage="7/7 略過 Nginx"
else
  info "7/7 HTTPS 憑證與 Nginx"
  stage="7/7 HTTPS 憑證與 Nginx"
  if [ "$tls" = letsencrypt ] && [ -n "$interim_ip" ]; then
    # Made again every time: cheap, and the IP may have changed since.
    run $SUDO sh -c 'umask 077; openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=$1" \
      -addext "subjectAltName=DNS:$1,IP:$2" -keyout "$3" -out "$4" 2>/dev/null && chmod 644 "$4"' \
      sh "$domain" "$interim_ip" "$key" "$cert"
  elif [ "$tls" = letsencrypt ]; then
    if $SUDO test -f "$cert" 2>/dev/null; then
      echo "    ${domain} 已經有 Let's Encrypt 憑證"
    else
      # Validated through /var/www/html on port 80: Ubuntu's default site serves it,
      # and so does ours afterwards (renewals).
      run $SUDO install -d /var/www/html
      # Ubuntu's default site serves it; an earlier install (destroy.sh doesn't put it
      # back) or an admin may have removed it: enable it again until ours replaces it.
      if [ ! -e /etc/nginx/sites-enabled/default ] && [ ! -e /etc/nginx/sites-enabled/caat-oj ] &&
        [ -e /etc/nginx/sites-available/default ]; then
        run $SUDO ln -s /etc/nginx/sites-available/default /etc/nginx/sites-enabled/default
      fi
      run $SUDO systemctl start nginx
      run $SUDO systemctl reload nginx
      run $SUDO certbot certonly --webroot -w /var/www/html -d "$domain" --non-interactive --agree-tos \
        $([ -n "$le_email" ] && echo "-m $le_email" || echo "--register-unsafely-without-email")
    fi
  fi
  if [ "$tls" = selfsigned ]; then
    # Kept when it already names this IP (a second run); made again when the IP changed.
    if $SUDO test -f "$cert" 2>/dev/null && $SUDO test -f "$key" 2>/dev/null &&
      $SUDO openssl x509 -in "$cert" -noout -checkip "$domain" 2>/dev/null | grep 'does match' >/dev/null; then
      echo "    已經有給 ${domain} 的自簽憑證"
    else
      run $SUDO sh -c 'umask 077; openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=$1" \
        -addext "subjectAltName=IP:$1" -keyout "$2" -out "$3" 2>/dev/null && chmod 644 "$3"' sh "$domain" "$key" "$cert"
    fi
  fi
  site=/etc/nginx/sites-available/caat-oj
  ipv6=1
  [ -f /proc/net/if_inet6 ] && [ "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6 2>/dev/null || echo 0)" = 0 ] || ipv6=0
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
    else cat; fi |
    put root 644 "$site"
  had_default=0
  [ -e /etc/nginx/sites-enabled/default ] && had_default=1
  run $SUDO ln -sf "$site" /etc/nginx/sites-enabled/caat-oj
  run $SUDO rm -f /etc/nginx/sites-enabled/default
  if [ "$dry" -eq 1 ] || $SUDO nginx -t 2>/dev/null; then
    run $SUDO systemctl reload nginx
  else
    # Put things back as they were: a broken config would stop every site on reload.
    $SUDO rm -f /etc/nginx/sites-enabled/caat-oj
    [ "$had_default" -eq 0 ] || $SUDO ln -sf /etc/nginx/sites-available/default /etc/nginx/sites-enabled/default
    $SUDO nginx -t || true
    die "Nginx 設定有錯（上面是 nginx -t 的訊息），已經改回原本的設定。設定檔在 ${site}"
  fi
fi

# ── Done ──────────────────────────────────────────────────────────────────────
stage=""
[ "$dry" -eq 0 ] || { info "dry-run 完成：以上步驟都沒有執行"; exit 0; }
# Installed: a later run starts over (and refuses to restore over this data). Not yet with
# the interim certificate: the run that gets the real one keeps the data.
[ -n "$interim_ip" ] || $SUDO rm -f "$data_mark"
check="（略過 Nginx，沒有檢查）"
if [ "$tls" != skip ]; then
  # Through Nginx on this host; -k: a certificate browsers don't trust yet (self-signed,
  # a school CA) is reported separately from Nginx not answering.
  code="$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$domain:443:127.0.0.1" "https://$domain/" || true)"
  if [ "$code" != 200 ]; then
    check="https://${domain} 回應 ${code:-（連不上）}：檢查 Nginx 與網站（sudo nginx -t、sudo journalctl -u caat-oj）"
  elif [ "$tls" = selfsigned ]; then
    check="https://${domain} 回應正常。憑證是自簽的：學生的瀏覽器第一次連線會警告，略過即可"
  elif [ -n "$interim_ip" ]; then
    check="網站回應正常。DNS 生效前先用 https://${interim_ip} 連線（自簽憑證，瀏覽器會警告，略過即可）。
DNS 生效後再執行一次 scripts/install.sh，換成 Let's Encrypt"
  elif curl -s -o /dev/null --resolve "$domain:443:127.0.0.1" "https://$domain/"; then
    check="https://${domain} 回應正常"
  else
    check="https://${domain} 回應正常，但這台主機不信任它的憑證（自簽或學校的 CA？）：學生的瀏覽器也可能會警告"
  fi
fi
if [ "$mode" = classroom ]; then
ui_msg "安裝完成。${check}

接下來（docs/deploy/install.md「電腦教室，一次性部署」）：
  1. 用$([ "$data" != restore ] && echo "教師帳號 ${teacher} " || echo "原本的教師帳號")登入 https://${domain}，「系統監控」三張卡都要是綠的
  2. $([ "$data" = problems ] && echo "匯入的題目要逐題「儲存並驗證」（驗證結果沒有匯出），確認參考解 AC" || echo "建一題並「儲存並驗證」，確認參考解 AC")
  3. 在課程裡用「直接建立帳號並加入」建立學生帳號（不寄信）
  4. 找一台學生電腦試連，確認略過憑證警告後登得進去
  5. 用完後匯出成績與提交：${TARGET}/scripts/export.sh"
else
ui_msg "安裝完成。${check}

接下來（docs/deploy/install.md「快速檢查」）：
  1. 用$([ "$data" != restore ] && echo "教師帳號 ${teacher} " || echo "原本的教師帳號")登入，「系統監控」三張卡都要是綠的
  2. 在「系統設定」寄一封測試信
  3. $([ "$data" = problems ] && echo "匯入的題目要逐題「儲存並驗證」（驗證結果沒有匯出），確認參考解 AC" || echo "建一題並「儲存並驗證」，確認參考解 AC")
  4. 用一個學生帳號走完邀請、收信、測試、提交
  5. 設定每天備份（docs/deploy/operations.md「每天備份」）

之後更新：sudo -u ${OJ} git -C ${TARGET} pull，再 ${TARGET}/scripts/deploy.sh"
fi
info "完成"
