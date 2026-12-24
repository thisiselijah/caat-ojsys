// What a password someone chooses must meet. Not marked "server-only" so that
// scripts/create-user.ts and set-password.ts can use it, but never import it from a
// client component: it brings the whole list of weak passwords.
import type { Identity } from "../db/schema.ts";
import { PASSWORD_MAX, passwordMin } from "./password-rules.ts";
import { WEAK_PASSWORDS } from "./weak-passwords.ts";

/** Shorter account names turn up in good passwords by chance. */
const ACCOUNT_PART_MIN = 4;

/** Why this can't be the new password of `user`, or null. Existing passwords are never checked. */
export function weakPasswordError(password: string, user: { account: string; identity: Identity }): string | null {
  const min = passwordMin(user.identity);
  if (password.length < min || password.length > PASSWORD_MAX) {
    return `${user.identity === "teacher" ? "教師的" : ""}密碼長度需為 ${min}–${PASSWORD_MAX} 字元`;
  }
  const folded = password.normalize("NFKC").toLowerCase(); // NFKC: as it is hashed
  if (WEAK_PASSWORDS.has(folded)) return "這個密碼太常見，很容易被猜到，請換一個";
  const account = user.account.toLowerCase();
  if (account.includes(folded) || (account.length >= ACCOUNT_PART_MIN && folded.includes(account))) {
    return "密碼不能包含帳號，也不能是帳號的一部分";
  }
  return null;
}

/** The same, for a form where it is typed twice. */
export function newPasswordError(
  password: string,
  confirm: string,
  user: { account: string; identity: Identity },
): string | null {
  return weakPasswordError(password, user) ?? (password === confirm ? null : "兩次輸入的密碼不一致");
}
