// The order of the account table. No imports, so that e2e/account-sort.test.mjs runs the
// real function.

export type SortKey = "identity" | "lastLogin";
export type Sort = { by: SortKey; reversed: boolean };
/** `rank`: of the identity, 教師 0, 助教 1, 學生 2. `lastLogin`: in ms; null = none on record. */
export type Sortable = { id: number; rank: number; lastLogin: number | null };

export const DEFAULT_SORT: Sort = { by: "lastLogin", reversed: false };

/** The first click on a column sorts by it, the next ones turn it around. */
export const nextSort = (now: Sort, by: SortKey): Sort => ({ by, reversed: now.by === by && !now.reversed });

/**
 * lastLogin: the latest first. identity: 教師, 助教, 學生, and in each the latest login
 * first, whichever way it is turned. Accounts without a login come last, both ways.
 */
export function sortAccounts<T extends Sortable>(rows: readonly T[], { by, reversed }: Sort): T[] {
  const byLogin = (a: T, b: T, turned: boolean) => {
    if (a.lastLogin === null || b.lastLogin === null) return Number(a.lastLogin === null) - Number(b.lastLogin === null);
    return turned ? a.lastLogin - b.lastLogin : b.lastLogin - a.lastLogin;
  };
  return [...rows].sort(
    (a, b) =>
      (by === "identity" ? (reversed ? b.rank - a.rank : a.rank - b.rank) || byLogin(a, b, false) : byLogin(a, b, reversed)) ||
      a.id - b.id,
  );
}
