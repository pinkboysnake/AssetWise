import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FEE_RATE,
  backtestable,
  buildStrategies,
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
