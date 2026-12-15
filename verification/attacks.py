"""The common web attacks, checked on the code itself (not a model): who may reach what,
SQL injection, scripts in pages (XSS), forged requests from other sites (CSRF), a spoofed
IP for the exam room. Reads web/ with the TypeScript compiler (surface.mjs: needs Node and
web/node_modules), the worker's SQL, the Nginx site and the systemd unit.

    python3 attacks.py

Stolen cookies and password guessing are model-checked: sessions.py, guessing.py.
"""

import json
import re
import subprocess
import sys

from common import ROOT, source

failed = 0


def ok(what):
    print(f"  ok          {what}")


def fail(what, details=()):
    global failed
    failed += 1
    print(f"  FAILED      {what}")
    for d in details:
        print(f"              {d}")


def need(what, file, needles):
    missing = [n for n in needles if n not in source(file)]
    if missing:
        fail(what, [f"{file}: no longer has {n!r}" for n in missing])
    else:
        ok(what)


# Entry points anyone may reach, and why that is safe. Any other must check who is signed in.
PUBLIC = {
    "src/app/actions/auth.ts login": "signing in: the password is the check (and guessing.py)",
    "src/app/actions/auth.ts logout": "signing out the cookie it was sent with",
    "src/app/actions/auth.ts idleLogout": "the same, after 10 minutes idle",
    "src/app/api/health/route.ts GET": "says only whether the database is up",
    "src/app/join/actions.ts requestJoin": "the invite link's token is the check",
    "src/app/join/actions.ts completeJoin": "the mailed verification token is the check",
    "src/app/join/[token]/page.tsx default": "the invite link's token is the check",
    "src/app/join/verify/[token]/page.tsx default": "the mailed verification token is the check",
    "src/app/reset/actions.ts requestPasswordReset": "the same answer whether or not the account exists",
    "src/app/reset/actions.ts completeReset": "the mailed reset token is the check (sessions.py)",
    "src/app/reset/[token]/page.tsx default": "the mailed reset token is the check",
}


def access(surface):
    print("access control: every page, Server Action and Route Handler asks who is signed in")
    entries = surface["entries"]
    open_ = [e["entry"] for e in entries if not e["guarded"] and e["entry"] not in PUBLIC]
    if open_:
        fail("reaches no check of who is signed in (src/lib/auth.ts), and isn't meant to be public", open_)
    else:
        ok(f"{sum(e['guarded'] for e in entries)} of {len(entries)} reach getCurrentUser or a require*; "
           f"the other {len(entries) - sum(e['guarded'] for e in entries)} are public on purpose")
    gone = [p for p in PUBLIC if p not in {e["entry"] for e in entries}]
    if gone:
        fail("public entries listed here that no longer exist (update PUBLIC)", gone)
    # What each may see once signed in is the pages' own queries; the risky parts are
    # model-checked (ExamVisibility.tla, Deadline.tla) and tested (e2e/).


def injection(surface):
    print("SQL injection: every query sends values as parameters")
    if surface["sql"]:
        fail("web: a query built from a string", surface["sql"])
    else:
        ok("web: every db.execute gets a sql`` template (values become $1, $2...), no sql.raw, pg's query only with a literal")
    worker = "\n".join(p.read_text(encoding="utf-8") for p in sorted((ROOT / "worker/src").glob("*.rs")))
    calls = re.findall(r"sqlx::query(?:_as|_scalar)?(?:::<[^>]*>)?\(\s*(.)", worker)
    if not calls or any(c != '"' for c in calls):
        fail("worker: a query that isn't a string literal (format! into SQL?)")
    else:
        ok(f"worker: all {len(calls)} sqlx queries are literals with .bind() for values")


def scripts(surface):
    print("XSS: nothing a user writes becomes a script in someone's page")
    others = [h["at"] for h in surface["html"] if h["value"] != "{{ __html: themeScript }}"]
    theme = source("web/src/lib/theme.ts")
    holes = [h for h in re.findall(r"\$\{([^}]*)\}", theme.split("export const themeScript")[1].split("`;")[0])
             if not re.fullmatch(r"JSON\.stringify\([A-Z_]+\)", h)]
    if others or holes:
        fail("raw HTML from something other than the fixed theme script", others + holes)
    else:
        ok("raw HTML only for the theme script, made of constants")
    deps = json.loads(source("web/package.json"))
    raw = [d for d in {**deps.get("dependencies", {}), **deps.get("devDependencies", {})} if d in ("rehype-raw", "rehype-sanitize")]
    markdown = source("web/src/components/markdown.tsx")
    if raw or any(k in markdown for k in ("rehypeRaw", "rehypeKatex, {", "trust", "urlTransform", "skipHtml={false}")):
        fail("Markdown renders raw HTML, or KaTeX trusts \\href / \\html", raw)
    else:
        ok("Markdown: raw HTML is escaped (no rehype-raw); KaTeX without trust (no javascript: links); "
           "react-markdown drops javascript: URLs")
    need("TikZ figures: shown through <img>; opened alone, a sandboxing CSP and no sniffing",
         "web/src/app/tikz/[file]/route.ts",
         ['"content-security-policy": "default-src \'none\'; style-src \'unsafe-inline\'; sandbox"',
          '"x-content-type-options": "nosniff"'])


def forgery():
    print("CSRF: another site can't act with the student's cookie")
    need("the cookie: HttpOnly (no script reads it), SameSite=Lax (not sent on other sites' POSTs)",
         "web/src/lib/session.ts", ["httpOnly: true,", 'sameSite: "lax",'])
    config = source("web/next.config.ts")
    if "allowedOrigins" in config:
        fail("next.config.ts widens serverActions.allowedOrigins: other origins may call Server Actions")
    else:
        ok("Server Actions: Next.js refuses an Origin other than the site (allowedOrigins not widened)")
    need("POST /api/test: JSON only, which another site can't send without asking (CORS preflight)",
         "web/src/app/api/test/route.ts",
         ['request.headers.get("content-type")?.split(";")[0].trim() !== "application/json"'])
    writes = []
    for path in sorted((ROOT / "web/src/app").rglob("route.ts")):
        text = path.read_text(encoding="utf-8")
        if "export async function GET" in text and re.search(r"\.(insert|update|delete)\(", text):
            writes.append(str(path.relative_to(ROOT)))
    if writes:
        fail("a GET Route Handler writes to the database (a link on another site could trigger it)", writes)
    else:
        ok("GET Route Handlers only read")


def exam_ip():
    print("exam room: the IP can't be spoofed with a header")
    nginx = source("scripts/templates/nginx.conf")
    site = nginx[nginx.index("listen 443 ssl http2;"):]
    locations = re.findall(r"location[^{]*\{(.*?)\n  \}", site, re.S)
    problems = []
    if "proxy_set_header X-Real-IP         $remote_addr;" not in site:
        problems.append("the HTTPS site no longer sets X-Real-IP from the connection")
    if any("proxy_set_header" in body for body in locations):
        problems.append("a location sets its own proxy_set_header: Nginx then drops the server's (X-Real-IP included)")
    if not locations or any("proxy_pass http://127.0.0.1:3000;" not in body for body in locations):
        problems.append("a location of the site doesn't go to the web app on 127.0.0.1:3000")
    unit = source("scripts/templates/caat-oj.service")
    if "next start -H 127.0.0.1" not in unit:
        problems.append("the web app doesn't listen on 127.0.0.1 only: a client could reach it without Nginx")
    ip = source("web/src/lib/client-ip.ts")
    if 'get("x-real-ip")' not in ip:
        problems.append("clientIp no longer reads X-Real-IP")
    readers = [str(p.relative_to(ROOT)) for p in (ROOT / "web/src").rglob("*.ts*")
               if p.name != "client-ip.ts" and re.search(r"x-forwarded-for|x-real-ip", p.read_text(encoding="utf-8"), re.I)]
    if readers:
        problems.append(f"other code reads client-sent IP headers: {readers}")
    if problems:
        fail("the exam room's IP check could be fooled", problems)
    else:
        ok(f"Nginx overwrites X-Real-IP with the connection's address in all {len(locations)} locations; "
           "the web app listens on 127.0.0.1 only; only clientIp reads it")


def passwords():
    print("stored passwords")
    need("scrypt with a random salt, compared in constant time", "web/src/lib/password.ts",
         ["scrypt(password, salt, keyLen, options,", "timingSafeEqual("])


def main():
    out = subprocess.run(["node", str(ROOT / "verification/surface.mjs")], capture_output=True, text=True)
    if out.returncode != 0:
        sys.exit(f"surface.mjs failed (npm install in web/?):\n{out.stderr}")
    surface = json.loads(out.stdout)
    access(surface)
    injection(surface)
    scripts(surface)
    forgery()
    exam_ip()
    passwords()
    if failed:
        print(f"{failed} check(s) failed")
        sys.exit(1)


if __name__ == "__main__":
    main()
