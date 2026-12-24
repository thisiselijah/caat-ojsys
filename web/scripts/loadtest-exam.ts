// The exam that scripts/loadtest.ts gives: four problems of medium difficulty, with test
// data as large as a real one's, and what students send for them. Each program is known to
// get the verdict of its kind (EXPECTED), so the load test also sees whether a busy server
// still judges right.

export type Kind = "ok" | "wa" | "slow" | "re" | "ce";
export type Program = { kind: Kind; language: "c" | "cpp" | "python"; code: string };
export type ExamProblem = {
  title: string;
  description: string;
  timeLimitMs: number;
  /** The first two are the samples. */
  cases: { input: string; output: string }[];
  programs: Program[];
};

export const EXPECTED: Record<Kind, string> = { ok: "AC", wa: "WA", slow: "TLE", re: "RE", ce: "CE" };

/** The same data every time, so that runs compare. */
function random(seed: number) {
  return (below: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below);
  };
}
const times = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));

const HEAD = "#include <bits/stdc++.h>\nusing namespace std;\n";
const BROKEN: Program[] = [
  { kind: "re", language: "cpp", code: `${HEAD}int main() {\n  vector<int> a(10);\n  int n = 0;\n  cin >> n;\n  cout << a.at(n + 1000) << "\\n";\n}\n` },
  { kind: "ce", language: "cpp", code: `${HEAD}int main() {\n  int n\n  cin >> n;\n  cout << n << endl;\n}\n` },
];

function inversions(): ExamProblem {
  const next = random(1);
  const solve = (a: number[]) => {
    const rank = new Map([...new Set(a)].sort((x, y) => x - y).map((v, i) => [v, i + 1]));
    const tree = new Array<number>(rank.size + 1).fill(0);
    let count = 0;
    for (let i = 0; i < a.length; i++) {
      const r = rank.get(a[i])!;
      let before = 0; // of the ones before it, those not larger
      for (let k = r; k > 0; k -= k & -k) before += tree[k];
      count += i - before;
      for (let k = r; k <= rank.size; k += k & -k) tree[k]++;
    }
    return count;
  };
  return {
    title: "逆序對",
    description: "給 $n$ 個整數，求有幾對 $i < j$ 滿足 $a_i > a_j$。\n\n輸入：第一行 $n$（$n \\le 100000$），第二行 $n$ 個整數。\n\n輸出：逆序對的數量。",
    timeLimitMs: 2000,
    cases: [5, 8, 100, 1000, 5000, 100_000, 100_000, 100_000, 100_000, 100_000].map((n) => {
      const a = times(n, () => next(1_000_000_000));
      return { input: `${n}\n${a.join(" ")}\n`, output: `${solve(a)}\n` };
    }),
    programs: [
      { kind: "ok", language: "cpp", code: `${HEAD}long long sortCount(vector<int>& a, int l, int r) {\n  if (r - l < 2) return 0;\n  int m = (l + r) / 2;\n  long long c = sortCount(a, l, m) + sortCount(a, m, r);\n  vector<int> b;\n  int i = l, j = m;\n  while (i < m || j < r) {\n    if (j == r || (i < m && a[i] <= a[j])) b.push_back(a[i++]);\n    else { c += m - i; b.push_back(a[j++]); }\n  }\n  copy(b.begin(), b.end(), a.begin() + l);\n  return c;\n}\nint main() {\n  int n;\n  cin >> n;\n  vector<int> a(n);\n  for (int& x : a) cin >> x;\n  cout << sortCount(a, 0, n) << "\\n";\n}\n` },
      { kind: "ok", language: "python", code: "import sys\n\ndef count(a):\n    if len(a) < 2:\n        return a, 0\n    m = len(a) // 2\n    x, p = count(a[:m])\n    y, q = count(a[m:])\n    c, i, out = p + q, 0, []\n    for v in y:\n        while i < len(x) and x[i] <= v:\n            out.append(x[i])\n            i += 1\n        c += len(x) - i\n        out.append(v)\n    return out + x[i:], c\n\ndata = list(map(int, sys.stdin.read().split()))\nprint(count(data[1:])[1])\n" },
      // An int overflows on the large ones.
      { kind: "wa", language: "cpp", code: `${HEAD}int main() {\n  int n;\n  cin >> n;\n  vector<int> a(n), s, t(n + 1);\n  for (int& x : a) cin >> x;\n  s = a;\n  sort(s.begin(), s.end());\n  unsigned count = 0;\n  for (int i = 0; i < n; i++) {\n    int r = upper_bound(s.begin(), s.end(), a[i]) - s.begin(), c = 0;\n    for (int k = r; k; k -= k & -k) c += t[k];\n    count += i - c;\n    for (int k = r; k <= n; k += k & -k) t[k]++;\n  }\n  cout << (int)count << "\\n";\n}\n` },
      { kind: "slow", language: "cpp", code: `${HEAD}int main() {\n  int n;\n  cin >> n;\n  vector<int> a(n);\n  for (int& x : a) cin >> x;\n  long long c = 0;\n  for (int i = 0; i < n; i++)\n    for (int j = 0; j + 1 < n; j++)\n      if (a[j] > a[j + 1]) { swap(a[j], a[j + 1]); c++; }\n  cout << c << "\\n";\n}\n` },
      ...BROKEN,
    ],
  };
}

function shortestPath(): ExamProblem {
  const next = random(2);
  type Edge = [number, number, number];
  const solve = (n: number, edges: Edge[]) => {
    const to: [number, number][][] = times(n + 1, () => []);
    for (const [u, v, w] of edges) {
      to[u].push([v, w]);
      to[v].push([u, w]);
    }
    const dist = new Array<number>(n + 1).fill(Infinity);
    dist[1] = 0;
    // Queue-based Bellman-Ford: another algorithm than the students'.
    let queue = [1];
    while (queue.length) {
      const later = new Set<number>();
      for (const u of queue)
        for (const [v, w] of to[u])
          if (dist[u] + w < dist[v]) {
            dist[v] = dist[u] + w;
            later.add(v);
          }
      queue = [...later];
    }
    return dist[n];
  };
  const read = `${HEAD}int main() {\n  int n, m;\n  cin >> n >> m;\n`;
  return {
    title: "最短路徑",
    description: "給 $n$ 個點、$m$ 條雙向道路，求從 1 到 $n$ 的最短距離。\n\n輸入：第一行 $n$、$m$（$n \\le 30000$，$m \\le 60000$），接著 $m$ 行 $u$、$v$、$w$。保證到得了。\n\n輸出：最短距離。",
    timeLimitMs: 2000,
    cases: ([[4, 6], [6, 9], [100, 300], [1000, 3000], [2000, 5000], ...times(5, () => [30_000, 60_000])] as [number, number][]).map(([n, m]) => {
      // Each point is joined to one before it, written the wrong way round: a solution that
      // takes the roads as one-way fails.
      const edges: Edge[] = times(m, (i) => (i < n - 1 ? [i + 2, 1 + next(i + 1), 1 + next(1000)] : [1 + next(n), 1 + next(n), 1 + next(100_000)]));
      return { input: `${n} ${m}\n${edges.map((e) => e.join(" ")).join("\n")}\n`, output: `${solve(n, edges)}\n` };
    }),
    programs: [
      { kind: "ok", language: "cpp", code: `${read}  vector<vector<pair<int, int>>> g(n + 1);\n  for (int i = 0; i < m; i++) {\n    int u, v, w;\n    cin >> u >> v >> w;\n    g[u].push_back({v, w});\n    g[v].push_back({u, w});\n  }\n  vector<long long> d(n + 1, 1e18);\n  priority_queue<pair<long long, int>, vector<pair<long long, int>>, greater<>> q;\n  q.push({d[1] = 0, 1});\n  while (!q.empty()) {\n    auto [x, u] = q.top();\n    q.pop();\n    if (x > d[u]) continue;\n    for (auto [v, w] : g[u])\n      if (x + w < d[v]) q.push({d[v] = x + w, v});\n  }\n  cout << d[n] << "\\n";\n}\n` },
      { kind: "ok", language: "python", code: "import heapq, sys\n\ndata = list(map(int, sys.stdin.buffer.read().split()))\nn, m = data[0], data[1]\ng = [[] for _ in range(n + 1)]\nfor i in range(2, 2 + 3 * m, 3):\n    u, v, w = data[i], data[i + 1], data[i + 2]\n    g[u].append((v, w))\n    g[v].append((u, w))\nd = [10**18] * (n + 1)\nd[1] = 0\nq = [(0, 1)]\nwhile q:\n    x, u = heapq.heappop(q)\n    if x > d[u]:\n        continue\n    for v, w in g[u]:\n        if x + w < d[v]:\n            d[v] = x + w\n            heapq.heappush(q, (x + w, v))\nprint(d[n])\n" },
      // Fewest roads, not the shortest.
      { kind: "wa", language: "cpp", code: `${read}  vector<vector<pair<int, int>>> g(n + 1);\n  for (int i = 0; i < m; i++) {\n    int u, v, w;\n    cin >> u >> v >> w;\n    g[u].push_back({v, w});\n  }\n  vector<long long> d(n + 1, -1);\n  queue<int> q;\n  q.push(1);\n  d[1] = 0;\n  while (!q.empty()) {\n    int u = q.front();\n    q.pop();\n    for (auto [v, w] : g[u])\n      if (d[v] < 0) { d[v] = d[u] + w; q.push(v); }\n  }\n  cout << d[n] << "\\n";\n}\n` },
      // 5 n rounds: n would do, but takes about as long as the limit on a fast machine.
      { kind: "slow", language: "cpp", code: `${read}  vector<array<int, 3>> e(m);\n  for (auto& [u, v, w] : e) cin >> u >> v >> w;\n  vector<long long> d(n + 1, 1e18);\n  d[1] = 0;\n  for (int i = 0; i < 5 * n; i++)\n    for (auto& [u, v, w] : e) {\n      d[v] = min(d[v], d[u] + w);\n      d[u] = min(d[u], d[v] + w);\n    }\n  cout << d[n] << "\\n";\n}\n` },
      ...BROKEN,
    ],
  };
}

function knapsack(): ExamProblem {
  const next = random(3);
  const solve = (limit: number, items: [number, number][]) => {
    const best = new Array<number>(limit + 1).fill(0);
    for (const [w, v] of items) for (let x = limit; x >= w; x--) best[x] = Math.max(best[x], best[x - w] + v);
    return best[limit];
  };
  return {
    title: "背包問題",
    description: "有 $n$ 件物品，各有重量 $w$ 與價值 $v$，每件最多拿一次。背包最多裝重量 $W$，求最大的總價值。\n\n輸入：第一行 $n$、$W$（$n \\le 100$，$W \\le 100000$），接著 $n$ 行 $w$、$v$。\n\n輸出：最大的總價值。",
    timeLimitMs: 1000,
    cases: ([[3, 50], [5, 100], [10, 1000], [15, 5000], ...times(6, () => [100, 100_000])] as [number, number][]).map(([n, limit]) => {
      const items = times(n, (): [number, number] => [1 + next(Math.floor(limit / 3)), 1 + next(10_000)]);
      // One small and valuable: taking it again and again is always better.
      items[0] = [1, 10_000];
      return { input: `${n} ${limit}\n${items.map((i) => i.join(" ")).join("\n")}\n`, output: `${solve(limit, items)}\n` };
    }),
    programs: [
      { kind: "ok", language: "c", code: "#include <stdio.h>\nstatic long long best[100001];\nint main(void) {\n  int n, limit;\n  scanf(\"%d %d\", &n, &limit);\n  while (n--) {\n    int w, v;\n    scanf(\"%d %d\", &w, &v);\n    for (int x = limit; x >= w; x--)\n      if (best[x - w] + v > best[x]) best[x] = best[x - w] + v;\n  }\n  printf(\"%lld\\n\", best[limit]);\n  return 0;\n}\n" },
      { kind: "ok", language: "cpp", code: `${HEAD}int main() {\n  int n, W;\n  cin >> n >> W;\n  vector<vector<long long>> f(n + 1, vector<long long>(W + 1));\n  for (int i = 1; i <= n; i++) {\n    int w, v;\n    cin >> w >> v;\n    for (int x = 0; x <= W; x++) f[i][x] = max(f[i - 1][x], x >= w ? f[i - 1][x - w] + v : 0);\n  }\n  cout << f[n][W] << "\\n";\n}\n` },
      // Takes an item more than once.
      { kind: "wa", language: "cpp", code: `${HEAD}int main() {\n  int n, W;\n  cin >> n >> W;\n  vector<long long> f(W + 1);\n  while (n--) {\n    int w, v;\n    cin >> w >> v;\n    for (int x = w; x <= W; x++) f[x] = max(f[x], f[x - w] + v);\n  }\n  cout << f[W] << "\\n";\n}\n` },
      { kind: "slow", language: "cpp", code: `${HEAD}int n, w[100], v[100];\nlong long go(int i, int left) {\n  if (i == n) return 0;\n  long long best = go(i + 1, left);\n  if (left >= w[i]) best = max(best, go(i + 1, left - w[i]) + v[i]);\n  return best;\n}\nint main() {\n  int W;\n  cin >> n >> W;\n  for (int i = 0; i < n; i++) cin >> w[i] >> v[i];\n  cout << go(0, W) << "\\n";\n}\n` },
      ...BROKEN,
    ],
  };
}

function editDistance(): ExamProblem {
  const next = random(4);
  const solve = (a: string, b: string) => {
    let row = times(b.length + 1, (j) => j);
    for (let i = 1; i <= a.length; i++) {
      const above = row;
      row = [i];
      for (let j = 1; j <= b.length; j++) row[j] = Math.min(above[j] + 1, row[j - 1] + 1, above[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    return row[b.length];
  };
  return {
    title: "編輯距離",
    description: "把字串 $a$ 改成 $b$，每一步可以插入、刪除或替換一個字元，求最少要幾步。\n\n輸入：兩行，$a$ 與 $b$，只有小寫字母，長度都不超過 2000。\n\n輸出：最少的步數。",
    timeLimitMs: 1000,
    cases: [4, 6, 7, 8, 2000, 2000, 2000, 2000, 2000, 2000].map((n) => {
      const word = (first: string) => first + times(n - 1, () => "abcd"[next(4)]).join("");
      const [a, b] = [word("x"), word("y")]; // the first letters differ: a replacement is needed
      return { input: `${a}\n${b}\n`, output: `${solve(a, b)}\n` };
    }),
    programs: [
      { kind: "ok", language: "cpp", code: `${HEAD}int main() {\n  string a, b;\n  cin >> a >> b;\n  int n = a.size(), m = b.size();\n  vector<vector<int>> f(n + 1, vector<int>(m + 1));\n  for (int i = 0; i <= n; i++)\n    for (int j = 0; j <= m; j++)\n      if (!i || !j) f[i][j] = i + j;\n      else f[i][j] = min({f[i - 1][j] + 1, f[i][j - 1] + 1, f[i - 1][j - 1] + (a[i - 1] != b[j - 1])});\n  cout << f[n][m] << "\\n";\n}\n` },
      // No replacing: a deletion and an insertion instead.
      { kind: "wa", language: "cpp", code: `${HEAD}int main() {\n  string a, b;\n  cin >> a >> b;\n  int n = a.size(), m = b.size();\n  vector<vector<int>> f(n + 1, vector<int>(m + 1));\n  for (int i = 1; i <= n; i++)\n    for (int j = 1; j <= m; j++)\n      f[i][j] = a[i - 1] == b[j - 1] ? f[i - 1][j - 1] + 1 : max(f[i - 1][j], f[i][j - 1]);\n  cout << n + m - 2 * f[n][m] << "\\n";\n}\n` },
      { kind: "slow", language: "cpp", code: `${HEAD}string a, b;\nint go(int i, int j) {\n  if (!i || !j) return i + j;\n  return min({go(i - 1, j) + 1, go(i, j - 1) + 1, go(i - 1, j - 1) + (a[i - 1] != b[j - 1])});\n}\nint main() {\n  cin >> a >> b;\n  cout << go(a.size(), b.size()) << "\\n";\n}\n` },
      ...BROKEN,
    ],
  };
}

export const examProblems = (): ExamProblem[] => [inversions(), shortestPath(), knapsack(), editDistance()];
