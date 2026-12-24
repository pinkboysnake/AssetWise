import assert from "node:assert/strict";
import test from "node:test";
import { fundNavCandles } from "../src/fundNav.js";

function nav(date, close) {
  return { date, open: close, high: close, low: close, close, volume: 0 };
}

test("NAV candles use the previous available observation across non-valuation days and range boundaries", () => {
  const friday = nav("2026-12-18", 1.3025);
  const monday = nav("2026-12-21", 1.328);
  const tuesday = nav("2026-12-22", 1.319);
  const rows = [monday, tuesday];
  assert.deepEqual(fundNavCandles(rows, [friday, ...rows]), [
    { ...monday, open: 1.3025, low: 1.3025 },
    { ...tuesday, open: 1.328, high: 1.328 },
  ]);
  assert.equal(monday.open, monday.close);
});

test("the first published NAV stays flat if there is no earlier observation", () => {
  const first = nav("2026-12-18", 1.3025);
  assert.deepEqual(fundNavCandles([first], [first]), [first]);
  assert.deepEqual(fundNavCandles([], [first]), []);
});
