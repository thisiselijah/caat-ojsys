/** Student IDs are stored upper-case so "e24101234" and "E24101234" are one account. */
export function normalizeStudentId(input: string): string | null {
  const id = input.trim().toUpperCase();
  return /^[A-Z0-9]{4,20}$/.test(id) ? id : null;
}

/**
 * School mailbox for a student ID, e.g. E24101234 → e24101234@<domain>.
 * `domain` is the student_email_domain setting (see src/lib/settings.ts).
 */
export function studentEmail(studentId: string, domain: string | undefined): string {
  if (!domain) throw new Error("STUDENT_EMAIL_DOMAIN is not configured");
  return `${studentId.toLowerCase()}@${domain}`;
}
