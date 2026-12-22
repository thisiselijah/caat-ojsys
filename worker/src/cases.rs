//! Test cases kept in memory between submissions: a class sends the same few problems,
//! whose cases (tens of MB for some) would be read from the database every time.
//!
//! The key holds the problem's `judge_revision`, which a trigger raises with every change
//! to its cases (drizzle/0000_baseline.sql). The caller reads the revision first and the
//! cases after it, so what is stored under a revision is never older than it.
//!
//! No effect on the times students get: those are the CPU time of their program alone,
//! which starts after its input has been handed to the sandbox, from here or not.

use std::sync::{Arc, Mutex};

use crate::db::Testcase;

/// Problems larger than this are read every time; the least recently used make room.
const MAX_BYTES: usize = 128 << 20;

#[derive(Default)]
pub struct Cache {
    /// The most recently used last.
    entries: Mutex<Vec<Entry>>,
}

struct Entry {
    problem_id: i32,
    revision: i32,
    bytes: usize,
    cases: Arc<Vec<Testcase>>,
}

impl Cache {
    pub fn get(&self, problem_id: i32, revision: i32) -> Option<Arc<Vec<Testcase>>> {
        let mut entries = self.entries.lock().unwrap();
        let at = entries
            .iter()
            .position(|e| e.problem_id == problem_id && e.revision == revision)?;
        let entry = entries.remove(at);
        let cases = entry.cases.clone();
        entries.push(entry);
        Some(cases)
    }

    pub fn put(&self, problem_id: i32, revision: i32, cases: &Arc<Vec<Testcase>>) {
        self.put_within(MAX_BYTES, problem_id, revision, cases);
    }

    fn put_within(&self, max: usize, problem_id: i32, revision: i32, cases: &Arc<Vec<Testcase>>) {
        let bytes = cases
            .iter()
            .map(|c| {
                size_of::<Testcase>() + c.input.len() + c.output.as_ref().map_or(0, String::len)
            })
            .sum();
        let mut entries = self.entries.lock().unwrap();
        entries.retain(|e| e.problem_id != problem_id);
        if bytes > max {
            return;
        }
        let mut total: usize = bytes + entries.iter().map(|e| e.bytes).sum::<usize>();
        while total > max {
            total -= entries.remove(0).bytes;
        }
        entries.push(Entry {
            problem_id,
            revision,
            bytes,
            cases: cases.clone(),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cases(input_len: usize) -> Arc<Vec<Testcase>> {
        Arc::new(vec![Testcase {
            id: 1,
            input: "x".repeat(input_len),
            output: Some(String::new()),
        }])
    }

    #[test]
    fn a_new_revision_is_a_miss_and_replaces_the_old() {
        let cache = Cache::default();
        cache.put(1, 5, &cases(10));
        assert!(cache.get(1, 5).is_some());
        assert!(cache.get(1, 6).is_none());
        assert!(cache.get(2, 5).is_none());
        cache.put(1, 6, &cases(20));
        assert!(cache.get(1, 5).is_none());
        assert_eq!(cache.get(1, 6).unwrap()[0].input.len(), 20);
    }

    #[test]
    fn the_least_recently_used_make_room() {
        let cache = Cache::default();
        let max = 3000;
        for problem in 1..=2 {
            cache.put_within(max, problem, 1, &cases(1000));
        }
        cache.get(1, 1).unwrap();
        cache.put_within(max, 3, 1, &cases(1000));
        assert!(cache.get(2, 1).is_none(), "used longest ago");
        assert!(cache.get(1, 1).is_some() && cache.get(3, 1).is_some());
        cache.put_within(max, 4, 1, &cases(5000));
        assert!(cache.get(4, 1).is_none(), "too large to keep");
        assert!(cache.get(1, 1).is_some(), "and pushes nothing out");
    }
}
