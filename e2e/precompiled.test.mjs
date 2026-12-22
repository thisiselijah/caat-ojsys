// bits/stdc++.h precompiled (worker/go-judge.Dockerfile) may change how long compiling
// takes and nothing else: the program must come out the same without it, or a student's
// time would depend on how they include it.
import assert from "node:assert/strict";
import { test } from "node:test";

const GO_JUDGE = process.env.E2E_GO_JUDGE_URL ?? "http://127.0.0.1:5050";
const GXX = ["/usr/bin/g++", "-std=gnu++17", "-O2", "-DONLINE_JUDGE", "-H", "-S", "-o", "/dev/stdout"]; // as worker/src/judge.rs

/** `taken`: g++ -H names the precompiled header. */
async function build(args, code) {
  const collector = (name) => ({ name, max: 8 << 20, pipe: true });
  const res = await fetch(`${GO_JUDGE}/run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cmd: [{
        args: [...GXX, ...args, "main.cpp"],
        env: ["PATH=/usr/local/bin:/usr/bin:/bin"],
        files: [{ content: "" }, collector("stdout"), collector("stderr")],
        cpuLimit: 20e9, clockLimit: 60e9, memoryLimit: 1 << 30, stackLimit: 256 << 20, procLimit: 50,
        copyIn: { "main.cpp": { content: code }, "prelude.h": { content: "using namespace std;\n" } },
        copyOut: ["stdout", "stderr"],
      }],
    }),
    signal: AbortSignal.timeout(90_000),
  });
  const [r] = await res.json();
  assert.equal(r.exitStatus, 0, r.files?.stderr?.slice(0, 500));
  return { taken: /^! \S*stdc\+\+\.h\.gch$/m.test(r.files.stderr), assembly: r.files.stdout };
}

const BODY = `int main(){ std::vector<int> v; int x; while (std::cin >> x) v.push_back(x);
  long long s = 0; for (size_t i = 0; i < v.size(); i++) s += v[i] * (long long)v[i];
  std::sort(v.begin(), v.end()); std::map<int, std::string> m; for (int i : v) m[i] = std::to_string(i);
  for (auto& [k, t] : m) std::cout << t; std::cout << s; }\n`;
const HEADER = "#include <bits/stdc++.h>\n";
const PRAGMA = '#pragma GCC optimize("O3,unroll-loops")\n';

for (const [name, before, after, taken] of [
  ["the first include", "", "", true],
  ["a comment and a macro of their own first", "// hello\n#define MAXN 1000\n", "", true],
  ["a pragma after it", "", PRAGMA, true],
  ["a pragma before it", PRAGMA, "", false],
  ["a macro the library looks at", "#define _GLIBCXX_DEBUG\n", "", false],
  ["another header first", "#include <iostream>\n", "", false],
]) {
  test(`${name}: ${taken ? "used, the same program" : "not used"}`, async () => {
    const code = before + HEADER + after + BODY;
    const now = await build([], code);
    assert.equal(now.taken, taken);
    if (!taken) return; // compiled as ever
    // Another header before it is enough for GCC to leave the precompiled one.
    const without = await build(["-include", "cstddef"], code);
    assert.equal(without.taken, false);
    assert.equal(now.assembly, without.assembly);
  });
}

test("function problems, as the worker builds them: used, the same program", async () => {
  const [now, without] = await Promise.all([
    build(["-include", "bits/stdc++.h", "-include", "prelude.h"], BODY),
    build([], HEADER.replace("#", "#include <cstddef>\n#") + "using namespace std;\n" + BODY),
  ]);
  assert.ok(now.taken, "precompiled header missing or refused: compiling is three times slower (are the flags those of go-judge.Dockerfile?)");
  assert.equal(without.taken, false);
  assert.equal(now.assembly, without.assembly);
});
