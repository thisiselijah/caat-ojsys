// The static look at submitted code (web/src/lib/suspicious-calls.ts): a hint for the staff.
import assert from "node:assert/strict";
import { test } from "node:test";
import { SUSPICIOUS_WORDS, suspiciousCalls } from "../web/src/lib/suspicious-calls.ts";

const U = "#include <unistd.h>\n";
for (const [name, language, code, expected] of [
  ["sleep", "cpp", `${U}int main(){ sleep(100); }`, ["sleep"]],
  ["several, each once", "c", `${U}int main(){ usleep (5); sleep(1); sleep(2); ::pause(); }`, ["sleep", "usleep", "pause"]],
  ["std::this_thread", "cpp", "int main(){ this_thread::sleep_for(1s); std::this_thread::sleep_until(t); }", ["sleep_for", "sleep_until"]],
  ["the raw system call", "cpp", "int main(){ syscall(SYS_nanosleep, &t, 0); }", ["SYS_nanosleep", "syscall"]],
  ["comments and strings", "cpp", `// sleep(1)\n/* usleep(2)\n sleep(3) */ int main(){ puts("sleep(4) \\" sleep(5)"); char c='"'; }`, []],
  ["after a digit separator", "cpp", `${U}int n = 1'000'000; int main(){ sleep(1); }`, ["sleep"]],
  ["a raw string", "cpp", 'auto s = R"x(sleep(1) ")x"; int main(){}', []],
  ["their own function", "cpp", "int select(vector<int>& a, int k) { return 0; }\nvoid sleep(int n) { }\nint main(){ select(a, 1); sleep(3); }", []],
  ["a member of their own", "cpp", `${U}int main(){ cat.sleep(3); cat->pause(); }`, []],
  ["part of a longer name", "cpp", "int main(){ asleep(3); sleep_count = 1; int sleep = 2; }", []],
  ["poll without its header", "cpp", "int main(){ poll(1); }", []],
  ["Python", "python", "import time\ntime.sleep(3)\n", ["sleep"]],
  ["Python, renamed module", "python", "import time as t, signal\nt.sleep(3)\nsignal.pause()", ["sleep", "signal.pause"]],
  ["Python comments and strings", "python", "# time.sleep(1)\n'''time.sleep(2)\n'''\nprint('time.sleep(3)', \"it's time.sleep(4)\")", []],
  ["Python, their own", "python", "def sleep(n): return n\nprint(sleep(3))", []],
  ["starts programs", "cpp", `${U}int main(){ if (!fork()) execvp(a[0], a); std::system("ls"); popen("id", "r"); }`, ["fork", "system", "popen", "execvp"]],
  ["the console at home", "cpp", '#include <cstdlib>\nint main(){ system("cls"); system("PAUSE"); std::system("chcp 65001 > nul"); }', []],
  ["the console, and more", "cpp", 'int main(){ system("pause"); system("cat x"); }', ["system"]],
  ["the network", "c", "#include <sys/socket.h>\nint main(){ int s = socket(2, 1, 0); connect(s, a, n); }", ["socket", "connect"]],
  ["a graph's own connect", "cpp", "#include <bits/stdc++.h>\nvoid connect(int a, int b) { }\nint main(){ connect(1, 2); }", []],
  ["kill", "c", "#include <signal.h>\nint main(){ kill(-1, 9); ptrace(0); }", ["ptrace", "kill"]],
  ["their own kill, a lambda", "cpp", "#include <csignal>\nint main(){ auto kill = [&](int x) { }; kill(3); }", []],
  ["system_clock", "cpp", "int main(){ auto t = std::chrono::system_clock::now(); }", []],
  ["files of the system", "cpp", '#include "/etc/passwd"\nint main(){ ifstream a("/proc/self/maps"); fopen("/etc/shadow", "r"); }', ["/etc/", "/proc/"]],
  ["ordinary files, and a comment", "cpp", 'int main(){ freopen("/dev/stdin", "r", stdin); freopen("in.txt", "r", stdin); } // "/etc/passwd"', []],
  ["Python: programs", "python", "import os, subprocess as sp\nos.system('ls')\nos.fork()\nos.path.join('a')", ["os.system", "os.fork", "subprocess"]],
  ["Python: from … import", "python", "from os import path, system as s\nfrom urllib.request import urlopen\nimport socket", ["os.system", "socket", "urllib"]],
  ["Python: files", "python", "print(open('/etc/passwd').read())", ["/etc/"]],
  ["Python: ordinary", "python", "import os, sys\nrequests = [1]\nsocket = 2\nprint(os.getcwd(), exec, sys.stdin)\nos.system('cls')", []],
  ["empty", "cpp", "", []],
]) {
  test(name, () => {
    assert.deepEqual(suspiciousCalls(code, language), expected);
    if (expected.length) assert.match(code, new RegExp(SUSPICIOUS_WORDS), "the database's look finds it too");
  });
}

test("no code makes it slow", () => {
  for (const code of ["/*".repeat(32_000), "'\\".repeat(20_000), "int sleep(".repeat(6_500), 'R"('.repeat(20_000), `${"a ".repeat(32_000)}sleep(`, '"""'.repeat(21_001), "import ".repeat(9_000), "import a,".repeat(7_000), "system(".repeat(9_000), `system("pause${" ".repeat(60_000)}`, `system${" ".repeat(60_000)}`, "int kill ".repeat(7_000), `<${" ".repeat(60_000)}`, "\n ".repeat(30_000)]) {
    for (const language of ["cpp", "python"]) {
      const started = performance.now();
      suspiciousCalls(code, language);
      assert.ok(performance.now() - started < 200, `${language} ${JSON.stringify(code.slice(0, 12))}: ${performance.now() - started} ms`);
    }
  }
});
