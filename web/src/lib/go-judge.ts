import "server-only";

// The little of go-judge's REST API that 測試 needs. Submissions don't come through
// here: judging them is the worker's job (worker/src/gojudge.rs).

/**
 * On top of a command's wall-clock limit. Mostly waiting in go-judge's queue, behind at most
 * one round of other commands, 31 s each (a case with the longest time limit): less would
 * call a busy sandbox a broken one (verification/SharedSandbox.tla).
 */
const RESPONSE_MARGIN_MS = 40_000;
const DELETE_TIMEOUT_MS = 5000;

/** null: the end of the pipe to the other command of runPiped. */
type StdFile = { content: string } | { name: string; max: number; pipe: true } | null;

export type Cmd = {
  args: string[];
  env: string[];
  files: [StdFile, StdFile, StdFile];
  /** Nanoseconds. */
  cpuLimit: number;
  clockLimit: number;
  /** Bytes. */
  memoryLimit: number;
  stackLimit: number;
  procLimit: number;
  copyIn: Record<string, { content: string } | { fileId: string }>;
  copyOut: string[];
  copyOutCached: string[];
};

/** Adds up how long programs ran in the sandbox (wall clock, without waiting for a turn). */
export type Meter = { ranMs: number };

export type RunResult = {
  status: string;
  /** Wall clock, nanoseconds. */
  runTime?: number;
  exitStatus?: number;
  error?: string;
  files?: Record<string, string>;
  fileIds?: Record<string, string>;
  fileError?: { name?: string; type?: string }[];
};

export async function runCommand(base: string, cmd: Cmd, meter: Meter): Promise<RunResult> {
  const res = await fetch(`${base.replace(/\/+$/, "")}/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cmd: [cmd] }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(cmd.clockLimit / 1e6 + RESPONSE_MARGIN_MS),
  });
  if (!res.ok) throw new Error(`go-judge /run: HTTP ${res.status}`);
  const [result] = (await res.json()) as RunResult[];
  if (!result) throw new Error("go-judge returned no result");
  meter.ranMs += (result.runTime ?? 0) / 1e6;
  return result;
}

/**
 * `feeder` and `cmd` together, each in a sandbox of its own, `feeder`'s stdout piped
 * into `cmd`'s stdin (both null). As run_piped in worker/src/gojudge.rs: a feeder that
 * didn't finish cleanly may have given `cmd` half its input, so that throws.
 */
export async function runPiped(base: string, feeder: Cmd, cmd: Cmd, meter: Meter): Promise<RunResult> {
  const res = await fetch(`${base.replace(/\/+$/, "")}/run`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ cmd: [feeder, cmd], pipeMapping: [{ in: { index: 0, fd: 1 }, out: { index: 1, fd: 0 } }] }),
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(Math.max(feeder.clockLimit, cmd.clockLimit) / 1e6 + RESPONSE_MARGIN_MS),
  });
  if (!res.ok) throw new Error(`go-judge /run: HTTP ${res.status}`);
  const [fed, result] = (await res.json()) as RunResult[];
  if (!fed || !result) throw new Error("go-judge returned too few results");
  meter.ranMs += Math.max(fed.runTime ?? 0, result.runTime ?? 0) / 1e6;
  if (fed.status !== "Accepted") {
    for (const id of Object.values(result.fileIds ?? {})) await deleteCachedFile(base, id);
    throw new Error(`feeding the compiler: ${fed.status} ${fed.error ?? ""}`);
  }
  return result;
}

/** A failure is only logged: go-judge drops cached files after 3 hours anyway. */
export async function deleteCachedFile(base: string, id: string): Promise<void> {
  try {
    await fetch(`${base.replace(/\/+$/, "")}/file/${encodeURIComponent(id)}`, {
      method: "DELETE",
      cache: "no-store",
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("could not delete a cached file of a test", err);
  }
}

// These three mirror RunResult in worker/src/gojudge.rs.

/** Exit code 0. An overflowing stderr turns the status into "Output Limit Exceeded" all the same. */
export const exitedOk = (r: RunResult) =>
  r.status === "Accepted" || (r.status === "Output Limit Exceeded" && (r.exitStatus ?? 0) === 0);

export const overflowed = (r: RunResult, name: string) =>
  r.fileError?.some((e) => e.name === name && e.type === "CollectSizeExceeded") ?? false;

const PROGRAM_FAILURES = new Set([
  "Time Limit Exceeded",
  "Memory Limit Exceeded",
  "Output Limit Exceeded",
  "Nonzero Exit Status",
  "Signalled",
  "Dangerous Syscall",
]);

/** The status is about the program. Anything else is the sandbox's problem. */
export const isProgramFailure = (r: RunResult) => PROGRAM_FAILURES.has(r.status);
