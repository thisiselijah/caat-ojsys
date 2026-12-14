// TikZ figures in the Markdown (web/src/lib/tikz.ts): saved only if TeX can draw them,
// served to whoever is signed in, drawn again when the cache is lost; previews for staff
// only. Needs the tikz container of the dev stack (docker compose up -d tikz), reached
// through a proxy that can go down. Builds a copy of web/, like dashboard.test.mjs.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { startDatabase, startWeb, tempDir, webRequire } from "./harness.mjs";

const { encodeReply } = webRequire("next/dist/compiled/react-server-dom-turbopack/client.node");
const { SignJWT } = webRequire("jose");
const secret = randomBytes(32).toString("hex");
const TIKZ = { host: "127.0.0.1", port: Number(process.env.TIKZ_PORT || 5070) };

let db, web, tmp, cache, renderer, teacher, student;
let serial = 0;

/** The tikz container, behind a proxy: `down()` cuts every connection and refuses new ones. */
async function tikzProxy() {
  const sockets = new Set();
  const state = { isDown: false };
  const server = net.createServer((client) => {
    if (state.isDown) return client.destroy();
    const upstream = net.connect(TIKZ.port, TIKZ.host);
    for (const s of [client, upstream]) {
      sockets.add(s);
      s.on("close", () => sockets.delete(s));
      s.on("error", () => {
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.url = `http://127.0.0.1:${server.address().port}`;
  state.down = () => {
    state.isDown = true;
    for (const s of sockets) s.destroy();
  };
  state.up = () => (state.isDown = false);
  state.close = () => {
    state.down();
    server.close();
  };
  return state;
}

before(async () => {
  const health = await fetch(`http://${TIKZ.host}:${TIKZ.port}/cgi-bin/health`).then((r) => r.ok, () => false);
  assert.ok(health, `no tikz container at ${TIKZ.host}:${TIKZ.port}: docker compose up -d --build tikz`);
  db = await startDatabase();
  renderer = await tikzProxy();
  tmp = tempDir();
  cache = path.join(tmp.dir, "tikz-cache");
  web = await startWeb(tmp.dir, {
    DATABASE_URL: db.url,
    SESSION_SECRET: secret,
    TIKZ_URL: renderer.url,
    TIKZ_CACHE_DIR: cache,
  });
  teacher = await user("teacher");
  student = await user("student");
});

after(async () => {
  web?.stop();
  renderer?.close();
  await db?.close();
  tmp?.remove();
});

async function user(identity) {
  const account = `${identity === "student" ? "S" : identity}${10000 + serial++}`;
  const { id } = await db.one("insert into users (account, password, identity) values ($1, 'x', $2) returning id", [account, identity]);
  const token = await new SignJWT({ userId: id }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(secret));
  return { id, cookie: `session=${token}` };
}

const form = (fields) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

/** Calls a Server Action like the browser does: its result, or where it redirected. */
async function act(who, url, name, args) {
  const entry = web.actions.find((a) => a.name === name);
  assert.ok(entry, `no action ${name}`);
  const res = await fetch(web.url + url, {
    method: "POST",
    body: await encodeReply(args),
    redirect: "manual",
    headers: { "Next-Action": entry.id, Accept: "text/x-component", Origin: web.url, Cookie: who?.cookie ?? "" },
  });
  const text = await res.text();
  assert.ok(res.status < 400, `${name}: ${res.status} ${text.slice(0, 300)}`);
  const location = res.headers.get("x-action-redirect")?.split(";")[0] ?? null;
  const line = location === null && text.split("\n").find((l) => l.startsWith("1:"));
  return { value: line ? JSON.parse(line.slice(2)) : undefined, location };
}

/** As web/src/lib/tikz-id.ts. */
const figureId = (code) => createHash("sha256").update(`tikz 1\n${code.replace(/\s+$/, "")}`).digest("hex");
const block = (code) => `前言\n\n\`\`\`tikz\n${code}\n\`\`\`\n\n後記`;
const cached = (code) => fs.existsSync(path.join(cache, `${figureId(code)}.svg`));
const getFigure = (who, code) => fetch(`${web.url}/tikz/${figureId(code)}.svg`, { headers: { Cookie: who?.cookie ?? "" } });

const problems = async () => Number((await db.one("select count(*) as n from problems")).n);
const createProblem = (description, title = `t${serial++}`) =>
  act(teacher, "/dashboard/problems/new", "createProblem", [
    undefined,
    form({ title, description, timeLimitMs: "1000", memoryLimitMb: "256" }),
  ]);

describe("saving Markdown with figures", () => {
  test("a figure TeX draws: saved, served to students, drawn again when the cache is lost", async () => {
    const code = "\\draw[->] (0,0) -- (1,1) node[right] {$x^2$};";
    const res = await createProblem(block(code));
    assert.match(res.location ?? "", /^\/dashboard\/problems\/\d+$/, JSON.stringify(res.value));
    assert.ok(cached(code), "drawn when saved");

    const svg = await getFigure(student, code);
    assert.equal(svg.status, 200);
    assert.equal(svg.headers.get("content-type"), "image/svg+xml");
    assert.match(svg.headers.get("content-security-policy") ?? "", /sandbox/);
    assert.match(svg.headers.get("cache-control") ?? "", /immutable/);
    assert.match(await svg.text(), /^<\?xml[\s\S]*<svg[\s\S]*<path/);

    const dark = await fetch(`${web.url}/tikz/${figureId(code)}-dark.svg`, { headers: { Cookie: student.cookie } });
    assert.equal(dark.status, 200);
    const darkText = await dark.text();
    assert.match(darkText, /^<\?xml[\s\S]*<svg fill='#e6e6e6'/, "black turned light");
    assert.doesNotMatch(darkText, /(fill|stroke)='#000'/);

    assert.equal((await getFigure(null, code)).status, 401, "signed out");
    fs.rmSync(path.join(cache, `${figureId(code)}.svg`));
    assert.equal((await getFigure(student, code)).status, 200, "drawn again from the saved statement");
    assert.ok(cached(code));
  });

  test("one TeX can't draw: not saved, and the form says which line and why", async () => {
    const before = await problems();
    const bad = await createProblem(block("\\draw (0,0) -- (1,1);\n\\draw (0,0) -- \\nope;"));
    assert.equal(bad.value?.status, "error");
    assert.equal(bad.value?.field, "description");
    assert.match(bad.value?.message, /TikZ 圖畫不出來：第 2 行：Undefined control sequence/);

    const chinese = await createProblem(block("\\node {中文};"));
    assert.match(chinese.value?.message, /中文請寫在圖外/);

    const two = await createProblem(`${block("\\draw (0,0) -- (1,0);")}\n\n${block("\\draw (0,0) -- \\nope;")}`);
    assert.match(two.value?.message, /^第 2 張 TikZ 圖畫不出來/);

    const script = await createProblem(block("\\node {x};\n\\special{dvisvgm:raw <script>alert(1)</script>}"));
    assert.match(script.value?.message, /不能有 script/);
    assert.equal(await problems(), before);
  });

  test("the workbench and announcements check them too", async () => {
    const res = await createProblem("");
    const problem = Number(res.location.split("/").pop());
    const saved = await act(teacher, `/dashboard/problems/${problem}`, "saveWorkbench", [
      problem,
      { description: { from: "", to: block("\\draw \\nope;") } },
      false,
    ]);
    assert.equal(saved.value?.ok, false);
    assert.match(saved.value?.error, /Undefined control sequence/);
    assert.equal((await db.one("select description from problems where id = $1", [problem])).description, "");

    const announced = await act(teacher, "/dashboard/announcements", "createAnnouncement", [
      undefined,
      form({ title: "圖", body: block("\\draw \\nope;"), startsAt: "", endsAt: "" }),
    ]);
    assert.equal(announced.value?.status, "error");
    assert.match(announced.value?.message, /Undefined control sequence/);
  });

  test("the renderer down: Markdown with figures isn't saved, Markdown without is", async () => {
    renderer.down();
    try {
      const code = `\\draw (0,0) circle (${serial}pt);`;
      const res = await createProblem(block(code));
      assert.match(res.value?.message, /沒有回應/);
      assert.match((await createProblem("沒有圖")).location ?? "", /^\/dashboard\/problems\/\d+$/);
    } finally {
      renderer.up();
    }
  });
});

describe("previews and who may have TeX run", () => {
  test("staff have any figure drawn; students only one that is saved", async () => {
    const mine = `\\draw (0,0) rectangle (${serial++}pt, 1pt);`;
    assert.deepEqual((await act(teacher, "/dashboard/problems/new", "prepareTikz", [mine])).value, { ok: true });
    assert.ok(cached(mine));

    const theirs = `\\draw (0,0) rectangle (${serial++}pt, 2pt);`;
    assert.match((await act(student, "/", "prepareTikz", [theirs])).value?.error, /無法顯示/);
    assert.ok(!cached(theirs));
    assert.equal((await getFigure(student, theirs)).status, 404, "unsaved and not drawn");

    const error = await act(teacher, "/dashboard/problems/new", "prepareTikz", ["\\draw \\nope;"]);
    assert.match(error.value?.error, /第 1 行：Undefined control sequence/);
  });

  test("addresses that aren't a figure's", async () => {
    for (const name of ["x.svg", `${"0".repeat(64)}.png`, `${"0".repeat(64)}.svg`, "..%2f..%2fpackage.json"]) {
      assert.equal((await fetch(`${web.url}/tikz/${name}`, { headers: { Cookie: student.cookie } })).status, 404, name);
    }
  });
});
