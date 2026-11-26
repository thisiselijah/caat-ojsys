//! Minimal client for the go-judge REST API (https://github.com/criyle/go-judge).
//! Only the parts the worker needs: POST /run with one command, DELETE /file/:id.

use std::collections::HashMap;
use std::time::Duration;

use anyhow::{Context, Result, bail};
use serde::{Deserialize, Serialize};
use serde_json::json;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// On top of a command's wall-clock limit: waiting in go-judge's own queue,
/// copying files in and out, transferring the output.
const RUN_OVERHEAD: Duration = Duration::from_secs(60);
const HEALTH_TIMEOUT: Duration = Duration::from_secs(10);
const DELETE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone)]
pub struct GoJudge {
    http: reqwest::Client,
}

/// One file in a command's stdin/stdout/stderr slots.
#[derive(Serialize)]
#[serde(untagged)]
pub enum StdFile {
    /// Fixed content (stdin).
    Content { content: String },
    /// Collected output. With `pipe`, it is read through a pipe instead of a
    /// file inside the sandbox, so it doesn't count against the program's
    /// memory; output past `max` is dropped and reported in `file_error`.
    Collector {
        name: &'static str,
        max: u64,
        pipe: bool,
    },
}

/// A file copied into the sandbox before the command runs.
#[derive(Serialize)]
#[serde(untagged)]
pub enum CopyIn {
    Content {
        content: String,
    },
    /// A file cached in go-judge by an earlier run (`copyOutCached`).
    Cached {
        #[serde(rename = "fileId")]
        file_id: String,
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cmd {
    pub args: Vec<String>,
    pub env: Vec<String>,
    pub files: [StdFile; 3],
    /// CPU time limit in nanoseconds.
    pub cpu_limit: u64,
    /// Wall clock limit in nanoseconds.
    pub clock_limit: u64,
    /// Bytes.
    pub memory_limit: u64,
    pub stack_limit: u64,
    pub proc_limit: u64,
    pub copy_in: HashMap<String, CopyIn>,
    pub copy_out: Vec<&'static str>,
    pub copy_out_cached: Vec<&'static str>,
}

#[derive(Deserialize, Debug, Default)]
pub struct FileError {
    #[serde(default)]
    pub name: String,
    #[serde(default, rename = "type")]
    pub kind: String,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    /// "Accepted", "Time Limit Exceeded", "Memory Limit Exceeded", "Output Limit Exceeded",
    /// "Nonzero Exit Status", "Signalled", "Dangerous Syscall", "File Error", "Internal Error".
    pub status: String,
    #[serde(default)]
    pub exit_status: i32,
    #[serde(default)]
    pub error: String,
    /// CPU time, nanoseconds.
    #[serde(default)]
    pub time: u64,
    /// Bytes.
    #[serde(default)]
    pub memory: u64,
    /// Contents as text: invalid UTF-8 arrives as U+FFFD (3 bytes each), so the
    /// length of these strings says nothing about the real output size.
    #[serde(default)]
    pub files: HashMap<String, String>,
    #[serde(default)]
    pub file_ids: HashMap<String, String>,
    #[serde(default)]
    pub file_error: Vec<FileError>,
}

impl RunResult {
    /// The program ended with exit code 0.
    ///
    /// Not the same as "Accepted": when a program exits normally but one of the
    /// collected streams (stderr, say) overflowed, go-judge replaces the status
    /// with "Output Limit Exceeded". A program killed by the kernel's file size
    /// limit has that status too, but a non-zero exit status.
    pub fn exited_ok(&self) -> bool {
        self.status == "Accepted"
            || (self.status == "Output Limit Exceeded" && self.exit_status == 0)
    }

    pub fn overflowed(&self, name: &str) -> bool {
        self.file_error
            .iter()
            .any(|e| e.name == name && e.kind == "CollectSizeExceeded")
    }

    /// The status is about the program. Anything else ("Internal Error",
    /// "File Error", a status we don't know) is the sandbox's problem.
    pub fn is_program_failure(&self) -> bool {
        matches!(
            self.status.as_str(),
            "Time Limit Exceeded"
                | "Memory Limit Exceeded"
                | "Output Limit Exceeded"
                | "Nonzero Exit Status"
                | "Signalled"
                | "Dangerous Syscall"
        )
    }
}

impl GoJudge {
    pub fn new() -> Result<Self> {
        Ok(Self {
            http: reqwest::Client::builder()
                .connect_timeout(CONNECT_TIMEOUT)
                .build()?,
        })
    }

    /// Runs one command. Transport problems are errors; a failing *program*
    /// is a normal result (look at `status`).
    pub async fn run(&self, base_url: &str, cmd: Cmd) -> Result<RunResult> {
        let timeout = Duration::from_nanos(cmd.clock_limit) + RUN_OVERHEAD;
        self.post_run(base_url, cmd, timeout).await
    }

    /// Can the sandbox start the compiler right now? This covers go-judge being
    /// down or hung, broken cgroups / containers, and a missing g++.
    pub async fn check_health(&self, base_url: &str) -> Result<()> {
        let cmd = Cmd {
            args: vec!["/usr/bin/g++".into(), "--version".into()],
            env: vec!["PATH=/usr/bin:/bin".into()],
            files: [
                StdFile::Content {
                    content: String::new(),
                },
                StdFile::Collector {
                    name: "stdout",
                    max: 4096,
                    pipe: true,
                },
                StdFile::Collector {
                    name: "stderr",
                    max: 4096,
                    pipe: true,
                },
            ],
            cpu_limit: 2_000_000_000,
            clock_limit: 5_000_000_000,
            memory_limit: 256 << 20,
            stack_limit: 64 << 20,
            proc_limit: 10,
            copy_in: HashMap::new(),
            copy_out: vec![],
            copy_out_cached: vec![],
        };
        let r = self.post_run(base_url, cmd, HEALTH_TIMEOUT).await?;
        if r.status != "Accepted" {
            bail!("g++ --version in the sandbox: {} {}", r.status, r.error);
        }
        Ok(())
    }

    async fn post_run(&self, base_url: &str, cmd: Cmd, timeout: Duration) -> Result<RunResult> {
        let url = format!("{}/run", base_url.trim_end_matches('/'));
        let res = self
            .http
            .post(&url)
            .timeout(timeout)
            .json(&json!({ "cmd": [cmd] }))
            .send()
            .await
            .with_context(|| format!("POST {url}"))?;
        if !res.status().is_success() {
            bail!(
                "POST {url}: HTTP {} {}",
                res.status(),
                res.text().await.unwrap_or_default()
            );
        }
        let mut results: Vec<RunResult> = res
            .json()
            .await
            .context("decoding go-judge /run response")?;
        results.pop().context("go-judge returned no result")
    }

    /// Frees a cached file (compiled program). Failures are only logged by the caller.
    pub async fn delete_file(&self, base_url: &str, file_id: &str) -> Result<()> {
        let url = format!("{}/file/{file_id}", base_url.trim_end_matches('/'));
        self.http
            .delete(&url)
            .timeout(DELETE_TIMEOUT)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }
}

/// True when go-judge had taken the request and the connection then broke (it
/// crashed or was restarted mid-run), as opposed to being unreachable or hung.
pub fn dropped_mid_request(error: &anyhow::Error) -> bool {
    error
        .chain()
        .filter_map(|e| e.downcast_ref::<reqwest::Error>())
        .any(|e| !e.is_connect() && !e.is_timeout() && !e.is_builder())
}
