#!/bin/sh
# GET /cgi-bin/health: 200 when TeX is there. For the site's 系統監控.
if kpsewhich tikz.sty > /dev/null 2>&1; then
  printf 'Status: 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\n\r\nok\n'
else
  printf 'Status: 500 Internal Server Error\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\n\r\nTeX not found\n'
fi
