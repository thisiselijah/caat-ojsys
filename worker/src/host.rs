//! How busy this host is: whether a program that used little CPU time was waiting of
//! its own accord, or for a CPU. Read before and after a run (judge.rs, run_cases).

use std::fs;
use std::path::PathBuf;
use std::sync::LazyLock;

/// Another folder in the tests; in a container /proc still tells about the whole host.
static PROC: LazyLock<PathBuf> =
    LazyLock::new(|| std::env::var_os("HOST_PROC").map_or_else(|| "/proc".into(), PathBuf::from));

/// Nanoseconds programs on this host have been ready to run without running, so far: in
/// a CPU's queue, or on a virtual CPU the hypervisor gave to another machine (steal).
/// Over all of them, so between two readings it is at least what any one program lost.
/// None: not Linux, or not told.
pub fn queued() -> Option<u64> {
    let read = |name: &str| fs::read_to_string(PROC.join(name)).ok();
    Some(run_delay(&read("schedstat")?)? + steal(&read("stat")?).unwrap_or(0))
}

/// /proc/schedstat, "cpu<N>" lines: the 8th number is the time spent waiting to run.
fn run_delay(schedstat: &str) -> Option<u64> {
    schedstat
        .lines()
        .filter(|l| l.starts_with("cpu"))
        .map(|l| l.split_whitespace().nth(8)?.parse::<u64>().ok())
        .reduce(|a, b| Some(a? + b?))?
}

/// /proc/stat, the "cpu" line: the 8th number, in hundredths of a second.
fn steal(stat: &str) -> Option<u64> {
    let ticks: u64 = stat
        .lines()
        .next()?
        .split_whitespace()
        .nth(8)?
        .parse()
        .ok()?;
    Some(ticks * 10_000_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_proc() {
        let schedstat = "version 15\ntimestamp 4370365615\n\
            cpu0 0 0 0 0 0 0 513915745704 108005873826 5890470\n\
            domain0 f 0 0 0 0 0 0 9 9 9\n\
            cpu1 0 0 0 0 0 0 505976423938 105138426267 5826040\n";
        assert_eq!(run_delay(schedstat), Some(213_144_300_093));
        assert_eq!(run_delay("version 15\n"), None);
        assert_eq!(run_delay("cpu0 0 0\n"), None);
        let stat = "cpu  114949 260 62453 29856542 7900 0 10311 7 0 0\ncpu0 1 1 1 1 1 1 1 1 0 0\n";
        assert_eq!(steal(stat), Some(70_000_000));
    }
}
