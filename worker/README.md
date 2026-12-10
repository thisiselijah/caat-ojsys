# CAAT OJ — 評測 worker（Rust）

從 PostgreSQL 的 `submissions` 表取出提交，在 [go-judge](https://github.com/criyle/go-judge) 沙箱裡編譯、執行、比對輸出，再把結果寫回。

```bash
docker compose up -d --build worker   # repo 根目錄
docker compose logs -f worker

# 直接用 cargo 開發（先停掉容器裡的 worker）
docker compose stop worker
cp .env.example .env && cargo run
cargo test && cargo clippy --all-targets
```

語言與編譯指令、判定規則、容錯、函式題、環境變數：見 [`docs/dev/worker.md`](../docs/dev/worker.md)。
