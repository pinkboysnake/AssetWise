import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FEE_RATE,
  backtestable,
  buildStrategies,
  marketMetrics,
  pairBenchmark,
  referenceSymbols,
  xirr,
} from "../src/strategies.js";

const DAY = 86400000;

function makeSeries(count, priceAt, start = "2022-01-03") {
  const rows = [];
  let time = Date.parse(start);
  while (rows.length < count) {
    const day = new Date(time).getUTCDay();
    if (day !== 0 && day !== 6) {
      const close = priceAt(rows.length);
      rows.push({
        date: new Date(time).toISOString().slice(0, 10),
        open: close,
        high: close * 1.01,
        low: close * 0.99,
        close,
        volume: 1000,
      });
    }
    time += DAY;
  }
  return rows;
}

const flat = (value) => (count) =>
  makeSeries(count, () => value).map((row) => ({
    ...row,
    high: value,
    low: value,
  }));
const wave = (phase) => (i) =>
  100 * 1.0004 ** i * (1 + 0.08 * Math.sin(i / 17 + phase));

test("market metrics annualize by calendar duration and measure peak-to-trough loss", () => {
  const rows = makeSeries(4, (index) => [100, 110, 88, 110][index]);
  rows[0].date = "2025-01-01";
  rows[1].date = "2025-05-01";
  rows[2].date = "2025-09-01";
  rows[3].date = "2026-01-01";
  const metrics = marketMetrics(rows, "AAPL");
  assert.ok(Math.abs(metrics.annualized - 0.1) < 1e-12);
  assert.ok(Math.abs(metrics.maxDrawdown - 0.2) < 1e-12);
  assert.equal(metrics.applicable, true);
});

test("market metrics use sample daily volatility and accept a genuine zero T-Bill rate", () => {
  const rows = makeSeries(3, (index) => [100, 110, 88][index]);
  const bills = flat(0)(3);
  const metrics = marketMetrics(rows, "^NDX", bills);
  const dailyDeviation = Math.sqrt((0.15 ** 2 + 0.15 ** 2) / (2 - 1));
  const expectedVolatility = dailyDeviation * Math.sqrt(252);
  assert.ok(Math.abs(metrics.volatility - expectedVolatility) < 1e-12);
  assert.ok(
    Math.abs(metrics.sharpe - (-0.05 * 252) / expectedVolatility) < 1e-12,
  );
  const crypto = marketMetrics(rows, "BTC-USD", bills);
  assert.ok(
    Math.abs(crypto.volatility / metrics.volatility - Math.sqrt(365 / 252)) <
      1e-12,
  );
  assert.ok(
    Math.abs(crypto.sharpe / metrics.sharpe - Math.sqrt(365 / 252)) < 1e-12,
  );
});

test("market Sharpe uses prior T-Bill rates with calendar-day accrual and no future data", () => {
  const rows = makeSeries(3, (index) => [100, 110, 88][index], "2026-11-06");
  const bills = makeSeries(3, (index) => [5, 10, 50][index], "2026-11-06");
  const metrics = marketMetrics(rows, "^NDX", bills);
  const excess = [0.1 - (1.05 ** (3 / 365) - 1), -0.2 - (1.1 ** (1 / 365) - 1)];
  const average = (excess[0] + excess[1]) / 2;
  const deviation = Math.sqrt(
    (excess[0] - average) ** 2 + (excess[1] - average) ** 2,
  );
  const expected = (average * Math.sqrt(252)) / deviation;
  assert.ok(Math.abs(metrics.sharpe - expected) < 1e-12);
  const changedFuture = bills.map((row, index) =>
    index === 2 ? { ...row, close: 99 } : row,
  );
  assert.equal(
    marketMetrics(rows, "^NDX", changedFuture).sharpe,
    metrics.sharpe,
  );
  const withoutRate = marketMetrics(rows, "^NDX");
  assert.equal(metrics.annualized, withoutRate.annualized);
  assert.equal(metrics.volatility, withoutRate.volatility);
  assert.equal(metrics.maxDrawdown, withoutRate.maxDrawdown);
  const reversed = [...bills].reverse();
  assert.equal(marketMetrics(rows, "^NDX", reversed).sharpe, metrics.sharpe);
});

test("market Sharpe stays unavailable without historical T-Bill coverage", () => {
  const rows = makeSeries(3, (index) => [100, 110, 88][index]);
  for (const bills of [[], flat(5)(3).slice(1), [{ ...rows[0], close: NaN }]]) {
    const metrics = marketMetrics(rows, "AAPL", bills);
    assert.equal(metrics.sharpe, null);
    assert.ok(Number.isFinite(metrics.annualized));
    assert.ok(Number.isFinite(metrics.volatility));
    assert.ok(Number.isFinite(metrics.maxDrawdown));
  }
});

test("market metrics keep flat prices, insufficient history and yield indices honest", () => {
  const metrics = marketMetrics(flat(100)(4), "AAPL");
  assert.equal(metrics.annualized, 0);
  assert.equal(metrics.volatility, 0);
  assert.equal(metrics.sharpe, null);
  assert.equal(metrics.maxDrawdown, 0);
  for (const rows of [[], flat(100)(1)]) {
    const result = marketMetrics(rows, "AAPL");
    for (const key of ["annualized", "volatility", "sharpe", "maxDrawdown"])
      assert.equal(result[key], null);
  }
  for (const symbol of ["^IRX", "^FVX", "^TNX", "^TYX"]) {
    const result = marketMetrics(makeSeries(4, wave(0)), symbol);
    assert.equal(result.applicable, false);
    for (const key of ["annualized", "volatility", "sharpe", "maxDrawdown"])
      assert.equal(result[key], null);
  }
});

test("market metrics clean unordered, duplicate and invalid prices without mutating history", () => {
  const rows = makeSeries(4, (index) => [100, 110, 88, 110][index]);
  const input = [
    rows[3],
    rows[1],
    rows[0],
    rows[2],
    rows[1],
    { ...rows[0], date: "invalid" },
    { ...rows[0], close: 0 },
    { ...rows[0], close: NaN },
  ];
  const snapshot = input.slice();
  assert.deepEqual(marketMetrics(input, "AAPL"), marketMetrics(rows, "AAPL"));
  assert.deepEqual(input, snapshot);
});

function reference(count) {
  return {
    "^NDX": makeSeries(count, wave(0.3)),
    "^GSPC": makeSeries(count, wave(1.1)),
    "^FTSE": makeSeries(count, wave(2.0)),
    "^N225": makeSeries(count, wave(2.7)),
    "^KS11": makeSeries(count, wave(3.9)),
    "^IRX": flat(5)(count),
    "GBPUSD=X": flat(1.25)(count),
    "JPY=X": flat(150)(count),
    "KRW=X": flat(1300)(count),
  };
}

test("xirr matches simple annual returns", () => {
  const rate = xirr([
    { date: "2021-01-01", amount: -100 },
    { date: "2022-01-01", amount: 110 },
  ]);
  assert.ok(Math.abs(rate - 0.1) < 1e-6);
  const flows = Array.from({ length: 12 }, (_, i) => ({
    date: `2021-${String(i + 1).padStart(2, "0")}-01`,
    amount: -100,
  }));
  assert.ok(
    Math.abs(xirr([...flows, { date: "2021-12-31", amount: 1200 }])) < 1e-6,
  );
});

test("builds every strategy with finite metrics and unique names", () => {
  const count = 900;
  const series = makeSeries(count, wave(0));
  const list = buildStrategies({
    series,
    windowStart: series[count - 500].date,
    symbol: "AAPL",
    label: "苹果",
    reference: reference(count),
  });
  assert.equal(list.length, 21);
  assert.equal(new Set(list.map((item) => item.name)).size, list.length);
  for (const item of list) {
    assert.ok(Number.isFinite(item.return), `${item.name} return`);
    assert.ok(Number.isFinite(item.profit), `${item.name} profit`);
    assert.ok(Number.isFinite(item.annualized), `${item.name} annualized`);
    const text = JSON.stringify([item.stats, item.rows, item.latest]);
    assert.doesNotMatch(text, /NaN|undefined|Infinity/, item.name);
  }
  assert.deepEqual(
    [...new Set(list.map((item) => item.group))].sort(),
    [
      "仓位管理类",
      "动量与轮动类",
      "因子类",
      "均值回归类",
      "定投类",
      "趋势类",
    ].sort(),
  );
});

test("fees reduce a flat-price DCA by exactly the fee rate", () => {
  const series = flat(50)(300);
  const list = buildStrategies({
    series,
    windowStart: series[100].date,
    symbol: "TEST",
    label: "测试",
    reference: {},
  });
  const regular = list.find((item) => item.name === "普通定投·每日100元");
  assert.ok(Math.abs(regular.return + FEE_RATE) < 1e-12);
});

test("idle cash earns the T-bill rate", () => {
  const count = 600;
  const series = flat(100)(count);
  const list = buildStrategies({
    series,
    windowStart: series[100].date,
    symbol: "TEST",
    label: "测试",
    reference: { "^IRX": flat(5)(count) },
  });
  const cross = list.find((item) => item.name === "均线交叉·MA20/MA60");
  assert.ok(cross.return > 0);
  assert.ok(
    Math.abs(cross.annualized - 0.05) < 0.002,
    String(cross.annualized),
  );
});

test("non-price series are rejected", () => {
  const series = flat(1)(200).map((row, i) =>
    i === 50 ? { ...row, close: -0.1 } : row,
  );
  assert.equal(backtestable(series), false);
  const list = buildStrategies({
    series,
    windowStart: series[0].date,
    symbol: "^IRX",
    label: "美债",
    reference: {},
  });
  assert.deepEqual(list, []);
});

test("reference symbols include FX for non-USD indices", () => {
  assert.equal(pairBenchmark("BTC-USD"), "ETH-USD");
  assert.equal(pairBenchmark("SOL-USD"), "BTC-USD");
  assert.equal(pairBenchmark("^GSPC"), "^NDX");
  assert.equal(pairBenchmark("AAPL"), "^NDX");
  assert.equal(pairBenchmark("^TNX"), null);
  const codes = referenceSymbols("AAPL");
  for (const code of ["^IRX", "GBPUSD=X", "JPY=X", "KRW=X"])
    assert.ok(codes.includes(code));
});
