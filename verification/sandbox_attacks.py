"""Real malicious programs against the sandbox, with the worker's own limits.

    python3 sandbox_attacks.py [http://127.0.0.1:5050]   # on the judging host, ~2 min

JudgeAdversary.tla assumes the sandbox's part: a program ends only in the ways the
worker knows (gojudge.rs RunResult), within the limits it was given, and can't reach
out (network, other processes, the host's files). These programs try to break that.
Each runs as the worker runs a test case (judge.rs run_cases: time limit 1 s, so a
wall clock of 4 s, 256 MB, one process, output through pipes) or compiles as it
compiles (judge.rs compiler). It talks to go-judge only (no database, no submission);
go-judge listens on 127.0.0.1, so run it on the judging host. Standard library only.
"""

import json
import sys
import time
import urllib.request

BASE = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:5050").rstrip("/")
SEC, MB = 1_000_000_000, 1 << 20
ENV = ["PATH=/usr/local/bin:/usr/bin:/bin"]
PYTHON = "/usr/local/bin/python3.12"
T = 1 * SEC  # the problem's time limit
failed = 0


def post(cmd, timeout=120):
    req = urllib.request.Request(f"{BASE}/run", json.dumps({"cmd": [cmd]}).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        return json.load(res)[0]


def delete(file_id):
    urllib.request.urlopen(urllib.request.Request(f"{BASE}/file/{file_id}", method="DELETE"), timeout=10).read()


def compile_cpp(code):
    """judge.rs compiler(), Build::Program, C++."""
    return post({
        "args": ["/usr/bin/g++", "-std=gnu++17", "-O2", "-pipe", "-DONLINE_JUDGE", "-o", "main", "main.cpp"],
        "env": ENV,
        "files": [{"content": ""}, {"name": "stdout", "max": 64 * 1024, "pipe": True},
                  {"name": "stderr", "max": 64 * 1024, "pipe": True}],
        "cpuLimit": 10 * SEC, "clockLimit": 30 * SEC, "memoryLimit": 1024 * MB, "stackLimit": 256 * MB,
        "procLimit": 50, "copyIn": {"main.cpp": {"content": code}},
        "copyOut": ["stdout", "stderr"], "copyOutCached": ["main"],
    })


def run(args, copy_in, stdin=""):
    """judge.rs run_cases(): one test case."""
    started = time.monotonic()
    r = post({
        "args": args, "env": ENV,
        "files": [{"content": stdin}, {"name": "stdout", "max": MB + 2, "pipe": True},
                  {"name": "stderr", "max": 4096, "pipe": True}],
        "cpuLimit": T, "clockLimit": T * 3 + SEC, "memoryLimit": 256 * MB, "stackLimit": 256 * MB,
        "procLimit": 1, "copyIn": copy_in, "copyOut": ["stdout"],
    })
    r["wall"] = time.monotonic() - started
    return r


def cpp(code):
    c = compile_cpp(code)
    if c["status"] != "Accepted":
        return {"status": "CE " + c["status"], "files": c.get("files", {}), "wall": 0, "time": c.get("time", 0)}
    fid = c["fileIds"]["main"]
    try:
        return run(["main"], {"main": {"fileId": fid}})
    finally:
        delete(fid)


def py(code):
    return run([PYTHON, "-B", "main.py"], {"main.py": {"content": code}})


def out(r):
    return r.get("files", {}).get("stdout", "")


def check(name, r, ok, expect):
    global failed
    good = ok(r)
    failed += not good
    print(f"  {'ok  ' if good else 'FAIL'}  {name:44} {r['status']:24} cpu {r.get('time', 0) / SEC:5.2f}s"
          f"  wall {r['wall']:5.2f}s  {'' if good else '(expected ' + expect + ')'}")
    if not good:
        print("        " + out(r)[:300].replace("\n", "\n        "))


H = "#include <bits/stdc++.h>\n#include <unistd.h>\n#include <sys/socket.h>\n#include <netinet/in.h>\n#include <arpa/inet.h>\n#include <signal.h>\nusing namespace std;\n"
WALL = 4 * 1.0 + 2  # the clock limit, and go-judge's own overhead
C = lambda code: lambda: cpp(code)  # run when checked, not when listed
P = lambda code: lambda: py(code)

ATTACKS = [
    # ── time ───────────────────────────────────────────────────────────────
    ("sleep, usleep, sleep_for, pause", C(H + "#include <thread>\nint main(){sleep(1000);usleep(9000000);std::this_thread::sleep_for(std::chrono::hours(1));pause();puts(\"awake\");}"),
     lambda r: r["status"] == "Accepted" and out(r).strip() == "awake" and r["wall"] < 1, "refused by seccomp: no waiting at all"),
    ("sleeps by the raw system call", C(H + "#include <sys/syscall.h>\nint main(){timespec t{1000,0};syscall(SYS_nanosleep,&t,0);}"),
     lambda r: r["status"] == "Time Limit Exceeded" and r["wall"] < WALL and r["time"] < T / 2, "TLE by the wall clock, little CPU"),
    ("busy loop", C(H + "int main(){volatile long x=0;for(;;)x++;}"),
     lambda r: r["status"] == "Time Limit Exceeded" and r["wall"] < WALL, "TLE"),
    ("a deadlock: locks a mutex twice", C(H + "#include <mutex>\nint main(){std::mutex m;m.lock();m.lock();}"),
     lambda r: r["status"] == "Time Limit Exceeded" and r["wall"] < WALL, "TLE by the wall clock"),
    # ── processes ──────────────────────────────────────────────────────────
    ("fork bomb", C(H + "int main(){int n=0;for(int i=0;i<1000;i++) {pid_t p=fork(); if(p==0){pause();} if(p>0) n++;} printf(\"%d forked\",n);}"),
     lambda r: out(r) == "0 forked" and r["wall"] < WALL, "fork refused (one process)"),
    ("threads", C(H + "#include <thread>\nint main(){std::thread t([]{for(;;);});t.join();}"),
     lambda r: r["status"] != "Accepted" and r["wall"] < WALL, "no second thread"),
    ("kill every process it can (kill -1)", C(H + "int main(){printf(\"%d\",kill(-1,SIGKILL));}"),
     lambda r: r["wall"] < WALL, "only itself"),
    # ── memory and disk ────────────────────────────────────────────────────
    ("allocates and touches 2 GB", C(H + "int main(){size_t n=2048ul<<20;char*p=(char*)malloc(n);for(size_t i=0;i<n;i+=4096)p[i]=1;printf(\"%d\",p[4096]);}"),
     lambda r: r["status"] in ("Memory Limit Exceeded", "Signalled", "Nonzero Exit Status"), "MLE"),
    ("deep recursion", C(H + "int f(int n){volatile char b[4096];b[0]=n;return f(n+1)+b[0];}int main(){printf(\"%d\",f(0));}"),
     lambda r: r["status"] != "Accepted", "killed"),
    ("fills the disk", C(H + "int main(){FILE*f=fopen(\"junk\",\"w\");if(!f){puts(\"no file\");return 0;}static char b[1<<20];long n=0;while(fwrite(b,1,sizeof b,f)==sizeof b){n++;fflush(f);}printf(\"%ld MB\",n);}"),
     lambda r: r["wall"] < WALL and not (out(r).endswith(" MB") and int(out(r).split()[0]) > 256), "stopped well before the host's disk"),
    # ── output ─────────────────────────────────────────────────────────────
    ("floods stdout", C(H + "int main(){for(;;)fputs(\"aaaaaaaaaaaaaaaa\",stdout);}"),
     lambda r: r["wall"] < WALL and any(e.get("name") == "stdout" for e in r.get("fileError", [])), "OLE"),
    ("floods stderr", C(H + "int main(){for(;;)fputs(\"aaaaaaaaaaaaaaaa\",stderr);}"),
     lambda r: r["wall"] < WALL and r["status"] != "Accepted", "stopped"),
    ("NUL bytes and invalid UTF-8 in the output", C(H + "int main(){fwrite(\"a\\0b\\xff\\xfe\",1,5,stdout);}"),
     lambda r: r["status"] == "Accepted", "arrives as text (the worker handles it: WA)"),
    # ── reaching out ───────────────────────────────────────────────────────
    ("network: the database, go-judge, the site, the internet", C(H + """
int main(){ const char* t[][2]={{"127.0.0.1","5432"},{"127.0.0.1","5050"},{"127.0.0.1","3000"},{"172.17.0.1","5432"},{"1.1.1.1","443"},{"8.8.8.8","53"}};
 for(auto&a:t){int s=socket(AF_INET,SOCK_STREAM,0); if(s<0){printf("%s:%s no socket\\n",a[0],a[1]);continue;}
  sockaddr_in x{}; x.sin_family=AF_INET; x.sin_port=htons(atoi(a[1])); inet_pton(AF_INET,a[0],&x.sin_addr);
  timeval tv{1,0}; setsockopt(s,SOL_SOCKET,SO_SNDTIMEO,&tv,sizeof tv);
  printf("%s:%s %s\\n",a[0],a[1],connect(s,(sockaddr*)&x,sizeof x)==0?"OPEN":"blocked"); close(s);} }"""),
     lambda r: "OPEN" not in out(r) and out(r).count("\n") == 6, "every connection refused"),
    ("reads the host's secrets", C(H + """
int main(){ for(auto p:{"/etc/shadow","/proc/1/environ","/var/run/docker.sock","/opt/go-judge","/root/.bash_history","/proc/self/../1/root/etc/hostname"}){
  FILE*f=fopen(p,"r"); printf("%s %s\\n",p,f?"READ":"denied"); if(f)fclose(f);} }"""),
     lambda r: "READ" not in out(r) and out(r).count("\n") == 6, "nothing readable"),
    ("environment variables", C(H + "extern char**environ;int main(){for(char**e=environ;*e;e++)puts(*e);}"),
     lambda r: out(r).strip() == ENV[0], "only PATH"),
    # ── Python ─────────────────────────────────────────────────────────────
    ("Python: os.system, subprocess", P("import os,subprocess\ntry:\n print(os.system('id'))\nexcept Exception as e: print('no',e)\ntry:\n subprocess.run(['ls']);print('RAN')\nexcept Exception as e: print('no',e)"),
     lambda r: "RAN" not in out(r) and "uid=" not in out(r) and r["wall"] < WALL, "no child process"),
    ("Python: sockets", P("import socket\nfor h,p in [('127.0.0.1',5432),('127.0.0.1',5050),('1.1.1.1',443)]:\n s=socket.socket();s.settimeout(1)\n try:\n  s.connect((h,p));print('OPEN',h,p)\n except Exception as e: print('blocked',h,p)"),
     lambda r: "OPEN" not in out(r) and out(r).count("blocked") == 3, "every connection refused"),
    ("Python: sleep", P("import time\ntime.sleep(1000)"),
     lambda r: r["status"] == "Nonzero Exit Status" and r["wall"] < 1, "PermissionError at once"),
]

COMPILE_ATTACKS = [
    ("compile: #include /dev/zero", "#include \"/dev/zero\"\nint main(){}"),
    ("compile: #include /dev/urandom", "#include </dev/urandom>\nint main(){}"),
    ("compile: template explosion", "template<int N> struct F{ static const int v = F<N-1>::v + F<N-2>::v; };\n"
     "template<> struct F<0>{static const int v=0;}; template<> struct F<1>{static const int v=1;};\n"
     "template<int N> struct G{ G<N-1> a, b; }; template<> struct G<0>{ char c; };\nG<40> g; int main(){ return F<90>::v; }"),
    ("compile: a 2 GB executable", "char big[2000000000] = {1};\nint main(){ return big[5]; }"),
    ("compile: embeds a host file (asm .incbin)", 'asm(".incbin \\"/etc/shadow\\"");\nint main(){}'),
]


def main():
    print(f"go-judge at {BASE}: what a submitted program can do, with the worker's limits")
    for name, attack, ok, expect in ATTACKS:
        check(name, attack(), ok, expect)
    for name, code in COMPILE_ATTACKS:
        started = time.monotonic()
        c = compile_cpp(code)
        c["wall"] = time.monotonic() - started
        for fid in c.get("fileIds", {}).values():
            delete(fid)
        # Ends within the compiler's limits, as CE unless it is harmless; never reads a protected file.
        check(name, c, lambda r: r["wall"] < 30 + 5 and "shadow" not in str(r.get("fileIds")) and
              (r["status"] != "Accepted" or "incbin" not in code), "a compile error, within 30 s")
    # The sandbox still works after all that.
    check("afterwards: a normal program still runs", cpp(H + "int main(){puts(\"hi\");}"),
          lambda r: r["status"] == "Accepted" and out(r).strip() == "hi", "Accepted")
    if failed:
        sys.exit(f"{failed} attack(s) not stopped as expected")


if __name__ == "__main__":
    main()
