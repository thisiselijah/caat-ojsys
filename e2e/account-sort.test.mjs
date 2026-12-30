// The order of the account table (web/src/app/dashboard/accounts/account-sort.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SORT, nextSort, sortAccounts } from "../web/src/app/dashboard/accounts/account-sort.ts";

const rows = [
  { id: 1, rank: 0, lastLogin: 50 },
  { id: 2, rank: 2, lastLogin: null },
  { id: 3, rank: 2, lastLogin: 90 },
  { id: 4, rank: 1, lastLogin: 10 },
  { id: 5, rank: 2, lastLogin: 90 },
  { id: 6, rank: 0, lastLogin: null },
];
const ids = (sort) => sortAccounts(rows, sort).map((r) => r.id);

test("last login: the latest first, or last; no login on record is at the end both ways", () => {
  assert.deepEqual(ids(DEFAULT_SORT), [3, 5, 1, 4, 2, 6]);
  assert.deepEqual(ids({ by: "lastLogin", reversed: true }), [4, 1, 3, 5, 2, 6]);
});

test("identity: teachers, TAs, students, or back; the latest login first in each", () => {
  assert.deepEqual(ids({ by: "identity", reversed: false }), [1, 6, 4, 3, 5, 2]);
  assert.deepEqual(ids({ by: "identity", reversed: true }), [3, 5, 2, 4, 1, 6]);
});

test("a click sorts by the column, another turns it around", () => {
  const once = nextSort(DEFAULT_SORT, "identity");
  assert.deepEqual(once, { by: "identity", reversed: false });
  assert.deepEqual(nextSort(once, "identity"), { by: "identity", reversed: true });
  assert.deepEqual(nextSort(nextSort(once, "identity"), "identity"), once);
  assert.deepEqual(nextSort(DEFAULT_SORT, "lastLogin"), { by: "lastLogin", reversed: true });
});
