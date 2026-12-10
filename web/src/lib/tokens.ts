import { createHash, randomBytes } from "node:crypto";

/** Unguessable URL-safe token (256 bits). */
export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

/** What we store in the DB instead of the raw token. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
