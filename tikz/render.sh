#!/bin/sh
# POST /cgi-bin/render, the body a TikZ figure in UTF-8: what is inside a ```tikz block
# of the site's Markdown. Replies
#   200 image/svg+xml          the figure, its letters as paths (no fonts to load)
#   422 text/plain             why TeX couldn't draw it; line numbers count in the body
#   405 / 411 / 413 / 503      not POST / no length / too long / all slots busy
# The body goes into preamble.tex's document: a tikzpicture or tikzcd as it is, anything
# else inside \begin{tikzpicture} … \end{tikzpicture}.
#
# TeX runs without shell escape, under a time, memory and file-size limit, in a
# directory of its own that is removed afterwards. Who may send what is the site's
# business (web/src/lib/tikz.ts): it renders for staff, and figures that are saved.
set -u
MAX_BYTES=65536
SLOTS=${TIKZ_SLOTS:-2}
LIMIT_SECONDS=${TIKZ_TIMEOUT:-20}

reply() { printf 'Status: %s\r\nContent-Type: %s\r\nCache-Control: no-store\r\n\r\n' "$1" "$2"; }
fail() { reply "$1" "text/plain; charset=utf-8"; printf '%s\n' "$2"; exit 0; }

[ "${REQUEST_METHOD:-}" = POST ] || fail "405 Method Not Allowed" "POST only"
len=${CONTENT_LENGTH:-}
case $len in '' | *[!0-9]*) fail "411 Length Required" "Content-Length is required" ;; esac
[ "$len" -le "$MAX_BYTES" ] || fail "413 Payload Too Large" "at most $MAX_BYTES bytes"

# One of SLOTS at a time (a run takes a CPU); the rest are told to come back. A slot is
# a directory (mkdir either makes it or fails), holding its owner's PID: one whose owner
# was killed before it could remove it is taken over.
i=1
lock=""
while [ "$i" -le "$SLOTS" ]; do
  if mkdir "/tmp/slot.$i" 2> /dev/null; then
    lock=/tmp/slot.$i
    echo $$ > "$lock/pid"
    break
  fi
  owner=$(cat "/tmp/slot.$i/pid" 2> /dev/null)
  if [ -n "$owner" ] && ! kill -0 "$owner" 2> /dev/null; then
    rm -rf "/tmp/slot.$i"
    continue
  fi
  i=$((i + 1))
done
[ -n "$lock" ] || fail "503 Service Unavailable" "busy"

dir=""
trap 'rm -rf "$lock" ${dir:+"$dir"}' EXIT
dir=$(mktemp -d /tmp/fig.XXXXXX) || fail "500 Internal Server Error" "mktemp failed"
cd "$dir" || exit 1
head -c "$len" > body.tex

cp /etc/tikz/preamble.tex fig.tex
offset=$(wc -l < /etc/tikz/preamble.tex)
wrap=1
grep -qF -e '\begin{tikzpicture}' -e '\begin{tikzcd}' body.tex && wrap=0
if [ "$wrap" -eq 1 ]; then echo '\begin{tikzpicture}' >> fig.tex; offset=$((offset + 1)); fi
cat body.tex >> fig.tex
echo >> fig.tex
[ "$wrap" -eq 1 ] && echo '\end{tikzpicture}' >> fig.tex
echo '\end{document}' >> fig.tex

ulimit -v 1048576 # KB of memory
ulimit -f 40960   # blocks of 512 bytes a file may have: 20 MB

timeout -s KILL "$LIMIT_SECONDS" latex -interaction=nonstopmode -halt-on-error -no-shell-escape \
  -file-line-error fig.tex > /dev/null 2>&1
status=$?
if [ "$status" -ne 0 ] || [ ! -s fig.dvi ]; then
  [ "$status" -eq 137 ] && fail "422 Unprocessable Entity" "timeout: TeX ran for more than $LIMIT_SECONDS seconds"
  # The first error, as "LINE: message" (LINE 0: not in the body), then TeX's context.
  msg=$(awk -v off="$offset" '
    !found && /^\.\/fig\.tex:[0-9]+: / {
      n = $0; sub(/^\.\/fig\.tex:/, "", n); sub(/:.*/, "", n)
      m = $0; sub(/^\.\/fig\.tex:[0-9]+: /, "", m)
      n -= off; if (n < 0) n = 0
      print n ": " m; found = 1; next
    }
    !found && /^[^ ]+:[0-9]+: / { m = $0; sub(/^[^ ]+:[0-9]+: /, "", m); print "0: " m; found = 1; next }
    !found && /^! / { m = $0; sub(/^! /, "", m); print "0: " m; found = 1; next }
    found && /^l\.[0-9]+/ { sub(/^l\.[0-9]+ ?/, ""); print; getline; print; exit }
  ' fig.log 2>/dev/null)
  [ -n "$msg" ] || msg="0: $(tail -n 5 fig.log 2>/dev/null)"
  fail "422 Unprocessable Entity" "$msg"
fi

timeout -s KILL 10 dvisvgm --no-fonts --exact-bbox --bbox=2pt --optimize --precision=3 \
  --verbosity=1 --stdout fig.dvi > fig.svg 2> dvisvgm.err
if [ $? -ne 0 ] || [ ! -s fig.svg ]; then
  fail "422 Unprocessable Entity" "0: dvisvgm: $(head -c 500 dvisvgm.err)"
fi
reply "200 OK" "image/svg+xml"
cat fig.svg
