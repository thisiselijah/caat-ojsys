# go-judge sandbox with the toolchains students submit in:
#   C11 / C++17   GCC from Debian trixie (gcc / g++, 14.x)
#   Python 3.12   the official python image (trixie ships 3.13), in /usr/local
# Keep worker/src/judge.rs and web/src/lib/sample-test.ts in step with this.
#
# The official go-judge image ships only its binary; programs run with the
# container's /usr, /lib … mounted read-only (see mount.yaml), so the compilers
# and the interpreter have to be installed here. /usr/local is under /usr.
FROM criyle/go-judge:v1.14.1 AS go-judge

FROM python:3.12-slim-trixie
RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ libc6-dev \
    && rm -rf /var/lib/apt/lists/*
# bits/stdc++.h precompiled (about 130 MB): reading it is most of a small program's
# compile time. GCC takes the .gch next to the header by itself, and only when that gives
# the same program: with the flags of worker/src/judge.rs (keep them the same here), as
# the first include, without a #pragma or a macro before it that would change it.
RUN header=$(echo '#include <bits/stdc++.h>' | g++ -x c++ -M - | tr ' ' '\n' | grep '/bits/stdc++\.h$') \
    && g++ -std=gnu++17 -O2 -DONLINE_JUDGE -x c++-header "$header" -o "$header.gch"
COPY --from=go-judge /opt/go-judge /opt/mount.yaml /opt/
COPY go-judge-seccomp.yaml /opt/seccomp.yaml
WORKDIR /opt
EXPOSE 5050
# Listen on all interfaces inside the container; compose only publishes it on 127.0.0.1.
# Cached files (compiled programs) expire after 3 h, so a worker that dies
# mid-judge can't leak them. The longest legitimate judge is about 50 min
# (100 test cases × 31 s wall clock), plus waiting in go-judge's queue.
#
# -parallelism: programs run at once, for the worker's submissions and the site's 測試
# alike; the rest wait in go-judge's queue. JUDGE_PARALLELISM, or else one less than
# the CPUs (the site and the database need one), at most one per GB of memory beyond
# the first (a compile may take 1 GB), at least 1. Never 0: go-judge then runs nothing.
ENTRYPOINT ["/bin/sh", "-c", "\
  cpus=$(nproc); mem=$(awk '/^MemTotal:/ { print int($2 / 1048576) }' /proc/meminfo); \
  n=$((cpus - 1)); [ $n -le $((mem - 1)) ] || n=$((mem - 1)); [ $n -ge 1 ] || n=1; \
  exec /opt/go-judge -http-addr=0.0.0.0:5050 -seccomp-conf=/opt/seccomp.yaml -file-timeout=3h -parallelism=${JUDGE_PARALLELISM:-$n}"]
