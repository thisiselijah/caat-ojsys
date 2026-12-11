import "server-only";
import { createHash } from "node:crypto";

/**
 * Password of an account a teacher makes straight from the invite list (for an exam
 * on a server that is up only that day, so students can't register beforehand):
 * the first 8 hex digits of the SHA-256 of the student ID as stored, in capitals.
 * Anyone who knows a student ID can work it out: the teacher chose this knowingly.
 */
export function defaultPassword(account: string): string {
  return createHash("sha256").update(account).digest("hex").slice(0, 8);
}
