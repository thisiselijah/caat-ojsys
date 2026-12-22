//! Judging one submission: compile once, run every test case, compare output.
//!
//! Languages (keep web/src/lib/sample-test.ts and web/src/lib/languages.ts in step):
//! C11 and C++17 with GCC, Python 3.12 (whose "compile" is a syntax check).
//!
//! Function problems have a hidden driver per language (problem_languages). In C
//! and C++ what is submitted is solution.c / solution.cpp, linked into the driver
//! (main.c / main.cpp) by an #include. Students never get compiler output that
//! could show the driver, and their code can't read it while it compiles: see
//! `feeder`. (Once compiled, the driver's constants are in the same program as the
//! solution, and so within its reach.) In Python the driver is main.py and does
//! `from solution import *`: only solution.py is syntax-checked, and the driver,
//! which must be there when it runs, can be read by the solution then.
//!
//! A check is the same thing for the reference answer, so it proves exactly
//! what students will get; it also keeps outputs for the staff to look at.

use std::collections::HashMap;

use anyhow::{Result, bail};
use tracing::info;

use crate::db::{CaseResult, Job, Outcome, Problem, Testcase};
use crate::gojudge::{Cmd, CopyIn, GoJudge, RunResult, StdFile};
use crate::host;

const ENV: &str = "PATH=/usr/local/bin:/usr/bin:/bin";
/// From the python:3.12 base image of the sandbox (go-judge.Dockerfile).
const PYTHON: &str = "/usr/local/bin/python3.12";
const SEC: u64 = 1_000_000_000;
const MB: u64 = 1 << 20;
/// Compiler output kept for CE (characters).
const MESSAGE_MAX_CHARS: usize = 8000;
/// Force-included in C++ function problems, so that neither side needs headers. The
/// header by its own -include: GCC takes the precompiled one (go-judge.Dockerfile) only
/// when nothing comes before it and no other header includes it.
const CPP_HEADER: &str = "bits/stdc++.h";
const PRELUDE: &str = "using namespace std;\n";
/// The same for C.
const C_PRELUDE: &str = "#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\n#include <math.h>\n\
#include <stdbool.h>\n#include <stdint.h>\n#include <limits.h>\n#include <ctype.h>\n";
/// Same limit as a test case in the web app.
const ANSWER_MAX: usize = 3 << 20;
/// Outputs kept by one check, in total.
const CHECK_OUTPUT_MAX: usize = 32 << 20;
/// Of a wrong output or of stderr, for a check (characters).
const PREVIEW_MAX_CHARS: usize = 4000;

/// Between a run's wall-clock and CPU time without any waiting: under 2 ms, measured.
const IDLE_GRACE: u64 = 50_000_000;

const MISMATCH: &str =
    "無法和本題的 Judge 程式一起編譯：請保持起始碼裡的函式簽名不變，而且不要自己寫 main()";
const UNVERIFIED: &str = "此題的 Judge 程式無法使用或尚未通過驗證，請聯絡助教";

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
    problem: &Problem,
    cases: &[Testcase],
) -> Result<Outcome> {
    let Some(lang) = Lang::parse(&job.language) else {
        return Ok(system_error(format!("不支援的語言：{}", job.language)));
    };
    // A check still compiles, to prove the signature before there is test data.
    if cases.is_empty() && !job.is_check {
        return Ok(system_error("此題目還沒有測資".into()));
    }
    let driver = if problem.mode == "function" {
        match problem.driver_code.as_deref() {
            Some(driver) => Some(driver),
            // The web app refuses these; the language may have been removed since.
            None => return Ok(system_error(format!("此題不支援 {}", lang.label()))),
        }
    } else {
        None
    };

    // What students start from must fit the driver, not just the reference.
    if let (true, Some(driver)) = (job.is_check, driver) {
        let starter = problem.starter_code.as_deref().unwrap_or_default();
        let r = compile(
            gj,
            base,
            Build::SyntaxWithDriver {
                lang,
                solution: starter,
                driver,
            },
        )
        .await?;
        if !r.exited_ok() {
            if !r.is_program_failure() {
                bail!("checking the starter: {} {}", r.status, r.error);
            }
            return Ok(compile_error(
                &r,
                Some("學生起始碼和 Judge main 無法一起編譯："),
            ));
        }
    }

    // ── Compile ───────────────────────────────────────────────────────────
    let build = match driver {
        Some(driver) => Build::WithDriver {
            lang,
            solution: &job.code,
            driver,
        },
        None => Build::Program {
            lang,
            code: &job.code,
        },
    };
    let compiled = compile(gj, base, build).await?;

    // Freed on drop, whatever happens next; all of it or nothing.
    let names = build.left();
    let kept: Vec<(String, String)> = names
        .iter()
        .filter_map(|&name| Some((name.to_string(), compiled.file_ids.get(name)?.clone())))
        .collect();
    let exe = CachedExe {
        gj: gj.clone(),
        base: base.to_string(),
        files: kept,
    };
    // Success is "the compiler exited with 0 and left a program": a pile of warnings
    // overflowing the stderr collector must not turn into a CE.
    let exe = match exe {
        exe if compiled.exited_ok() && exe.files.len() == names.len() => exe,
        _ if compiled.is_program_failure() => {
            // Python's check never sees the driver, so its message is the student's own.
            return if driver.is_some() && !job.is_check && lang != Lang::Python {
                explain_to_student(gj, base, lang, &job.code, problem.verified).await
            } else {
                Ok(compile_error(&compiled, None))
            };
        }
        _ => bail!("compiling: {} {}", compiled.status, compiled.error),
    };

    if cases.is_empty() {
        return Ok(system_error("編譯成功，但還沒有測資".into()));
    }

    // ── Run each test case ────────────────────────────────────────────────
    Ok(aggregate(
        run_cases(gj, base, lang, &exe.files, problem, cases, job).await?,
    ))
}

/// A language students can submit in (the DB enum also has `java`, not offered).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Lang {
    C,
    Cpp,
    Python,
}

impl Lang {
    pub fn parse(id: &str) -> Option<Self> {
        match id {
            "c" => Some(Self::C),
            "cpp" => Some(Self::Cpp),
            "python" => Some(Self::Python),
            _ => None,
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::C => "C11",
            Self::Cpp => "C++17",
            Self::Python => "Python 3.12",
        }
    }

    /// Function problems: the student's file, which the driver includes or imports.
    fn solution(self) -> &'static str {
        match self {
            Self::C => "solution.c",
            Self::Cpp => "solution.cpp",
            Self::Python => "solution.py",
        }
    }

    fn source(self) -> &'static str {
        match self {
            Self::C => "main.c",
            Self::Cpp => "main.cpp",
            Self::Python => "main.py",
        }
    }

    /// What the build leaves for running: a binary, or the checked source.
    fn program(self) -> &'static str {
        match self {
            Self::C | Self::Cpp => "main",
            Self::Python => "main.py",
        }
    }

    /// The command that runs `program()` (in the sandbox's working directory).
    fn run_args(self) -> Vec<String> {
        match self {
            Self::C | Self::Cpp => vec!["main".into()],
            // -B: no .pyc next to the source (the directory is thrown away anyway).
            Self::Python => vec![PYTHON.into(), "-B".into(), "main.py".into()],
        }
    }
}

#[derive(Clone, Copy)]
enum Build<'a> {
    Program {
        lang: Lang,
        code: &'a str,
    },
    WithDriver {
        lang: Lang,
        solution: &'a str,
        driver: &'a str,
    },
    /// Checks only (the starter against the driver): the output is for the staff.
    SyntaxWithDriver {
        lang: Lang,
        solution: &'a str,
        driver: &'a str,
    },
    /// The driver isn't even in the sandbox: safe to show to whoever wrote the code.
    SyntaxAlone {
        lang: Lang,
        solution: &'a str,
    },
}

impl<'a> Build<'a> {
    fn driver(self) -> Option<&'a str> {
        match self {
            Self::WithDriver { driver, .. } | Self::SyntaxWithDriver { driver, .. } => Some(driver),
            Self::Program { .. } | Self::SyntaxAlone { .. } => None,
        }
    }

    fn lang(self) -> Lang {
        match self {
            Self::Program { lang, .. }
            | Self::WithDriver { lang, .. }
            | Self::SyntaxWithDriver { lang, .. }
            | Self::SyntaxAlone { lang, .. } => lang,
        }
    }

    /// The driver reaches the compiler through a pipe (`feeder`): C and C++.
    fn piped(self) -> bool {
        self.driver().is_some() && self.lang() != Lang::Python
    }

    /// What the build leaves for running.
    fn left(self) -> Vec<&'static str> {
        match self {
            Self::Program { lang, .. } => vec![lang.program()],
            Self::WithDriver {
                lang: Lang::Python, ..
            } => vec!["main.py", "solution.py"],
            Self::WithDriver { .. } => vec!["main"],
            Self::SyntaxWithDriver { .. } | Self::SyntaxAlone { .. } => vec![],
        }
    }
}

const GCC_FLAGS: [&str; 3] = ["-O2", "-pipe", "-DONLINE_JUDGE"];
/// Without -pipe: cc1plus, which holds the driver, has exited before the
/// assembler (which runs the solution's `.incbin`s) starts.
const DRIVER_GCC_FLAGS: [&str; 2] = ["-O2", "-DONLINE_JUDGE"];

async fn compile(gj: &GoJudge, base: &str, build: Build<'_>) -> Result<RunResult> {
    let cmd = compiler(build);
    match build.driver() {
        Some(driver) if build.piped() => {
            gj.run_piped(base, feeder(build.lang(), driver), cmd).await
        }
        _ => gj.run(base, cmd).await,
    }
}

/// How the driver reaches g++: through a pipe, from `cat` in a sandbox of its
/// own. The compiling sandbox has no driver file, so what the solution can make
/// the compiler read (`#include`, `__has_include`, `asm(".incbin")`, /dev/stdin)
/// finds nothing: cc1plus reads the pipe to its end before looking at the solution.
fn feeder(lang: Lang, driver: &str) -> Cmd {
    let file = lang.source();
    Cmd {
        args: vec!["/bin/cat".into(), file.into()],
        env: vec![ENV.into()],
        files: [
            StdFile::Content {
                content: String::new(),
            },
            StdFile::Piped,
            StdFile::Collector {
                name: "stderr",
                max: 4096,
                pipe: true,
            },
        ],
        cpu_limit: 5 * SEC,
        clock_limit: 30 * SEC,
        memory_limit: 64 * MB,
        stack_limit: 8 * MB,
        proc_limit: 1,
        // So that compiler messages (for the staff) say main.cpp, not <stdin>.
        copy_in: HashMap::from([(
            file.into(),
            CopyIn::Content {
                content: format!("#line 1 \"{file}\"\n{driver}"),
            },
        )]),
        copy_out: vec![],
        copy_out_cached: vec![],
    }
}

fn compiler(build: Build) -> Cmd {
    let (args, sources, cached): (Vec<&str>, Vec<(&str, &str)>, Vec<&str>) = match build {
        Build::Program { lang, code } => {
            let args = match lang {
                Lang::C => [
                    &["/usr/bin/gcc", "-std=gnu11"][..],
                    &GCC_FLAGS,
                    &["-o", "main", "main.c", "-lm"],
                ]
                .concat(),
                Lang::Cpp => [
                    &["/usr/bin/g++", "-std=gnu++17"][..],
                    &GCC_FLAGS,
                    &["-o", "main", "main.cpp"],
                ]
                .concat(),
                // Only a syntax check: a SyntaxError is a CE, as in the compiled languages.
                Lang::Python => vec![PYTHON, "-m", "py_compile", "main.py"],
            };
            (args, vec![(lang.source(), code)], vec![lang.program()])
        }
        _ if build.lang() == Lang::Python => python_with_driver(build),
        _ => c_with_driver(build),
    };
    let prelude = match build {
        Build::Program { .. } => None,
        _ => match build.lang() {
            Lang::C => Some(C_PRELUDE),
            Lang::Cpp => Some(PRELUDE),
            Lang::Python => None,
        },
    };

    let mut copy_in: HashMap<String, CopyIn> = sources
        .iter()
        .map(|&(name, content)| {
            let content = content.to_string();
            (name.to_string(), CopyIn::Content { content })
        })
        .collect();
    if let Some(prelude) = prelude {
        let content = prelude.to_string();
        copy_in.insert("prelude.h".into(), CopyIn::Content { content });
    }

    Cmd {
        args: args.into_iter().map(String::from).collect(),
        env: vec![ENV.into()],
        files: [
            if build.piped() {
                StdFile::Piped
            } else {
                StdFile::Content {
                    content: String::new(),
                }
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
        copy_in,
        copy_out: vec!["stdout", "stderr"],
        copy_out_cached: cached,
    }
}

/// Function problems in C or C++: (compiler arguments, sources, cached outputs).
fn c_with_driver<'a>(
    build: Build<'a>,
) -> (
    Vec<&'static str>,
    Vec<(&'static str, &'a str)>,
    Vec<&'static str>,
) {
    let (solution, output) = match build {
        Build::Program { .. } => unreachable!("whole programs are built by compiler()"),
        Build::WithDriver { solution, .. } => (solution, true),
        Build::SyntaxWithDriver { solution, .. } | Build::SyntaxAlone { solution, .. } => {
            (solution, false)
        }
    };
    let lang = build.lang();
    let piped = build.piped();
    let mut args = match lang {
        Lang::C => vec!["/usr/bin/gcc", "-std=gnu11"],
        _ => vec!["/usr/bin/g++", "-std=gnu++17"],
    };
    args.extend_from_slice(if piped {
        &DRIVER_GCC_FLAGS[..]
    } else {
        &GCC_FLAGS[..]
    });
    if lang == Lang::Cpp {
        args.extend(["-include", CPP_HEADER]);
    }
    args.extend(["-include", "prelude.h"]);
    if output {
        args.extend(["-o", "main"]);
    } else {
        args.push("-fsyntax-only");
    }
    // The driver, from `feeder`, includes the solution.
    if piped {
        args.extend(["-x", if lang == Lang::C { "c" } else { "c++" }, "-"]);
    } else {
        args.push(lang.solution());
    }
    if output && lang == Lang::C {
        args.push("-lm");
    }
    (args, vec![(lang.solution(), solution)], build.left())
}

/// Function problems in Python: only a syntax check, of the solution alone unless
/// this is a check (whose output is for the staff). The driver is copied in to be
/// kept for running: nothing of it shows in the student's messages.
fn python_with_driver<'a>(
    build: Build<'a>,
) -> (
    Vec<&'static str>,
    Vec<(&'static str, &'a str)>,
    Vec<&'static str>,
) {
    match build {
        Build::WithDriver {
            solution, driver, ..
        } => (
            vec![PYTHON, "-m", "py_compile", "solution.py"],
            vec![("solution.py", solution), ("main.py", driver)],
            build.left(),
        ),
        Build::SyntaxWithDriver {
            solution, driver, ..
        } => (
            vec![PYTHON, "-m", "py_compile", "solution.py", "main.py"],
            vec![("solution.py", solution), ("main.py", driver)],
            vec![],
        ),
        Build::SyntaxAlone { solution, .. } => (
            vec![PYTHON, "-m", "py_compile", "solution.py"],
            vec![("solution.py", solution)],
            vec![],
        ),
        Build::Program { .. } => unreachable!("whole programs are built by compiler()"),
    }
}

/// A function solution didn't build with the driver. The compiler's output
/// from that build quotes the driver, so the solution is compiled on its own.
async fn explain_to_student(
    gj: &GoJudge,
    base: &str,
    lang: Lang,
    code: &str,
    verified: bool,
) -> Result<Outcome> {
    let alone = compile(
        gj,
        base,
        Build::SyntaxAlone {
            lang,
            solution: code,
        },
    )
    .await?;
    if !alone.exited_ok() {
        if !alone.is_program_failure() {
            bail!(
                "compiling the solution alone: {} {}",
                alone.status,
                alone.error
            );
        }
        return Ok(compile_error(&alone, None));
    }
    // Fine on its own. The student's fault only if the driver is known to work.
    Ok(if verified {
        Outcome {
            verdict: "CE",
            score: Some(0),
            time_ms: None,
            memory_kb: None,
            message: Some(MISMATCH.into()),
            cases: vec![],
        }
    } else {
        system_error(UNVERIFIED.into())
    })
}

/// What the build left in go-judge's file store, (name, file id); freed on drop, so
/// also when judging fails or is cancelled.
struct CachedExe {
    gj: GoJudge,
    base: String,
    files: Vec<(String, String)>,
}

impl Drop for CachedExe {
    fn drop(&mut self) {
        for (_, id) in std::mem::take(&mut self.files) {
            let (gj, base) = (self.gj.clone(), self.base.clone());
            tokio::spawn(async move {
                if let Err(e) = gj.delete_file(&base, &id).await {
                    tracing::warn!("could not delete cached file {id}: {e:#}");
                }
            });
        }
    }
}

fn compile_error(compiled: &RunResult, heading: Option<&str>) -> Outcome {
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
    if let Some(heading) = heading {
        out = format!("{heading}\n{out}");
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
    lang: Lang,
    exe: &[(String, String)],
    problem: &Problem,
    cases: &[Testcase],
    job: &Job,
) -> Result<Vec<CaseResult>> {
    let is_check = job.is_check;
    let cpu = problem.time_limit_ms as u64 * 1_000_000;
    let memory = problem.memory_limit_kb as u64 * 1024;
    let mut results = Vec::with_capacity(cases.len());
    let mut room = CHECK_OUTPUT_MAX;
    let mut idled = 0;

    for case in cases {
        // Generous enough for correct output, small enough to stop runaway printing.
        // Without an answer, whatever can still become one.
        let stdout_max = match &case.output {
            Some(expected) => (expected.len() as u64 * 2 + MB).min(64 * MB),
            None => ANSWER_MAX as u64,
        };
        let queued = host::queued();
        let r = gj
            .run(
                base,
                Cmd {
                    args: lang.run_args(),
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
                    copy_in: exe
                        .iter()
                        .map(|(name, id)| {
                            (
                                name.clone(),
                                CopyIn::Cached {
                                    file_id: id.clone(),
                                },
                            )
                        })
                        .collect(),
                    copy_out: if is_check {
                        vec!["stdout", "stderr"]
                    } else {
                        vec!["stdout"]
                    },
                    copy_out_cached: vec![],
                },
            )
            .await?;

        let queued = match (queued, host::queued()) {
            (Some(before), Some(after)) => after.saturating_sub(before),
            _ => 0,
        };

        let verdict = case_verdict(&r, case.output.as_deref())?;
        let (actual_output, stderr) = if is_check {
            for_staff(&r, verdict, case.output.is_some(), &mut room)
        } else {
            (None, None)
        };
        results.push(CaseResult {
            testcase_id: case.id,
            verdict,
            time_ms: (r.time / 1_000_000) as i32,
            memory_kb: (r.memory / 1024) as i32,
            actual_output,
            stderr,
        });
        // A program that waits would hold this slot for up to the wall-clock limit in every
        // case, over three times what the slowest honest one needs. Its input is all there,
        // so it waits for nothing: past the budget the cases left count as TLE too (stored,
        // as the site counts the rows). Not in checks: the staff want every case.
        idled += idle(&r, queued);
        if !is_check && idled >= idle_budget(cpu) {
            info!(
                submission = job.id,
                idle_ms = idled / 1_000_000,
                ran = results.len(),
                "waits instead of computing, stopped"
            );
            results.extend(cases[results.len()..].iter().map(|case| CaseResult {
                testcase_id: case.id,
                verdict: Some("TLE"),
                time_ms: 0,
                memory_kb: 0,
                actual_output: None,
                stderr: None,
            }));
            break;
        }
    }
    Ok(results)
}

/// Time a run spent waiting of its own accord (sleep, a deadlock): neither computing, nor
/// ready to but `queued` for a CPU on a busy host (host.rs), beyond what any run has.
fn idle(r: &RunResult, queued: u64) -> u64 {
    r.run_time
        .saturating_sub(r.time)
        .saturating_sub(queued)
        .saturating_sub(IDLE_GRACE)
}

/// How long a submission may wait in all its cases together: what a program killed by
/// the wall clock (clock_limit) in one case has at least waited.
fn idle_budget(cpu_limit: u64) -> u64 {
    cpu_limit * 2 + SEC
}

/// What a check keeps of one case: (output, stderr).
fn for_staff(
    r: &RunResult,
    verdict: Option<&str>,
    has_answer: bool,
    room: &mut usize,
) -> (Option<String>, Option<String>) {
    if verdict == Some("AC") {
        return (None, None);
    }
    let get = |name: &str| r.files.get(name).map(String::as_str).unwrap_or_default();
    let preview = |s: &str| truncate(&s.replace('\0', "␀"), PREVIEW_MAX_CHARS);
    let out = get("stdout");
    let stderr = Some(get("stderr")).filter(|s| !s.is_empty()).map(preview);

    let actual = if has_answer || verdict.is_some() {
        Some(preview(out))
    } else if out.contains('\0') || out.len() > ANSWER_MAX.min(*room) {
        // Can't become an answer, and half an answer would be worse than none.
        None
    } else {
        *room -= out.len();
        Some(out.to_string())
    };
    (actual, stderr)
}

/// Ok(None): ran fine, nothing to compare with.
fn case_verdict(r: &RunResult, expected: Option<&str>) -> Result<Option<&'static str>> {
    // Checked first: past the limit the program keeps running (and usually
    // times out); the oversized output is the real problem, so report that.
    if r.overflowed("stdout") {
        return Ok(Some("OLE"));
    }
    if r.exited_ok() {
        let stdout = r.files.get("stdout").map(String::as_str).unwrap_or("");
        return Ok(expected.map(|expected| {
            if same_output(stdout, expected) {
                "AC"
            } else {
                "WA"
            }
        }));
    }
    if !r.is_program_failure() {
        bail!("running a test case: {} {}", r.status, r.error);
    }
    Ok(Some(match r.status.as_str() {
        "Time Limit Exceeded" => "TLE",
        "Memory Limit Exceeded" => "MLE",
        "Output Limit Exceeded" => "OLE",
        _ => "RE",
    }))
}

/// Overall verdict = AC if every case passed, else the first failing case's
/// verdict. Score = share of passed cases (0–100). Time / memory = maxima.
pub fn aggregate(cases: Vec<CaseResult>) -> Outcome {
    let total = cases.len().max(1);
    // A case without an answer isn't a failure, but doesn't count as passed.
    let passed = cases.iter().filter(|c| c.verdict == Some("AC")).count();
    let verdict = cases
        .iter()
        .filter_map(|c| c.verdict)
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

    #[test]
    fn waiting_is_not_computing() {
        let r = |time, run_time| RunResult {
            time,
            run_time,
            ..Default::default()
        };
        let ms = SEC / 1000;
        assert_eq!(idle(&r(SEC, SEC + 2 * ms), 0), 0, "computing");
        assert_eq!(idle(&r(SEC, 4 * SEC), 3 * SEC), 0, "short of CPU");
        assert_eq!(idle(&r(SEC, 2 * SEC), 9 * SEC), 0);
        assert_eq!(idle(&r(0, 3900 * ms), 0), 3850 * ms, "asleep");
        // Killed by the wall clock without having computed: one case is enough.
        for limit in [100 * ms, SEC, 10 * SEC] {
            assert!(idle(&r(ms, 3 * limit + SEC), 0) >= idle_budget(limit));
        }
    }

    fn case(verdict: &'static str, time_ms: i32) -> CaseResult {
        CaseResult {
            testcase_id: 1,
            verdict: Some(verdict),
            time_ms,
            memory_kb: 100,
            actual_output: None,
            stderr: None,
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
        let v = |r: RunResult| case_verdict(&r, Some("3")).unwrap().unwrap();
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
                case_verdict(&ran(status, 0, "3", &[]), Some("3")).is_err(),
                "{status}"
            );
        }
    }

    #[test]
    fn a_case_without_an_answer_never_makes_a_check_pass() {
        let mut open = case("AC", 1);
        open.verdict = None;
        let o = aggregate(vec![case("AC", 1), open]);
        assert_eq!((o.verdict, o.score), ("AC", Some(50)));
        let ok = ran("Accepted", 0, "3", &[]);
        assert_eq!(case_verdict(&ok, None).unwrap(), None);
    }

    fn files(cmd: &Cmd) -> Vec<String> {
        let mut files: Vec<_> = cmd.copy_in.keys().cloned().collect();
        files.sort();
        files
    }

    #[test]
    fn the_student_visible_build_has_no_driver() {
        for (lang, expected) in [
            (Lang::Cpp, &["prelude.h", "solution.cpp"][..]),
            (Lang::C, &["prelude.h", "solution.c"][..]),
            (Lang::Python, &["solution.py"][..]),
        ] {
            let cmd = compiler(Build::SyntaxAlone {
                lang,
                solution: "int f();",
            });
            assert_eq!(files(&cmd), expected);
        }
    }

    #[test]
    fn the_driver_is_never_a_file_where_the_solution_compiles() {
        for (lang, solution, x, file) in [
            (Lang::Cpp, "solution.cpp", "c++", "main.cpp"),
            (Lang::C, "solution.c", "c", "main.c"),
        ] {
            for build in [
                Build::WithDriver {
                    lang,
                    solution: "s",
                    driver: "DRIVER",
                },
                Build::SyntaxWithDriver {
                    lang,
                    solution: "s",
                    driver: "DRIVER",
                },
            ] {
                let cmd = compiler(build);
                assert_eq!(files(&cmd), ["prelude.h", solution]);
                let dash = cmd.args.iter().position(|a| a == "-").unwrap();
                assert_eq!(cmd.args[dash - 2..=dash], ["-x", x, "-"]);
                assert!(matches!(cmd.files[0], StdFile::Piped));
                assert!(
                    !cmd.args.contains(&"-pipe".into()),
                    "cc1 must be gone before `as` runs"
                );
                let json = serde_json::to_string(&cmd).unwrap();
                assert!(!json.contains("DRIVER"));
                assert!(json.starts_with(r#"{"args""#) && json.contains(r#""files":[null,"#));

                let feed = feeder(lang, "DRIVER");
                assert!(matches!(feed.files[1], StdFile::Piped));
                assert_eq!(feed.args, ["/bin/cat", file]);
                assert!(serde_json::to_string(&feed).unwrap().contains("DRIVER"));
            }
        }
    }

    #[test]
    fn python_checks_only_the_solution_for_students() {
        let build = Build::WithDriver {
            lang: Lang::Python,
            solution: "s",
            driver: "DRIVER",
        };
        assert!(!build.piped());
        let cmd = compiler(build);
        assert_eq!(cmd.args, [PYTHON, "-m", "py_compile", "solution.py"]);
        assert_eq!(files(&cmd), ["main.py", "solution.py"]);
        assert_eq!(cmd.copy_out_cached, ["main.py", "solution.py"]);
        assert!(matches!(cmd.files[0], StdFile::Content { .. }));
        // A check of the starter also checks the driver: that output is for the staff.
        let check = compiler(Build::SyntaxWithDriver {
            lang: Lang::Python,
            solution: "s",
            driver: "DRIVER",
        });
        assert_eq!(check.args[3..], ["solution.py", "main.py"]);
        assert!(check.copy_out_cached.is_empty());
    }

    #[test]
    fn each_language_builds_and_runs_with_its_toolchain() {
        let build = |lang| compiler(Build::Program { lang, code: "x" });
        let c = build(Lang::C);
        assert_eq!(c.args[..2], ["/usr/bin/gcc", "-std=gnu11"]);
        assert!(c.args.ends_with(&["main.c".into(), "-lm".into()]));
        assert_eq!(c.copy_out_cached, ["main"]);
        let cpp = build(Lang::Cpp);
        assert_eq!(cpp.args[..2], ["/usr/bin/g++", "-std=gnu++17"]);
        assert_eq!(cpp.copy_out_cached, ["main"]);
        assert!(
            !cpp.copy_in.contains_key("prelude.h"),
            "whole programs bring their own headers"
        );
        let py = build(Lang::Python);
        assert_eq!(py.args, [PYTHON, "-m", "py_compile", "main.py"]);
        assert_eq!(py.copy_out_cached, ["main.py"]);
        assert_eq!(Lang::Python.run_args(), [PYTHON, "-B", "main.py"]);
        assert_eq!(Lang::C.run_args(), ["main"]);
        // Function problems: each language with its own compiler and prelude.
        let f = |lang| {
            compiler(Build::WithDriver {
                lang,
                solution: "s",
                driver: "d",
            })
        };
        let cpp = f(Lang::Cpp);
        assert_eq!(cpp.args[..2], ["/usr/bin/g++", "-std=gnu++17"]);
        assert!(
            matches!(&cpp.copy_in["prelude.h"], CopyIn::Content { content } if content == PRELUDE)
        );
        let c = f(Lang::C);
        assert_eq!(c.args[..2], ["/usr/bin/gcc", "-std=gnu11"]);
        assert!(c.args.ends_with(&["-".into(), "-lm".into()]));
        assert!(
            matches!(&c.copy_in["prelude.h"], CopyIn::Content { content } if content == C_PRELUDE)
        );
        assert_eq!(c.copy_out_cached, ["main"]);
        assert_eq!(Lang::parse("java"), None);
    }

    #[test]
    fn check_outputs_are_whole_or_absent() {
        let mut room = 5;
        let keep = |out: &str, room: &mut usize| {
            for_staff(&ran("Accepted", 0, out, &[]), None, false, room).0
        };
        assert_eq!(keep("1234", &mut room).as_deref(), Some("1234"));
        assert_eq!(keep("12", &mut room), None);
        assert_eq!(keep("\0", &mut room), None);
        assert_eq!(keep("", &mut room).as_deref(), Some(""));
    }

    #[test]
    fn truncate_respects_char_boundaries() {
        assert_eq!(truncate("錯誤錯誤", 2), "錯誤\n…（已截斷）");
        assert_eq!(truncate("ok", 10), "ok");
    }
}
