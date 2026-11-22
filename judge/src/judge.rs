//! Judging one submission: compile once, run every test case, compare output.

use std::collections::HashMap;

use anyhow::{Result, bail};

use crate::db::{CaseResult, Job, Limits, Outcome, Testcase};
use crate::gojudge::{Cmd, CopyIn, GoJudge, RunResult, StdFile};

const ENV: &str = "PATH=/usr/bin:/bin";
const SEC: u64 = 1_000_000_000;
const MB: u64 = 1 << 20;
/// Compiler output kept for CE (characters).
const MESSAGE_MAX_CHARS: usize = 8000;

/// Judges `job`. `Err` means the judging system failed (go-judge unreachable,
/// hung, or an internal sandbox error): never the student's fault, the caller
/// retries. Anything about the submission itself, including system errors that
/// retrying won't fix, is an `Ok(Outcome)`.
///
/// Dropping the future (shutdown, lost lease) is safe at any await point.
pub async fn judge(
    gj: &GoJudge,
    base: &str,
    job: &Job,
    limits: &Limits,
    cases: &[Testcase],
) -> Result<Outcome> {
    if job.language != "cpp" {
        return Ok(system_error(format!("不支援的語言：{}", job.language)));
    }
    if cases.is_empty() {
        return Ok(system_error("此題目還沒有測資".into()));
    }

    // ── Compile ───────────────────────────────────────────────────────────
    let compiled = gj
        .run(
            base,
            Cmd {
                args: [
                    "/usr/bin/g++",
                    "-O2",
                    "-std=gnu++20",
                    "-pipe",
                    "-DONLINE_JUDGE",
                    "-o",
                    "main",
                    "main.cpp",
                ]
                .map(String::from)
                .to_vec(),
                env: vec![ENV.into()],
                files: [
                    StdFile::Content {
                        content: String::new(),
                    },
                    StdFile::Collector {
                        name: "stdout",
                        max: 64 * 1024,
                        pipe: true,
                    },
                    StdFile::Collector {
                        name: "stderr",
                        max: 64 * 1024,
                        pipe: true,
                    },
                ],
                cpu_limit: 10 * SEC,
                clock_limit: 30 * SEC,
                memory_limit: 1024 * MB,
                stack_limit: 256 * MB,
                proc_limit: 50,
                copy_in: HashMap::from([(
                    "main.cpp".into(),
                    CopyIn::Content {
                        content: job.code.clone(),
                    },
                )]),
                copy_out: vec!["stdout", "stderr"],
                copy_out_cached: vec!["main"],
            },
        )
        .await?;

    let exe = compiled.file_ids.get("main").map(|id| CachedExe {
        gj: gj.clone(),
        base: base.to_string(),
        id: id.clone(),
    });
    // Success is "g++ exited with 0 and left a program": a pile of warnings
    // overflowing the stderr collector must not turn into a CE.
    let exe = match exe {
        Some(exe) if compiled.exited_ok() => exe,
        _ if compiled.is_program_failure() => return Ok(compile_error(&compiled)),
        _ => bail!("compiling: {} {}", compiled.status, compiled.error),
    };

    // ── Run each test case ────────────────────────────────────────────────
    Ok(aggregate(
        run_cases(gj, base, &exe.id, limits, cases).await?,
    ))
}

/// The compiled program in go-judge's file store; freed on drop, so also when
/// judging fails or is cancelled.
struct CachedExe {
    gj: GoJudge,
    base: String,
    id: String,
}

impl Drop for CachedExe {
    fn drop(&mut self) {
        let (gj, base, id) = (self.gj.clone(), self.base.clone(), self.id.clone());
        tokio::spawn(async move {
            if let Err(e) = gj.delete_file(&base, &id).await {
                tracing::warn!("could not delete cached file {id}: {e:#}");
            }
        });
    }
}

fn compile_error(compiled: &RunResult) -> Outcome {
    let output = |name: &str| compiled.files.get(name).cloned().unwrap_or_default();
    let mut out = output("stderr");
    if out.trim().is_empty() {
        out = output("stdout");
    }
    if compiled.status == "Time Limit Exceeded" {
        out = format!("編譯逾時（超過 10 秒）\n{out}");
    } else if out.trim().is_empty() {
        out = format!("{} {}", compiled.status, compiled.error);
    }
    Outcome {
        verdict: "CE",
        score: Some(0),
        time_ms: None,
        memory_kb: None,
        // PostgreSQL text cannot hold NUL.
        message: Some(truncate(&out.replace('\0', ""), MESSAGE_MAX_CHARS)),
        cases: vec![],
    }
}

async fn run_cases(
    gj: &GoJudge,
    base: &str,
    exe: &str,
    limits: &Limits,
    cases: &[Testcase],
) -> Result<Vec<CaseResult>> {
    let cpu = limits.time_limit_ms as u64 * 1_000_000;
    let memory = limits.memory_limit_kb as u64 * 1024;
    let mut results = Vec::with_capacity(cases.len());

    for case in cases {
        // Generous enough for correct output, small enough to stop runaway printing.
        let stdout_max = (case.output.len() as u64 * 2 + MB).min(64 * MB);
        let r = gj
            .run(
                base,
                Cmd {
                    args: vec!["main".into()],
                    env: vec![ENV.into()],
                    files: [
                        StdFile::Content {
                            content: case.input.clone(),
                        },
                        // Through a pipe: output must not eat into the memory limit.
                        StdFile::Collector {
                            name: "stdout",
                            max: stdout_max,
                            pipe: true,
                        },
                        StdFile::Collector {
                            name: "stderr",
                            max: 4096,
                            pipe: true,
                        },
                    ],
                    cpu_limit: cpu,
                    clock_limit: cpu * 3 + SEC,
                    memory_limit: memory,
                    stack_limit: memory,
                    proc_limit: 1,
                    copy_in: HashMap::from([(
                        "main".into(),
                        CopyIn::Cached {
                            file_id: exe.into(),
                        },
                    )]),
                    copy_out: vec!["stdout"],
                    copy_out_cached: vec![],
                },
            )
            .await?;

        let verdict = case_verdict(&r, &case.output)?;
        results.push(CaseResult {
            testcase_id: case.id,
            verdict,
            time_ms: (r.time / 1_000_000) as i32,
            memory_kb: (r.memory / 1024) as i32,
        });
    }
    Ok(results)
}

fn case_verdict(r: &RunResult, expected: &str) -> Result<&'static str> {
    // Checked first: past the limit the program keeps running (and usually
    // times out); the oversized output is the real problem, so report that.
    if r.overflowed("stdout") {
        return Ok("OLE");
    }
    if r.exited_ok() {
        let stdout = r.files.get("stdout").map(String::as_str).unwrap_or("");
        return Ok(if same_output(stdout, expected) {
            "AC"
        } else {
            "WA"
        });
    }
    if !r.is_program_failure() {
        bail!("running a test case: {} {}", r.status, r.error);
    }
    Ok(match r.status.as_str() {
        "Time Limit Exceeded" => "TLE",
        "Memory Limit Exceeded" => "MLE",
        "Output Limit Exceeded" => "OLE",
        _ => "RE",
    })
}

/// Overall verdict = AC if every case passed, else the first failing case's
/// verdict. Score = share of passed cases (0–100). Time / memory = maxima.
pub fn aggregate(cases: Vec<CaseResult>) -> Outcome {
    let total = cases.len().max(1);
    let passed = cases.iter().filter(|c| c.verdict == "AC").count();
    let verdict = cases
        .iter()
        .map(|c| c.verdict)
        .find(|&v| v != "AC")
        .unwrap_or("AC");
    Outcome {
        verdict,
        score: Some((passed * 100 / total) as i16),
        time_ms: cases.iter().map(|c| c.time_ms).max(),
        memory_kb: cases.iter().map(|c| c.memory_kb).max(),
        message: None,
        cases,
    }
}

pub fn system_error(message: String) -> Outcome {
    Outcome {
        verdict: "SE",
        score: None,
        time_ms: None,
        memory_kb: None,
        message: Some(message),
        cases: vec![],
    }
}

/// Lenient comparison used by most OJs: ignore trailing spaces / tabs / CR on
/// each line and trailing blank lines; everything else must match exactly.
pub fn same_output(actual: &str, expected: &str) -> bool {
    fn lines(s: &str) -> Vec<&str> {
        let mut v: Vec<&str> = s
            .split('\n')
            .map(|l| l.trim_end_matches([' ', '\t', '\r']))
            .collect();
        while v.last().is_some_and(|l| l.is_empty()) {
            v.pop();
        }
        v
    }
    lines(actual) == lines(expected)
}

fn truncate(s: &str, max_chars: usize) -> String {
    match s.char_indices().nth(max_chars) {
        Some((i, _)) => format!("{}\n…（已截斷）", &s[..i]),
        None => s.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn case(verdict: &'static str, time_ms: i32) -> CaseResult {
        CaseResult {
            testcase_id: 1,
            verdict,
            time_ms,
            memory_kb: 100,
        }
    }

    #[test]
    fn output_comparison_ignores_trailing_whitespace_only() {
        assert!(same_output("3\n", "3"));
        assert!(same_output("1 2 \r\n3\t\n\n\n", "1 2\n3"));
        assert!(same_output("", "\n\n"));
        assert!(!same_output("1  2", "1 2")); // inner spaces matter
        assert!(!same_output(" 3", "3")); // leading spaces matter
        assert!(!same_output("3\n4", "3"));
        assert!(!same_output("3\n\n4", "3\n4")); // blank lines in the middle matter
    }

    #[test]
    fn aggregate_takes_first_failure_and_partial_score() {
        let o = aggregate(vec![
            case("AC", 5),
            case("WA", 9),
            case("TLE", 1000),
            case("AC", 3),
        ]);
        assert_eq!(
            (o.verdict, o.score, o.time_ms),
            ("WA", Some(50), Some(1000))
        );
        let o = aggregate(vec![case("AC", 1), case("AC", 2), case("AC", 3)]);
        assert_eq!((o.verdict, o.score, o.message), ("AC", Some(100), None));
    }

    fn ran(status: &str, exit_status: i32, stdout: &str, overflow: &[&str]) -> RunResult {
        RunResult {
            status: status.into(),
            exit_status,
            files: HashMap::from([("stdout".into(), stdout.into())]),
            file_error: overflow
                .iter()
                .map(|name| crate::gojudge::FileError {
                    name: name.to_string(),
                    kind: "CollectSizeExceeded".into(),
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn only_stdout_overflow_is_ole() {
        let v = |r: RunResult| case_verdict(&r, "3").unwrap();
        let ole = "Output Limit Exceeded";
        assert_eq!(v(ran(ole, 0, "3", &["stderr"])), "AC");
        assert_eq!(v(ran(ole, 0, "4", &["stderr"])), "WA");
        assert_eq!(v(ran(ole, 0, "3", &["stdout"])), "OLE");
        assert_eq!(v(ran("Signalled", 11, "3", &["stdout"])), "OLE");
        assert_eq!(v(ran(ole, 25, "3", &[])), "OLE"); // SIGXFSZ
        assert_eq!(v(ran("Signalled", 11, "3", &["stderr"])), "RE");
        // Replacement characters inflate the length; that alone is not OLE.
        assert_eq!(
            v(ran("Accepted", 0, &"\u{fffd}".repeat(500_000), &[])),
            "WA"
        );
    }

    #[test]
    fn sandbox_failures_are_errors_not_verdicts() {
        for status in ["Internal Error", "File Error", "Invalid", "Something New"] {
            assert!(
                case_verdict(&ran(status, 0, "3", &[]), "3").is_err(),
                "{status}"
            );
        }
    }

    #[test]
    fn truncate_respects_char_boundaries() {
        assert_eq!(truncate("錯誤錯誤", 2), "錯誤\n…（已截斷）");
        assert_eq!(truncate("ok", 10), "ok");
    }
}
