// Shared fixtures for the end-to-end tests. Everything that is written lives in
// resources created here: a throwaway PostgreSQL container and temp directories.
// The development database is never contacted. go-judge is shared (stateless).
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WEB = path.join(ROOT, "web");
export const webRequire = createRequire(path.join(WEB, "package.json"));
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const GO_JUDGE = process.env.E2E_GO_JUDGE_URL ?? "http://127.0.0.1:5050";

const cleanups = new Set();
export function onExit(fn) {
  cleanups.add(fn);
  return () => {
    if (cleanups.delete(fn)) fn();
  };
}
process.on("exit", () => {
  for (const fn of cleanups) {
    try {
      fn();
    } catch {}
  }
});
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(130));

export async function until(what, fn, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${what}`);
    await sleep(200);
  }
}

export function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "caat-e2e-"));
  return { dir, remove: onExit(() => fs.rmSync(dir, { recursive: true, force: true })) };
}

export async function freePort() {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A migrated, empty database in its own container. */
/** `upTo`: only the migrations up to that index (0 is the baseline); `migrateAll()` applies the rest. */
export async function startDatabase({ upTo } = {}) {
  const docker = (...args) => execFileSync("docker", args).toString().trim();
  const id = docker(
    "run", "-d", "--rm", "--label", "caat.e2e=1",
    "-e", "POSTGRES_USER=test", "-e", "POSTGRES_PASSWORD=test", "-e", "POSTGRES_DB=test",
    "--tmpfs", "/var/lib/postgresql/data", "-p", "127.0.0.1::5432", "postgres:17",
  );
  const remove = onExit(() => execFileSync("docker", ["rm", "-f", "-v", id], { stdio: "ignore" }));
  const url = `postgres://test:test@127.0.0.1:${docker("port", id, "5432").split(":").pop()}/test`;

  const { Pool } = webRequire("pg");
  const pool = new Pool({ connectionString: url });
  pool.on("error", () => {}); // tests terminate connections on purpose
  await until("test database", () => pool.query("select 1").then(() => true, () => false), 60_000);
  const { drizzle } = webRequire("drizzle-orm/node-postgres");
  const { migrate } = webRequire("drizzle-orm/node-postgres/migrator");
  const migrations = path.join(WEB, "drizzle");
  const migrateAll = () => migrate(drizzle(pool), { migrationsFolder: migrations });
  if (upTo === undefined) await migrateAll();
  else {
    const part = tempDir();
    fs.cpSync(migrations, part.dir, { recursive: true });
    const file = path.join(part.dir, "meta/_journal.json");
    const journal = JSON.parse(fs.readFileSync(file, "utf8"));
    journal.entries = journal.entries.filter((e) => e.idx <= upTo);
    fs.writeFileSync(file, JSON.stringify(journal));
    await migrate(drizzle(pool), { migrationsFolder: part.dir });
    part.remove();
  }

  const rows = async (sql, params) => (await pool.query(sql, params)).rows;
  return {
    url,
    rows,
    migrateAll,
    one: async (sql, params) => (await rows(sql, params))[0],
    async close() {
      await pool.end();
      remove();
    },
  };
}

/**
 * go-judge behind a proxy that can misbehave.
 * `fault({kind, code, body})` returns undefined (pass through), "hang", "drop",
 * {status, json} (answer that) or {delay} (pass through, later).
 * kind: "health" | "compile" | "case" | "delete".
 */
export async function startProxy() {
  const port = await freePort();
  const sockets = new Set();
  const proxy = { url: `http://127.0.0.1:${port}`, fault: () => undefined, seen: [], cached: new Set() };

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    try {
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : null;
      // A function problem's build is two commands: `cat` piping the driver into g++.
      const cmd = body?.cmd?.at(-1);
      const kind = !cmd ? "delete" : cmd.args[0] === "main" ? "case" : cmd.args.includes("--version") ? "health" : "compile";
      const request = { kind, code: cmd?.copyIn?.["main.cpp"]?.content ?? cmd?.copyIn?.["solution.cpp"]?.content ?? "", body };
      proxy.seen.push(request);

      const fault = proxy.fault(request);
      if (fault === "hang") return;
      if (fault === "drop") return req.socket.destroy();
      if (fault?.status) {
        res.writeHead(fault.status, { "content-type": "application/json" });
        return res.end(JSON.stringify(fault.json));
      }
      if (fault?.delay) {
        await sleep(fault.delay);
        if (res.destroyed) return;
      }
      const upstream = await fetch(GO_JUDGE + req.url, {
        method: req.method,
        headers: { "content-type": "application/json" },
        body: raw || undefined,
      });
      const text = await upstream.text();
      if (kind === "compile" && upstream.ok) {
        for (const r of JSON.parse(text)) for (const id of Object.values(r.fileIds ?? {})) proxy.cached.add(id);
      }
      if (kind === "delete" && upstream.ok) proxy.cached.delete(req.url.split("/").pop());
      res.writeHead(upstream.status, { "content-type": "application/json" });
      res.end(text);
    } catch {
      res.destroy();
    }
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  proxy.up = () => new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  proxy.down = () =>
    new Promise((resolve) => {
      server.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    });
  proxy.reset = async () => {
    proxy.fault = () => undefined;
    proxy.seen = [];
    if (!server.listening) await proxy.up();
  };
  proxy.count = (kind) => proxy.seen.filter((r) => r.kind === kind).length;
  await proxy.up();
  return proxy;
}

/**
 * PostgreSQL behind a TCP proxy that can fail: `cut()` drops every connection and
 * refuses new ones (the database stopped); `hang()` holds all traffic, in both
 * directions, without closing anything (the database paused); `heal()` lets it
 * through again, the held traffic first.
 */
export async function startDbProxy(databaseUrl) {
  const target = new URL(databaseUrl);
  const port = await freePort();
  const url = new URL(databaseUrl);
  url.port = String(port);
  const pairs = new Set();
  const proxy = { url: url.toString(), state: "up" };

  const server = net.createServer((client) => {
    if (proxy.state === "down") return client.destroy();
    const upstream = net.connect(Number(target.port), target.hostname);
    const pair = { client, upstream, held: [] };
    pairs.add(pair);
    const close = () => {
      client.destroy();
      upstream.destroy();
      pairs.delete(pair);
    };
    for (const [from, to] of [[client, upstream], [upstream, client]]) {
      from.on("data", (data) => (proxy.state === "hang" ? pair.held.push([to, data]) : to.write(data)));
      from.on("error", close);
      from.on("close", close);
    }
  });
  proxy.cut = () => {
    proxy.state = "down";
    for (const pair of pairs) {
      pair.client.destroy();
      pair.upstream.destroy();
    }
    pairs.clear();
  };
  proxy.hang = () => {
    proxy.state = "hang";
  };
  proxy.heal = () => {
    proxy.state = "up";
    for (const pair of pairs) for (const [to, data] of pair.held.splice(0)) to.write(data);
  };
  proxy.down = () =>
    new Promise((resolve) => {
      proxy.cut();
      server.close(() => resolve());
    });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  return proxy;
}

export function buildWorker() {
  execFileSync("cargo", ["build", "--locked"], { cwd: path.join(ROOT, "worker"), stdio: "inherit" });
}

export function startWorker({ databaseUrl, goJudgeUrl, concurrency = 2, cwd, env = {} }) {
  // cwd outside the repo, so worker/.env (the development database) is not loaded.
  const child = spawn(path.join(ROOT, "worker/target/debug/caat-worker"), [], {
    cwd,
    env: {
      PATH: process.env.PATH,
      DATABASE_URL: databaseUrl,
      GO_JUDGE_URL: goJudgeUrl,
      WORKER_CONCURRENCY: String(concurrency),
      RUST_LOG: "info",
      NO_COLOR: "1",
      ...env,
    },
  });
  const worker = { child, log: "" };
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (worker.log += d));
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  const forget = onExit(() => child.kill("SIGKILL"));
  worker.ready = () =>
    until("worker start", () => {
      if (child.exitCode !== null) throw new Error(worker.log);
      return worker.log.includes("judge worker started");
    });
  worker.stop = async (signal = "SIGTERM") => {
    child.kill(signal);
    const result = await exited;
    forget();
    return result;
  };
  return worker;
}

/** A production build of a copy of web/ in `dir`, running. A running `next dev` is untouched. */
export async function startWeb(dir, extraEnv) {
  const app = path.join(dir, "web");
  fs.cpSync(WEB, app, {
    recursive: true,
    verbatimSymlinks: true,
    mode: fs.constants.COPYFILE_FICLONE,
    filter: (src) => {
      const rel = path.relative(WEB, src);
      const top = rel.split(path.sep)[0];
      // Nor the offline C/C++ reference (npm run cppreference): 350 MB the tests don't read.
      if (rel === path.join("public", "cppreference") || rel.startsWith(path.join("public", "cppreference."))) return false;
      return top !== ".next" && !top.startsWith(".env") && top !== "tsconfig.tsbuildinfo";
    },
  });
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  const env = { ...process.env, NODE_ENV: "production", APP_URL: url, ...extraEnv };
  delete env.NODE_TEST_CONTEXT;
  execFileSync("npm", ["run", "build"], { cwd: app, env, stdio: ["ignore", "ignore", "inherit"] });
  const manifest = JSON.parse(fs.readFileSync(path.join(app, ".next/server/server-reference-manifest.json"), "utf8"));
  const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "127.0.0.1", "-p", String(port)], { cwd: app, env, stdio: "ignore" });
  const stop = onExit(() => server.kill());
  await until("web server", () => fetch(url).then((r) => r.ok, () => false), 60_000);
  return { url, stop, actions: Object.entries(manifest.node).map(([id, v]) => ({ id, name: v.exportedName })) };
}
