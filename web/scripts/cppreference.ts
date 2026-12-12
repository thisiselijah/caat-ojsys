// Puts the offline cppreference (C/C++ reference) in public/cppreference, served at
// /cppreference/. The pages are the html-book of github.com/PeterFeicht/cppreference-doc,
// whose repository holds only the scripts that build them: the release archive is the
// built site (the README's preferred way; building it fetches all of cppreference.com).
//
//   npm run cppreference      # deploy.sh runs it too; does nothing if this version is there
//
// To update: a newer release's VERSION and the SHA-256 of its html-book-<VERSION>.tar.xz.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const VERSION = "20250209";
const SHA256 = "ac50671a1f52d7f0ab0911d14450eb35e8c2f812edd0e426b2cd1e3d9db91d6f";
const ARCHIVE = `https://github.com/PeterFeicht/cppreference-doc/releases/download/v${VERSION}/html-book-${VERSION}.tar.xz`;

const target = path.join(import.meta.dirname, "..", "public", "cppreference");
const marker = path.join(target, "VERSION");
// Next to the target, so the last step is a rename on the same disk.
const staging = `${target}.new`;

// Every page loads Google Analytics: our students' reading is not cppreference's to count.
const ANALYTICS =
  /<script async src="https:\/\/www\.googletagmanager\.com\/gtag\/js[^"]*"><\/script>\s*<script>\s*window\.dataLayer[\s\S]*?<\/script>\s*/;

function* htmlFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(file);
    else if (entry.name.endsWith(".html")) yield file;
  }
}

async function main() {
  if (existsSync(marker) && readFileSync(marker, "utf8").trim() === VERSION) {
    console.log(`cppreference ${VERSION} 已經在 public/cppreference，略過`);
    return;
  }
  console.log(`下載 cppreference ${VERSION}（約 7 MB，解開約 350 MB）…`);
  const response = await fetch(ARCHIVE, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`下載失敗：HTTP ${response.status}（${ARCHIVE}）`);
  const archive = Buffer.from(await response.arrayBuffer());
  const sum = createHash("sha256").update(archive).digest("hex");
  if (sum !== SHA256) throw new Error(`檔案的 SHA-256 不符：${sum}，應為 ${SHA256}`);

  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const file = path.join(staging, "html-book.tar.xz");
  writeFileSync(file, archive);
  // reference/en, reference/common
  execFileSync("tar", ["-xJf", file, "-C", staging]);
  rmSync(file);

  const root = path.join(staging, "reference");
  let pages = 0;
  for (const page of htmlFiles(root)) {
    const html = readFileSync(page, "utf8");
    const stripped = html.replace(ANALYTICS, "");
    if (stripped.includes("googletagmanager")) throw new Error(`拿不掉 Google Analytics：${path.relative(root, page)}`);
    if (stripped !== html) writeFileSync(page, stripped);
    pages++;
  }
  writeFileSync(path.join(root, "VERSION"), `${VERSION}\n`);

  rmSync(target, { recursive: true, force: true });
  renameSync(root, target);
  rmSync(staging, { recursive: true, force: true });
  console.log(`cppreference ${VERSION}：${pages} 頁，在 public/cppreference`);
}

main().catch((err: unknown) => {
  rmSync(staging, { recursive: true, force: true });
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
