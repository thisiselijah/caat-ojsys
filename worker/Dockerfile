# The judge worker. Build context: worker/ (see the `worker` service in compose.yaml).
FROM rust:1.89-slim-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
# Dependencies first, so that editing src/ doesn't rebuild them.
RUN mkdir src && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -rf src
COPY src ./src
RUN touch src/main.rs && cargo build --release --locked

FROM debian:trixie-slim
COPY --from=build /src/target/release/caat-worker /usr/local/bin/caat-worker
USER 65532:65532
ENTRYPOINT ["/usr/local/bin/caat-worker"]
