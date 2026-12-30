// The 24-hour time field (web/src/lib/time-input.ts). Runs the real function.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeTime } from "../web/src/lib/time-input.ts";

test("every minute of the day, with or without the colon and the leading zero", () => {
  for (let m = 0; m < 1440; m++) {
    const [h, min] = [Math.floor(m / 60), String(m % 60).padStart(2, "0")];
    const full = `${String(h).padStart(2, "0")}:${min}`;
    for (const typed of [full, `${h}:${min}`, full.replace(":", ""), `${h}${min}`, ` ${full} `, full.replace(":", "：")]) {
      assert.equal(normalizeTime(typed), full, typed);
    }
  }
});

test("what is no time stays as typed", () => {
  for (const typed of ["", "24:00", "12:60", "9", "12:5", "12:345", "9:30 PM", "-1:00", "12::30"]) assert.equal(normalizeTime(typed), typed);
});
