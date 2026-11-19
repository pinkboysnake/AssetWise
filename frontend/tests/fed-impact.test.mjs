import assert from "node:assert/strict";
import test from "node:test";
import { decisionReturns, decisionTrend, eventAssetCorrelations, policyCorrelations } from "../src/fedImpact.js";

test("policy windows separate pre-announcement, announcement and subsequent returns", () => {
  const rows = Array.from({ length: 27 }, (_, i) => ({
    date: `2024-01-${String(i + 1).padStart(2, "0")}`,
    close: 100 + i,
  }));
  const values = decisionReturns(rows.reverse(), "2024-01-07");
  assert.deepEqual(values.map(v => v.change), [
    105 / 100 - 1, 106 / 105 - 1, 111 / 106 - 1, 126 / 106 - 1,
  ]);
  assert.equal(values[2].end, "2024-01-12");
});

test("missing announcement or insufficient and invalid prices are not zero returns", () => {
  const data = [
    { date: "2024-09-17", close: null },
    { date: "2024-09-18", close: 200 },
  ];
  assert.deepEqual(decisionReturns(data, "2024-09-18"), Array(4).fill(null));
  assert.deepEqual(decisionReturns(data, "2024-09-19"), Array(4).fill(null));
});
test("daily trends align assets on calendar dates, preserve gaps and use the pre-decision close", () => {
  const dates = Array.from({ length: 30 }, (_, i) => `2024-01-${String(i + 1).padStart(2, "0")}`);
  const rows = dates.map((date, i) => ({ date, close: 100 + i }));
  const days = decisionTrend({ a: rows, b: rows.filter(r => r.date !== dates[8]) }, ["a", "b", "c"], dates[7]);
  assert.deepEqual([days[0].offset, days.at(-1).offset], [-5, 20]);
  assert.deepEqual(days[4].changes, [0, 0, null]);
  assert.equal(days[5].changes[0], 107 / 106 - 1);
  assert.equal(days[6].changes[1], null);
  assert.equal(days[7].changes[1], days[7].changes[0]);
  assert.deepEqual(decisionTrend({ a: rows }, ["a"], dates[0]), []);
});

test("policy correlations use signed bp and exclude future events and unfinished windows", () => {
  const rows = Array.from({ length: 28 }, (_, i) => ({
    date: `2024-01-${String(i + 1).padStart(2, "0")}`, close: 100,
  }));
  const events = [-25, 25, 50, -50].map((bp, i) => {
    const row = rows[3 + i * 7];
    row.close += bp / 10;
    return { date: row.date, bp };
  });
  const [windows] = policyCorrelations({ a: rows }, ["a"], events[2].date, events);
  assert.equal(windows[1].count, 3);
  assert.ok(Math.abs(windows[1].coefficient - 1) < 1e-10);
  assert.equal(windows[2].count, 2);
  assert.equal(windows[2].coefficient, null);
  const [flat] = policyCorrelations({ a: rows }, ["a"], events[2].date,
    events.map(e => ({ ...e, bp: 25 })));
  assert.equal(flat[1].coefficient, null);
});

test("asset correlations match daily return intervals and skip both sides of a missing quote", () => {
  const closes = [100, 110, 99, 99, 108.9, 108.9];
  const rows = values => values.map((close, i) => ({ date: `2024-01-0${i + 1}`, close }));
  const history = { a: rows(closes), b: rows([100, 90, 99, 99, null, 130]) };
  const symbols = ["a", "b"];
  const matrix = eventAssetCorrelations(decisionTrend(history, symbols, "2024-01-03"), symbols);
  assert.equal(matrix[0][1].count, 3);
  assert.equal(matrix[1][0].count, 3);
  assert.ok(Math.abs(matrix[0][1].coefficient + 1) < 1e-10);
  assert.ok(Math.abs(matrix[0][0].coefficient - 1) < 1e-10);
});
