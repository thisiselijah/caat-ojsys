// Limits for problem fields (the DB only checks > 0).
export const TITLE_MAX = 200;
export const DESCRIPTION_MAX = 50_000;

export const TIME_LIMIT_MS = { min: 100, max: 10_000, default: 1000 };
// Shown and entered in MB, stored in KB (problems.memory_limit_kb).
export const MEMORY_LIMIT_MB = { min: 16, max: 1024, default: 256 };

// Test data is stored in the DB as text. Each side of a case is capped so one
// upload fits in the Server Action body limit (next.config.ts: 8 MB).
export const TESTCASE_MAX_BYTES = 3 * 1024 * 1024;
export const TESTCASES_MAX = 100;

// Subtasks (subtasks table; testcases.group_name names a case's).
export const SUBTASK_NAME_MAX = 50;
export const SUBTASK_WEIGHT_MAX = 1000;
export const SUBTASKS_MAX = 50;
