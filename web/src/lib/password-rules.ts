// Lengths only, for forms as well. The whole check is src/lib/new-password.ts, on the server.
import type { Identity } from "../db/schema.ts";

export const PASSWORD_MIN = 8;
/** Teachers see every grade and problem. */
export const TEACHER_PASSWORD_MIN = 12;
export const PASSWORD_MAX = 256;

export const passwordMin = (identity: Identity) => (identity === "teacher" ? TEACHER_PASSWORD_MIN : PASSWORD_MIN);
