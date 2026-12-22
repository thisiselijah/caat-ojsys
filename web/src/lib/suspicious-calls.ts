// A static look at submitted code: calls no solution needs, that wait, start programs, use
// the network, or reach for other processes and the system's files. Only a hint for the
// staff (dashboard/courses/…/submissions, dashboard/monitor). It proves nothing either
// way: all of it can be written in other ways. What stops them is the sandbox
// (verification/sandbox_attacks.py) and the worker's waiting budget (worker/src/judge.rs).

/** The code without its comments, and with `literals` "drop" without the contents of its literals. */
function bare(code: string, python: boolean, literals: "keep" | "drop"): string {
  const skip = python
    ? /#[^\n]*|("""|''')(?:\\[\s\S]|(?!\1)[\s\S])*(?:\1|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?/g
    : /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|R"([^()\\\s]{0,16})\([\s\S]*?(?:\)\1"|$)|"(?:\\[\s\S]|[^"\\\n])*"?|(?<![0-9a-fA-F])'(?:\\[\s\S]|[^'\\\n])*'?/g;
  return code.replace(skip, (found) => (literals === "keep" && !/^(?:#|\/[/*]|"""|''')/.test(found) ? found : " "));
}

const C_CALLS = [
  // wait
  "sleep", "usleep", "nanosleep", "clock_nanosleep", "sleep_for", "sleep_until", "sigsuspend", "sigwait", "epoll_wait", "SYS_nanosleep",
  // start programs
  "fork", "vfork", "system", "popen", "posix_spawn", "posix_spawnp", "execl", "execlp", "execle", "execv", "execvp", "execve", "execvpe",
  // other processes; anything at all
  "ptrace", "syscall",
];
/** Also ordinary names for a student's own function: only with a header that declares them. */
const C_WITH_HEADER: [string, RegExp][] = [
  ["pause", /#\s*include\s*<unistd\.h>/],
  ["poll", /#\s*include\s*<(?:sys\/)?poll\.h>/],
  ["select", /#\s*include\s*<sys\/(?:select|time)\.h>/],
  ["kill", /#\s*include\s*<(?:signal\.h|csignal)>/],
  ["socket", /#\s*include\s*<sys\/socket\.h>/],
  ["connect", /#\s*include\s*<sys\/socket\.h>/],
];

const PYTHON_MODULES = ["subprocess", "multiprocessing", "socket", "urllib", "requests"];
const PYTHON_OS = /^(?:system|popen|fork|forkpty|kill|killpg|exec[lv]p?e?|spawn[lv]p?e?|posix_spawnp?)$/;

/** Files of the system. Not /dev: reading /dev/stdin is ordinary. */
const SYSTEM_PATH = /["'<]\s*(\/(?:etc|proc|sys)\/)/g;

/** Left over from running it at home (Windows): harmless, and common. */
const CONSOLE_COMMAND = /\bsystem\s*\(\s*(["'])\s*(?:pause|cls|clear|color|chcp|title|mode)\b[^"'\n]*\1\s*\)/gi;

/** For SQL (POSIX): code without any of these has nothing suspiciousCalls() finds. */
export const SUSPICIOUS_WORDS =
  "sleep|pause|poll|select|sigsuspend|sigwait|epoll_wait|fork|system|popen|exec[lv]|spawn|ptrace|syscall|kill|socket|connect|subprocess|multiprocessing|urllib|requests|/etc/|/proc/|/sys/";

/** What the code uses that no solution needs, each once: names of calls and modules, and paths like "/etc/". */
export function suspiciousCalls(code: string, language: string): string[] {
  const python = language === "python";
  const literal = bare(code, python, "keep").replace(CONSOLE_COMMAND, " ");
  const paths = [...new Set([...literal.matchAll(SYSTEM_PATH)].map((m) => m[1]))];
  const text = bare(literal, python, "drop");
  return [...(python ? pythonCalls(text) : cCalls(text)), ...paths];
}

function pythonCalls(text: string): string[] {
  const own = /\bdef\s+sleep\b/.test(text);
  const imported = new Set<string>();
  for (const [, modules] of text.matchAll(/^[ \t]*import[ \t]+([^\n;]+)/gm)) {
    for (const m of modules.split(",")) imported.add(m.trim().split(/[.\s]/)[0]);
  }
  for (const [, module] of text.matchAll(/^[ \t]*from[ \t]+(\w+)[\w.]*[ \t]+import\b/gm)) imported.add(module);
  const os = new Set([...text.matchAll(/\bos\.(\w+)\s*\(/g)].map((m) => m[1]));
  for (const [, names] of text.matchAll(/^[ \t]*from[ \t]+os[ \t]+import[ \t]+([^\n;]+)/gm)) {
    for (const n of names.split(",")) os.add(n.trim().split(/\s/)[0]);
  }
  return [
    ...(!own && /\bsleep\s*\(/.test(text) ? ["sleep"] : []),
    ...["signal.pause", "select.select", "select.poll"].filter((name) => text.includes(`${name}(`)),
    ...[...os].filter((name) => PYTHON_OS.test(name)).map((name) => `os.${name}`),
    ...PYTHON_MODULES.filter((name) => imported.has(name)),
  ];
}

function cCalls(text: string): string[] {
  const candidates = [...C_CALLS, ...C_WITH_HEADER.filter(([, header]) => header.test(text)).map(([name]) => name)];
  return candidates.filter((name) => {
    if (name.startsWith("SYS_")) return new RegExp(`\\b${name}\\b`).test(text);
    // Not a member of something of theirs (q.sleep(), p->pause()).
    if (!new RegExp(`(?<![\\w.]|->)${name}\\s*\\(`).test(text)) return false;
    // Not a function they wrote: "int sleep(int n) {", "auto kill = [&](…) {".
    return !new RegExp(`[\\w>*&]\\s+[*&]?${name}\\s*(?:\\([^()]*\\)\\s*(?:const\\s*)?\\{|=(?!=))`).test(text);
  });
}
