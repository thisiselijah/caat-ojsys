export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 256;

/** Why this can't be the new password, or null. */
export function newPasswordError(password: string, confirm: string): string | null {
  if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
    return `密碼長度需為 ${PASSWORD_MIN}–${PASSWORD_MAX} 字元`;
  }
  return password === confirm ? null : "兩次輸入的密碼不一致";
}
