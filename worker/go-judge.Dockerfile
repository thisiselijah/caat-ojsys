# go-judge sandbox with the C++ toolchain.
# The official image ships only the go-judge binary; programs run with the
# container's /usr, /lib … mounted read-only (see mount.yaml), so the
# compiler has to be installed here.
FROM criyle/go-judge:v1.14.1 AS go-judge

FROM debian:trixie-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends g++ \
    && rm -rf /var/lib/apt/lists/*
COPY --from=go-judge /opt/go-judge /opt/mount.yaml /opt/
WORKDIR /opt
EXPOSE 5050
# Listen on all interfaces inside the container; compose only publishes it on 127.0.0.1.
# Cached files (compiled programs) expire after 3 h, so a worker that dies
# mid-judge can't leak them. The longest legitimate judge is about 50 min
# (100 test cases × 31 s wall clock), plus waiting in go-judge's queue.
ENTRYPOINT ["/opt/go-judge", "-http-addr=0.0.0.0:5050", "-file-timeout=3h"]
