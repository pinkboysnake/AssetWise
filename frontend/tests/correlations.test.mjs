import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CORRELATION_ASSETS,
  CORRELATION_BASES,
  CORRELATION_PERIODS,
  assetCorrelation,
  correlationMatrix,
  correlationStart,
  goldCorrelation,
  rankCorrelations,
} from "../src/correlations.js";

const asOf = new Date("2026-03-31T12:00:00Z");
const series = (
  values,
  dates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
) => values.map((close, index) => ({ date: dates[index], close }));

test("offers all requested assets and seven time windows", () => {
  assert.deepEqual(
    CORRELATION_ASSETS.map((asset) => asset.symbol),
    ["^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB"],
  );
  assert.deepEqual(
    CORRELATION_PERIODS.map((period) => period.months),
    [1, 3, 6, 12, 36, 60, 120],
  );
});

test("uses the 13-week Treasury yield rather than long-duration bonds", () => {
  const treasury = CORRELATION_ASSETS.find((asset) => asset.symbol === "^IRX");
  assert.equal(treasury.label, "美国3个月国债");
  assert.equal(treasury.measure, "yield-change");
  assert.ok(!CORRELATION_ASSETS.some((asset) => asset.symbol === "TLT"));
});

test("orders all six baselines as gold, S&P500, NAS100, BTC, short Treasury and DXY", () => {
  assert.deepEqual(
    CORRELATION_BASES.map((asset) => asset.symbol),
    ["GLD", "^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB"],
  );
});

test("correlates any two assets with Treasury yield changes on either axis", () => {
  const price = series([100, 101, 103.02, 101.9898]);
  const treasury = series([-0.01, 0, 0.02, 0.01]);
  const forward = assetCorrelation(price, treasury, 1, asOf, {
    yMeasure: "yield-change",
  });
  const reverse = assetCorrelation(treasury, price, 1, asOf, {
    xMeasure: "yield-change",
  });
  assert.ok(Math.abs(reverse.coefficient - 1) < 1e-12);
  assert.equal(forward.coefficient, reverse.coefficient);
  assert.deepEqual(
    reverse.points.map((point) => point.x),
    [1, 2, -1],
  );
});

test("builds a symmetric six-asset matrix with self-correlations and isolated errors", () => {
  const history = Object.fromEntries(
    CORRELATION_BASES.map((asset) => [
      asset.symbol,
      series([100, 101, 103.02, 101.9898]),
    ]),
  );
  history["^IRX"] = series([-0.01, 0, 0.02, 0.01]);
  const rows = correlationMatrix(history, 1, asOf);
  assert.equal(rows.length, 6);
  rows.forEach((row, rowIndex) => {
    assert.equal(row.cells.length, 6);
    assert.ok(Math.abs(row.cells[rowIndex].coefficient - 1) < 1e-12);
    row.cells.forEach((cell, columnIndex) => {
      assert.equal(
        cell.coefficient,
        rows[columnIndex].cells[rowIndex].coefficient,
      );
      assert.equal(cell.symbol, CORRELATION_BASES[columnIndex].symbol);
    });
  });
  const partial = correlationMatrix(history, 1, asOf, {
    "^IRX": "unavailable",
  });
  assert.ok(partial[4].cells.every((cell) => cell.error === "unavailable"));
  assert.ok(partial.every((row) => row.cells[4].error === "unavailable"));
  assert.equal(partial[0].cells[1].error, "");
});

test("correlates Treasury yield changes in basis points including zero and negative yields", () => {
  const result = goldCorrelation(
    series([100, 101, 103.02, 101.9898]),
    series([-0.01, 0, 0.02, 0.01]),
    1,
    asOf,
    "yield-change",
  );
  assert.equal(result.count, 3);
  assert.deepEqual(
    result.points.map((point) => point.y),
    [1, 2, -1],
  );
  assert.ok(Math.abs(result.coefficient - 1) < 1e-12);
  const flat = goldCorrelation(
    series([100, 101, 103.02, 101.9898]),
    series([0, 0, 0, 0]),
    1,
    asOf,
    "yield-change",
  );
  assert.equal(flat.count, 3);
  assert.equal(flat.coefficient, null);
});

test("uses calendar months with month-end and leap-year clamping", () => {
  assert.equal(correlationStart(1, asOf), "2026-02-28");
  assert.equal(
    correlationStart(1, new Date("2024-03-31T00:00:00Z")),
    "2024-02-29",
  );
  assert.equal(correlationStart(120, asOf), "2016-03-31");
});

test("correlates returns, not price levels, including positive and negative one", () => {
  const gold = series([100, 110, 99, 118.8]);
  const positive = goldCorrelation(
    gold,
    series([200, 220, 198, 237.6]),
    1,
    asOf,
  );
  const negative = goldCorrelation(gold, series([100, 90, 99, 79.2]), 1, asOf);
  assert.equal(positive.count, 3);
  assert.ok(Math.abs(positive.coefficient - 1) < 1e-12);
  assert.ok(Math.abs(negative.coefficient + 1) < 1e-12);
  assert.ok(Math.abs(positive.regression.m - 1) < 1e-12);
});

test("aligns common trading dates before returns so BTC weekends do not mismatch", () => {
  const gold = series(
    [100, 110, 99, 118.8],
    ["2026-03-06", "2026-03-09", "2026-03-10", "2026-03-11"],
  );
  const btc = series(
    [100, 105, 107, 110, 99, 118.8],
    [
      "2026-03-06",
      "2026-03-07",
      "2026-03-08",
      "2026-03-09",
      "2026-03-10",
      "2026-03-11",
    ],
  );
  const result = goldCorrelation(gold, btc, 1, asOf);
  assert.ok(Math.abs(result.coefficient - 1) < 1e-12);
  assert.equal(result.points[0].previous, "2026-03-06");
  assert.ok(Math.abs(result.points[0].y - 0.1) < 1e-12);
});

test("keeps the previous close outside the window but excludes future observations", () => {
  const dates = [
    "2026-02-27",
    "2026-03-02",
    "2026-03-03",
    "2026-03-04",
    "2026-04-01",
  ];
  const rows = series([100, 110, 99, 118.8, 200], dates);
  const result = goldCorrelation(rows, rows, 1, asOf);
  assert.equal(result.count, 3);
  assert.equal(result.start, "2026-02-27");
  assert.equal(result.end, "2026-03-04");
});

test("invalid prices, unordered dates and duplicate dates are handled deterministically", () => {
  const rows = [
    ...series([100, 110, 99, 118.8]),
    { date: "bad", close: 10 },
    { date: "2026-03-06", close: NaN },
    { date: "2026-03-07", close: 0 },
    { date: "2026-03-08", close: -2 },
    { date: "2026-03-02", close: 100 },
  ].reverse();
  const result = goldCorrelation(rows, rows, 1, asOf);
  assert.equal(result.count, 3);
  assert.ok(Math.abs(result.coefficient - 1) < 1e-12);
});

test("no overlap, insufficient samples and zero variance do not produce a fake coefficient", () => {
  assert.equal(goldCorrelation([], [], 1, asOf).coefficient, null);
  assert.equal(
    goldCorrelation(series([100, 110]), series([100, 110]), 1, asOf)
      .coefficient,
    null,
  );
  const result = goldCorrelation(
    series([100, 110, 99, 118.8]),
    series([100, 100, 100, 100]),
    1,
    asOf,
  );
  assert.equal(result.coefficient, null);
  assert.equal(result.reason, "收益率无波动");
});

test("does not turn a prolonged missing-data gap into a daily return", () => {
  const dates = ["2026-03-02", "2026-03-03", "2026-03-20", "2026-03-23"];
  const rows = series([100, 110, 99, 118.8], dates);
  const result = goldCorrelation(rows, rows, 1, asOf);
  assert.equal(result.count, 2);
  assert.ok(result.points.every((point) => point.date !== "2026-03-20"));
});

test("ranks by the selected window in descending signed order without mutating assets", () => {
  const assets = [
    {
      symbol: "negative",
      windows: [
        { months: 1, coefficient: -0.9 },
        { months: 12, coefficient: 0.8 },
      ],
    },
    {
      symbol: "positive",
      windows: [
        { months: 1, coefficient: 0.5 },
        { months: 12, coefficient: -0.3 },
      ],
    },
    {
      symbol: "zero",
      windows: [
        { months: 1, coefficient: 0 },
        { months: 12, coefficient: 0.2 },
      ],
    },
  ];
  assert.deepEqual(
    rankCorrelations(assets, 1).map((asset) => asset.symbol),
    ["positive", "zero", "negative"],
  );
  assert.deepEqual(
    rankCorrelations(assets, 12).map((asset) => asset.symbol),
    ["negative", "zero", "positive"],
  );
  assert.deepEqual(
    assets.map((asset) => asset.symbol),
    ["negative", "positive", "zero"],
  );
});

test("keeps ties stable and puts failed, missing and nonfinite coefficients last", () => {
  const asset = (symbol, coefficient) => ({
    symbol,
    windows: [{ months: 1, coefficient }],
  });
  const assets = [
    asset("missing", null),
    asset("first", 0.5),
    { ...asset("failed", 0.9), error: "network error" },
    asset("second", 0.5),
    asset("negative", -0.8),
    asset("invalid", NaN),
    { symbol: "no-window", windows: [] },
  ];
  assert.deepEqual(
    rankCorrelations(assets, 1).map((item) => item.symbol),
    [
      "first",
      "second",
      "negative",
      "missing",
      "failed",
      "invalid",
      "no-window",
    ],
  );
});
