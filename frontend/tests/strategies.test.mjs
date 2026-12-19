import { test } from "node:test";
import assert from "node:assert/strict";
import { describeStrategy } from "../src/strategyDescriptions.js";
import {
  FEE_RATE,
  adx,
  backtestable,
  buildStrategies,
  dmiForBars,
  kdj,
  marketMetrics,
  pairBenchmark,
  payoffRatio,
  referenceSymbols,
  rsi,
  rsiForBars,
  xirr,
} from "../src/strategies.js";

const DAY = 86400000;

test("RSI uses a 14-change seed followed by Wilder smoothing without future prices", () => {
  const closes = [
    44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42,
    45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46.00,
  ];
  const values = rsi(closes);
  assert.deepEqual(values.slice(0, 14), Array(14).fill(null));
  assert.ok(Math.abs(values[14] - 70.464135) < 0.000001);
  assert.ok(Math.abs(values[15] - 66.249619) < 0.000001);
  assert.deepEqual(rsi(closes.slice(0, 15)), values.slice(0, 15));
  assert.deepEqual(rsi([]), []);
  assert.equal(rsi(Array.from({ length: 15 }, (_, i) => i + 1))[14], 100);
  assert.equal(rsi(Array.from({ length: 15 }, (_, i) => 15 - i))[14], 0);
  assert.equal(rsi(Array(15).fill(100))[14], 100);
});

test("KDJ(9,3,3) seeds K/D at 50, smooths RSV by 1/3 and keeps a warmup gap", () => {
  const bars = Array.from({ length: 10 }, (_, i) => ({
    high: 11 + i, low: 9 + i, close: 10 + i,
  }));
  const { k, d, j } = kdj(bars);
  assert.deepEqual(k.slice(0, 8), Array(8).fill(null));
  assert.deepEqual(j.slice(0, 8), Array(8).fill(null));
  // RSV = (18 − 9) / (19 − 9) = 90
  assert.ok(Math.abs(k[8] - 190 / 3) < 1e-9);
  assert.ok(Math.abs(d[8] - 490 / 9) < 1e-9);
  assert.ok(Math.abs(j[8] - (3 * k[8] - 2 * d[8])) < 1e-9);
  assert.ok(Math.abs(k[9] - 650 / 9) < 1e-9);
  assert.ok(Math.abs(d[9] - 1630 / 27) < 1e-9);
  assert.ok(j[9] > 95, "J amplifies K above D");
  assert.deepEqual(kdj(bars.slice(0, 9)).k, k.slice(0, 9));
  const flat = kdj(Array(9).fill({ high: 5, low: 5, close: 5 }));
  assert.deepEqual([flat.k[8], flat.d[8], flat.j[8]], [50, 50, 50]);
  assert.deepEqual(kdj([]), { k: [], d: [], j: [] });
});

test("chart DMI follows the daily ADX strategy series and maps weekly bars to their last session", () => {
  const rows = Array.from({ length: 60 }, (_, i) => {
    const close = 100 + Math.sin(i / 4) * 8 + i * 0.3;
    return {
      date: new Date(Date.UTC(2022, 0, 3 + i)).toISOString().slice(0, 10),
      high: close + 1 + (i % 3) * 0.4,
      low: close - 1 - (i % 2) * 0.5,
      close,
    };
  });
  const daily = adx(rows);
  assert.deepEqual(daily.plus.slice(0, 14), Array(14).fill(null));
  assert.ok(Number.isFinite(daily.plus[14]));
  assert.deepEqual(daily.value.slice(0, 27), Array(27).fill(null));
  assert.ok(Number.isFinite(daily.value[27]));
  const windowed = dmiForBars(rows.slice(30), rows);
  assert.deepEqual(windowed.value, daily.value.slice(30));
  assert.deepEqual(windowed.plus, daily.plus.slice(30));
  const weekly = [rows[7], rows[14], rows[21]].map((row) => ({ date: row.date }));
  assert.deepEqual(dmiForBars(weekly, rows).minus, [
    daily.minus[13],
    daily.minus[20],
    daily.minus[59],
  ]);
});

test("chart RSI follows the full daily history used by strategy signals", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.UTC(2022, 0, 3 + i)).toISOString().slice(0, 10),
    close: 100 + Math.sin(i / 3) * 10 + i * 0.2,
  }));
  const daily = rsi(rows.map((row) => row.close));
  assert.deepEqual(rsiForBars(rows.slice(30), rows), daily.slice(30));
  const weekly = [rows[7], rows[14], rows[21]].map((row) => ({ date: row.date }));
  assert.deepEqual(rsiForBars(weekly, rows), [
    daily[13],
    daily[20],
    daily[59],
  ]);
});

test("RSI chart markers cover every threshold day in the window, trades stay position-based", () => {
  const series = makeSeries(300, (i) => 100 + Math.sin(i / 7) * 25 + i * 0.1);
  const values = rsi(series.map((row) => row.close));
  const start = 100;
  const item = buildStrategies({
    series,
    windowStart: series[start].date,
    symbol: "TEST",
    label: "测试",
    reference: {},
  }).find((card) => card.name === "RSI超买超卖");
  const expected = (test) =>
    series.slice(start).filter((_, i) => values[start + i] !== null && test(values[start + i])).map((row) => row.date);
  assert.deepEqual(item.buys.map((p) => p.date), expected((v) => v < 30));
  assert.deepEqual(item.sells.map((p) => p.date), expected((v) => v > 70));
  assert.ok(item.buys.length > 1 && item.sells.length > 1);
});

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
  assert.equal(metrics.sharpe, null);
  const crypto = marketMetrics(rows, "BTC-USD", bills);
  assert.ok(
    Math.abs(crypto.volatility / metrics.volatility - Math.sqrt(365 / 252)) <
      1e-12,
  );
  assert.equal(crypto.sharpe, null);
});

test("market Sharpe uses capital annualization, average T-Bill rates and curve volatility", () => {
  const rows = makeSeries(80, wave(0));
  const bills = makeSeries(80, (index) => 3 + index / 40);
  const metrics = marketMetrics(rows, "^NDX", bills);
  const changes = rows
    .slice(1)
    .map((row, index) => row.close / rows[index].close - 1);
  const average =
    changes.reduce((sum, value) => sum + value, 0) / changes.length;
  const years =
    (Date.parse(rows.at(-1).date) - Date.parse(rows[0].date)) / DAY / 365;
  const volatility = Math.sqrt(
    changes.reduce((sum, value) => sum + (value - average) ** 2, 0) / years,
  );
  const riskFree =
    bills.reduce((sum, row) => sum + row.close, 0) / bills.length / 100;
  const annualized = xirr([
    { date: rows[0].date, amount: -10000 },
    {
      date: rows.at(-1).date,
      amount: (10000 * rows.at(-1).close) / rows[0].close,
    },
  ]);
  const expected = (annualized - riskFree) / volatility;
  assert.ok(Math.abs(metrics.sharpe - expected) < 1e-12);
  assert.equal(marketMetrics(rows, "BTC-USD", bills).sharpe, metrics.sharpe);
  const changedFuture = [
    ...bills,
    { ...bills.at(-1), date: "2030-01-01", close: 99 },
  ];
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

test("market Sharpe uses zero for missing rates and averages available historical rates", () => {
  const rows = makeSeries(80, wave(0));
  const zeroRate = marketMetrics(rows, "AAPL", flat(0)(80));
  for (const bills of [
    [],
    [{ ...rows[0], close: NaN }],
    [{ ...rows[0], date: "2030-01-01", close: 5 }],
  ]) {
    const metrics = marketMetrics(rows, "AAPL", bills);
    assert.ok(Number.isFinite(metrics.sharpe));
    assert.equal(metrics.sharpe, zeroRate.sharpe);
    assert.ok(Number.isFinite(metrics.annualized));
    assert.ok(Number.isFinite(metrics.volatility));
    assert.ok(Number.isFinite(metrics.maxDrawdown));
  }
  assert.equal(
    marketMetrics(rows, "AAPL", flat(5)(80).slice(1)).sharpe,
    marketMetrics(rows, "AAPL", flat(5)(80)).sharpe,
  );
});

test("market Sharpe follows capital sample and 90-day minimums", () => {
  const rows = makeSeries(21, (index) => (index % 2 ? 110 : 100));
  rows.forEach((row, index) => {
    row.date = new Date(Date.parse("2025-01-01") + index * 5 * DAY)
      .toISOString()
      .slice(0, 10);
  });
  assert.ok(Number.isFinite(marketMetrics(rows, "AAPL").sharpe));
  assert.equal(marketMetrics(rows.slice(1), "AAPL").sharpe, null);
  rows.at(-1).date = "2025-04-01";
  rows[19].date = "2025-03-30";
  rows[18].date = "2025-03-29";
  assert.ok(Number.isFinite(marketMetrics(rows, "AAPL").sharpe));
  rows.at(-1).date = "2025-03-31";
  assert.equal(marketMetrics(rows, "AAPL").sharpe, null);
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

test("every strategy marker matches its symbol's daily close and selected backtest window", () => {
  const mismatches = [];
  for (const symbol of ["^NDX", "AAPL", "BTC-USD"]) {
    const series = makeSeries(
      1500,
      (index) => 100 * 1.00005 ** index * (1 + 0.35 * Math.sin(index / 70)),
    );
    const refs = { ...reference(1500), [symbol]: series };
    const windowStart = series[800].date;
    const closes = new Map(series.map((row) => [row.date, row.close]));
    const strategies = buildStrategies({
      series,
      windowStart,
      symbol,
      label: symbol,
      reference: refs,
    });
    for (const item of strategies) {
      for (const type of ["buys", "sells"]) {
        const invalid = (item[type] || []).filter(
          (point) =>
            point.date < windowStart ||
            point.date > series.at(-1).date ||
            !closes.has(point.date) ||
            Math.abs(point.price - closes.get(point.date)) > 1e-8,
        );
        if (invalid.length)
          mismatches.push({
            symbol,
            strategy: item.name,
            type,
            count: invalid.length,
            first: invalid[0],
            expected: closes.get(invalid[0].date),
          });
      }
    }
  }
  assert.deepEqual(mismatches, []);
});

test("KDJ filtered exits ignore a low death cross and wait for a new cross above 80", () => {
  const series = makeSeries(80, (i) => {
    if (i === 30) return 30;
    if (i < 40) return 11;
    return i < 70 ? 109 : 90;
  }).map((row) => ({ ...row, high: 110, low: 10 }));
  const cards = buildStrategies({
    series, windowStart: series[30].date, symbol: "AAPL", label: "Apple", reference: {},
  });
  const basic = cards.find((card) => card.name === "KDJ金叉死叉");
  const filtered = cards.find((card) => card.name === "KDJ金叉死叉·超买超卖过滤");
  assert.deepEqual(basic.buys.map((p) => p.date), [series[30].date, series[40].date]);
  assert.deepEqual(basic.sells.map((p) => p.date), [series[32].date, series[70].date]);
  assert.deepEqual(filtered.sells.map((p) => p.date), [series[70].date]);
  const rows = filtered.history();
  assert.equal(rows[0].signal, "金叉");
  assert.equal(rows[0].equity, 9990);
  assert.equal(rows[2].signal, "持有");
  assert.equal(rows[40].action, "全部卖出");
  const later = buildStrategies({
    series, windowStart: series[39].date, symbol: "AAPL", label: "Apple", reference: {},
  }).find((card) => card.name === filtered.name);
  assert.equal(later.buys.length, 0, "K above 20 at the cross must block entry even when D is below 20");
});

test("DMI needs a new cross; ADX filter applies to entry only", () => {
  const series = makeSeries(145, (i) => {
    if (i < 40) return 100 + i % 2;
    return i < 75 ? 100 - (i - 40) : 120 + i % 2;
  });
  const cards = buildStrategies({
    series, windowStart: series[20].date, symbol: "AAPL", label: "Apple", reference: {},
  });
  const basic = cards.find((card) => card.name === "DMI金叉死叉");
  const filtered = cards.find((card) => card.name === "DMI金叉死叉·ADX过滤");
  const { value } = adx(series);
  assert.equal(value[21], null);
  assert.equal(basic.buys[0].date, series[21].date);
  assert.ok(value[75] > 25 && value[140] < 25);
  assert.deepEqual(filtered.buys.map((p) => p.date), [series[75].date]);
  assert.deepEqual(filtered.sells.map((p) => p.date), [series[140].date]);
  assert.equal(filtered.history()[75 - 20].equity, 9990);
});

test("MACD history uses executed crosses, marked holdings and net proceeds", () => {
  const series = makeSeries(65, (i) => i < 60 ? 100 : [110, 120, 50, 50, 50][i - 60]);
  const cards = buildStrategies({
    series, windowStart: series[59].date, symbol: "AAPL", label: "Apple", reference: {},
  });
  const item = cards.find((card) => card.name === "MACD金叉死叉");
  const history = describeStrategy(item).history;
  assert.deepEqual(history.map((row) => row.date), series.slice(59).map((row) => row.date));
  assert.deepEqual(history.map((row) => row.signal), ["等待", "金叉", "持有", "死叉", "等待", "等待"]);
  assert.equal(history[0].equity, 10000);
  assert.equal(history[1].action, "全仓买入");
  assert.equal(history[1].equity, 9990);
  assert.equal(history[2].equity, 9990 / 110 * 120);
  assert.equal(history[3].action, "全部卖出");
  assert.equal(history[3].equity, 9990 / 110 * 50 * 0.999);
  assert.equal(history.at(-1).equity, history[3].equity);
});

test("daily history reconciles to each chartable strategy including cash interest and DCA flows", () => {
  const series = makeSeries(1500, wave(0));
  const cards = buildStrategies({
    series, windowStart: series[800].date, symbol: "BTC-USD", label: "BTC",
    reference: { ...reference(1500), "ETH-USD": makeSeries(1500, wave(1)) },
  });
  for (const item of cards.filter((card) => card.latest.type !== "info")) {
    const history = describeStrategy(item).history;
    assert.equal(history.length, 700, item.name);
    assert.ok(history.every((row, i) => row.close === series[800 + i].close &&
      Number.isFinite(row.equity) && row.signal && row.action), item.name);
    if (item.group !== "定投类") {
      assert.ok(Math.abs(history.at(-1).equity - 10000 - item.profit) < 1e-6, item.name);
    } else {
      const netInput = history.reduce((sum, row) => {
        if (!["buy", "sell"].includes(row.side)) return sum;
        const amount = Number(row.action.split(" ")[1].replaceAll(",", ""));
        return sum + (row.side === "buy" ? amount : -amount);
      }, 0);
      assert.ok(Math.abs(history.at(-1).equity - netInput - (item.profit ?? 0)) < 0.1, item.name);
    }
  }
});

test("all chartable strategies have specific rules and a relevant, complete glossary", () => {
  const series = makeSeries(1500, wave(0));
  const strategies = buildStrategies({
    series,
    windowStart: series[800].date,
    symbol: "BTC-USD",
    label: "BTC",
    reference: { ...reference(1500), "ETH-USD": makeSeries(1500, wave(1)) },
  }).filter((item) => item.latest.type !== "info");
  for (const item of strategies) {
    const guide = describeStrategy(item);
    assert.ok(guide.position?.mode && guide.position.buy && guide.position.sell, item.name);
    assert.doesNotMatch(guide.rules.join(" "), /尚未提供/, item.name);
    assert.ok(guide.rules.length >= 2, item.name);
    assert.ok(guide.risk && guide.execution.length, item.name);
    assert.ok(guide.terms.every(({ term, definition }) => term && definition), item.name);
    assert.equal(new Set(guide.terms.map(({ term }) => term)).size, guide.terms.length);
  }
  const guide = (name) => describeStrategy(strategies.find((item) => item.name === name));
  const gradient = guide("我的策略·价格涨跌梯度定投(差值90)");
  assert.match(gradient.position.buy, /190 元.*10 元/);
  assert.match(guide("我的策略·均线分档定投(差值20)").position.buy, /100、120、140 或 160 元/);
  assert.match(guide("价值平均定投·每月2000元").position.sell, /卖出超出目标/);
  assert.match(guide("MACD金叉死叉").position.buy, /100%.*9,990 元/);
  assert.match(guide("配对交易·统计套利").position.buy, /200%/);
  assert.match(gradient.rules.join(" "), /下跌投 190 元，上涨投 10 元/);
  assert.match(gradient.rules.join(" "), /持平时沿用/);
  assert.match(guide("我的策略·周线120均线定投").rules.join(" "), /每周最多一笔/);
  assert.match(guide("我的策略·周线分层梯度定投").rules.join(" "), /周线 MA20 → MA60 → MA120/);
  assert.match(guide("网格交易·5%").rules.join(" "), /每格份数固定/);
  assert.match(guide("BTC·156周均线倍数定投").rules.join(" "), /停止标记不是卖出/);
  const unknown = describeStrategy({ name: "Future strategy", stats: [] });
  assert.match(unknown.rules.join(" "), /尚未提供专属详细说明/);
});

test("weekly DCA uses the final actual session of each week including Friday holidays and crypto weekends", () => {
  const crypto = Array.from({ length: 900 }, (_, index) => {
    const close = 1000 - index;
    return {
      date: new Date(Date.parse("2020-01-01") + index * DAY)
        .toISOString()
        .slice(0, 10),
      open: close,
      high: close,
      low: close,
      close,
      volume: 100,
    };
  });
  const stocks = makeSeries(900, (index) => 1000 - index).filter(
    (row, index) =>
      new Date(`${row.date}T00:00:00Z`).getUTCDay() !== 5 || index % 15 !== 14,
  );
  for (const [symbol, series] of [
    ["AAPL", stocks],
    ["BTC-USD", crypto],
  ]) {
    const weekOf = (value) => {
      const date = new Date(`${value}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
      return date.toISOString().slice(0, 10);
    };
    const finalSessions = new Map(series.map((row) => [weekOf(row.date), row]));
    const item = buildStrategies({
      series,
      windowStart: series[0].date,
      symbol,
      label: symbol,
      reference: {},
    }).find((item) => item.name === "我的策略·周线120均线定投");
    assert.ok(item.buys.length > 0);
    assert.equal(
      new Set(item.buys.map((point) => weekOf(point.date))).size,
      item.buys.length,
    );
    for (const point of item.buys) {
      const expected = finalSessions.get(weekOf(point.date));
      assert.equal(point.date, expected.date);
      assert.equal(point.price, expected.close);
    }
  }
});

test("appending future prices does not change completed historical buy and sell signals", () => {
  const series = makeSeries(
    1500,
    (index) => 100 * (1 + 0.35 * Math.sin(index / 70)),
  );
  const referenceRows = { ...reference(1500), "^NDX": series };
  const before = series.slice(0, 1000);
  const windowStart = series[650].date;
  const cutoff = before.at(-1).date;
  const build = (rows) =>
    buildStrategies({
      series: rows,
      windowStart,
      symbol: "^NDX",
      label: "NDX",
      reference: referenceRows,
    });
  const full = new Map(build(series).map((item) => [item.name, item]));
  for (const item of build(before)) {
    for (const type of ["buys", "sells"])
      assert.deepEqual(
        (full.get(item.name)[type] || []).filter(
          (point) => point.date <= cutoff,
        ),
        item[type] || [],
        `${item.name} ${type}`,
      );
  }
});

test("BTC stop markers pause contributions without liquidating existing shares", () => {
  const series = Array.from({ length: 3000 }, (_, index) => {
    const close = 100 * 1.0001 ** index * (1 + 0.5 * Math.sin(index / 180));
    return {
      date: new Date(Date.parse("2016-01-01") + index * DAY)
        .toISOString()
        .slice(0, 10),
      open: close,
      high: close,
      low: close,
      close,
      volume: 1000,
    };
  });
  const item = buildStrategies({
    series,
    windowStart: series[1200].date,
    symbol: "BTC-USD",
    label: "BTC",
    reference: {},
  }).find((item) => item.name === "BTC·156周均线倍数定投");
  assert.ok(item.buys.length > 0);
  assert.ok(item.sells.length > 0);
  assert.ok(item.sells.every((point) => point.action === "stop"));
  const invested = item.buys.length * 100;
  const shares = item.buys.reduce(
    (sum, point) => sum + (100 * (1 - FEE_RATE)) / point.price,
    0,
  );
  assert.ok(
    Math.abs(item.profit - (shares * series.at(-1).close - invested)) < 1e-8,
  );
});

test("pair strategy distinguishes short entries, covers, long entries and sales", () => {
  const series = makeSeries(
    900,
    (index) => 100 * (1 + 0.3 * Math.sin(index / 15)),
  );
  const item = buildStrategies({
    series,
    windowStart: series[100].date,
    symbol: "AAPL",
    label: "AAPL",
    reference: { "^NDX": flat(100)(900) },
  }).find((item) => item.name === "配对交易·统计套利");
  assert.ok(item.sells.some((point) => point.action === "short"));
  assert.ok(item.buys.some((point) => point.action === "cover"));
  let position = 0;
  const points = [...item.buys, ...item.sells].sort((left, right) =>
    left.date.localeCompare(right.date),
  );
  for (const point of points) {
    if (point.action === "buy" || point.action === "short") {
      assert.equal(position, 0);
      position = point.action === "buy" ? 1 : -1;
    } else {
      assert.equal(position, point.action === "sell" ? 1 : -1);
      position = 0;
    }
  }
});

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
  assert.equal(list.length, 50);
  assert.equal(new Set(list.map((item) => item.name)).size, list.length);
  for (const item of list) {
    const inactiveDca = item.group === "定投类" && !item.buys.length;
    assert.ok(
      inactiveDca ? item.return === null : Number.isFinite(item.return),
      `${item.name} return`,
    );
    assert.ok(
      inactiveDca ? item.profit === null : Number.isFinite(item.profit),
      `${item.name} profit`,
    );
    assert.ok(
      inactiveDca ? item.annualized === null : Number.isFinite(item.annualized),
      `${item.name} annualized`,
    );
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

test("MA tier DCA checks MA20, MA60 then MA120 in order for every step", () => {
  const tierAmounts = (closesAfter, priceAt) => {
    const series = makeSeries(200 + closesAfter.length,
      (i) => (i < 200 ? priceAt(i) : closesAfter[i - 200]));
    const cards = buildStrategies({ series, windowStart: series[200].date,
      symbol: "TEST", label: "测试", reference: {} })
      .filter((item) => item.name.startsWith("我的策略·均线分档定投"));
    return Object.fromEntries(cards.map((card) => [card.name, card.buys.map((buy) => buy.amount)]));
  };
  const rising = tierAmounts([300, 280, 260, 200], (i) => 100 + i);
  assert.deepEqual(Object.keys(rising), [10, 20, 30, 40, 50, 60, 70, 80, 90, 100]
    .map((step) => `我的策略·均线分档定投(差值${step})`));
  assert.deepEqual(rising["我的策略·均线分档定投(差值20)"], [100, 120, 140, 160]);
  assert.deepEqual(rising["我的策略·均线分档定投(差值100)"], [100, 200, 300, 400]);
  // Above MA20 still uses the base amount even while below MA60 and MA120.
  const falling = tierAmounts([215, 216], (i) => 400 - i);
  assert.deepEqual(falling["我的策略·均线分档定投(差值30)"], [100, 100]);
});

test("weekly and monthly DCA buy on the first session of each period without a partial first period", () => {
  const series = makeSeries(120, (i) => 100 + i)
    .filter((row) => row.date !== "2022-01-17" && row.date !== "2022-03-01");
  const cards = buildStrategies({ series, windowStart: "2022-01-05",
    symbol: "TEST", label: "测试", reference: {} });
  const buyDates = (name) => cards.find((item) => item.name === name).buys.map((buy) => buy.date);
  const mondays = Array.from({ length: 23 }, (_, week) =>
    new Date(Date.parse("2022-01-10") + week * 7 * DAY).toISOString().slice(0, 10));
  mondays[1] = "2022-01-18";
  assert.deepEqual(buyDates("普通定投·每周一100元"), mondays);
  assert.deepEqual(buyDates("普通定投·每月1号100元"),
    ["2022-02-01", "2022-03-02", "2022-04-01", "2022-05-02", "2022-06-01"]);
  assert.equal(buyDates("普通定投·每日100元").length, series.length - 2);
});

test("weekly MA120 boost replaces the daily contribution only on qualifying weekly closes", () => {
  const series = [];
  const expectedBoosts = [];
  for (let week = 0; week < 124; week++) {
    const days = week === 121 ? 4 : week === 123 ? 3 : 5;
    for (let day = 0; day < days; day++) {
      const date = new Date(Date.parse("2020-01-06") + (week * 7 + day) * DAY)
        .toISOString().slice(0, 10);
      const close = week === 118 || (week >= 120 && week !== 122) ? 80 : 100;
      series.push({ date, close, open: close, high: close, low: close, volume: 100 });
      if ((week === 120 || week === 121) && day === days - 1) expectedBoosts.push(date);
    }
  }
  const start = 118 * 5;
  const card = buildStrategies({ series, windowStart: series[start].date,
    symbol: "^NDX", label: "测试", reference: {} })
    .find((item) => item.name === "我的策略·周线MA120加码定投");
  assert.deepEqual(card.buys, series.slice(start).map(({ date, close }) => ({
    date, price: close, amount: expectedBoosts.includes(date) ? 10000 : 100,
  })));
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

test("RSI DCA invests 100 at the exact threshold and resumes it after recovery", () => {
  const series = makeSeries(90, (index) => {
    if (index === 0) return 100;
    if (index === 1) return 142;
    if (index <= 14) return 44;
    if (index === 15) return 43;
    return 80 + index - 16;
  });
  const values = rsi(series.map((row) => row.close));
  assert.equal(values[14], 30);
  assert.ok(values[15] < 30);
  assert.ok(values[16] > 30);
  const item = buildStrategies({
    series,
    windowStart: series[0].date,
    symbol: "TEST",
    label: "测试",
    reference: {},
  }).find((item) => item.name === "我的策略·RSI超卖加码定投");
  assert.deepEqual(
    item.buys,
    series.map((row, index) => ({
      date: row.date,
      price: row.close,
      amount: index === 15 ? 10000 : 100,
    })),
  );
  assert.deepEqual(item.sells || [], []);
});

test("RSI DCA adds 10000 every oversold day and accounts for fees and dated contributions", () => {
  const series = makeSeries(120, (index) => 200 - index);
  for (const start of [0, 20]) {
    const item = buildStrategies({
      series,
      windowStart: series[start].date,
      symbol: "TEST",
      label: "测试",
      reference: {},
    }).find((item) => item.name === "我的策略·RSI超卖加码定投");
    const expected = series.slice(start).map((row, offset) => ({
      date: row.date,
      price: row.close,
      amount: start + offset < 14 ? 100 : 10000,
    }));
    assert.deepEqual(item.buys, expected);
    const invested = expected.reduce((sum, row) => sum + row.amount, 0);
    const value = expected.reduce(
      (sum, row) => sum + (row.amount * (1 - FEE_RATE)) / row.price,
      0,
    ) * series.at(-1).close;
    assert.ok(Math.abs(item.profit - (value - invested)) < 1e-8);
    assert.ok(Math.abs(item.return - (value / invested - 1)) < 1e-12);
    const annualized = xirr([
      ...expected.map((row) => ({ date: row.date, amount: -row.amount })),
      { date: series.at(-1).date, amount: value },
    ]);
    assert.ok(Number.isFinite(item.annualized));
    assert.ok(Math.abs(item.annualized - annualized) < 1e-12);
    assert.equal(
      item.stats.find((stat) => stat.label === "投入金额").value,
      `${invested.toLocaleString("en-US")} 元`,
    );
    assert.equal(item.rows[0].left, series.at(-1).date);
    assert.match(item.rows[0].center, /超卖加码 10,000 元/);
    assert.deepEqual(item.sells || [], []);
  }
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

test("payoffRatio divides average winning return by average losing magnitude", () => {
  assert.ok(Math.abs(payoffRatio([0.1, 0.2, -0.05, -0.15]) - 1.5) < 1e-12);
  assert.ok(Math.abs(payoffRatio([0.08, 0, -0.1, NaN, Infinity]) - 0.8) < 1e-12);
  assert.equal(payoffRatio([]), null);
  assert.equal(payoffRatio([0.1, 0.2]), null);
  assert.equal(payoffRatio([-0.1, -0.2]), null);
  assert.equal(payoffRatio([0, 0]), null);
});

test("timing, pair and rotation strategies expose payoff ratio stat and glossary term", () => {
  const count = 900;
  const series = makeSeries(
    count,
    (index) => 100 * (1 + 0.25 * Math.sin(index / 25)),
  );
  const list = buildStrategies({
    series,
    windowStart: series[count - 500].date,
    symbol: "AAPL",
    label: "苹果",
    reference: reference(count),
  });
  for (const name of [
    "均线交叉·MA20/MA60",
    "配对交易·统计套利",
    "指数轮动·3个月动量",
  ]) {
    const item = list.find((card) => card.name === name);
    assert.ok(item, name);
    const stat = item.stats.find((entry) => entry.label === "盈亏比");
    assert.ok(stat, `${name} missing 盈亏比 stat`);
    if (Number.isFinite(item.payoffRatio)) {
      assert.equal(stat.value, item.payoffRatio.toFixed(2));
      assert.equal(stat.className, item.payoffRatio >= 1 ? "positive" : "negative");
    } else {
      assert.equal(stat.value, "—");
      assert.equal(stat.className, "");
    }
    const guide = describeStrategy(item);
    assert.ok(
      guide.terms.some((entry) => entry.term === "盈亏比" && entry.definition),
      `${name} missing 盈亏比 glossary term`,
    );
  }
  const dca = list.find((card) => card.name === "普通定投·每日100元");
  assert.equal(
    dca.stats.find((entry) => entry.label === "盈亏比"),
    undefined,
  );
});

test("weekly layered gradient DCA buys once per week using weekly MA20/60/120 tiers", () => {
  const weekCloses = [
    ...Array.from({ length: 120 }, (_, w) => 100 + w), // MA20 < MA60 < MA120 fail? Wait: rising means MA20 > MA60 > MA120!
    300, // >= MA20 -> 100
    205, // < MA20, >= MA60 -> 110
    170, // < MA60, >= MA120 -> 120
    120, // < MA120 -> 130
  ];
  const series = [];
  for (let week = 0; week < weekCloses.length; week++) {
    for (let day = 0; day < 5; day++) {
      const date = new Date(Date.parse("2020-01-06") + (week * 7 + day) * DAY)
        .toISOString()
        .slice(0, 10);
      const close = day === 4 ? weekCloses[week] : 150;
      series.push({ date, open: close, high: close, low: close, close, volume: 100 });
    }
  }
  const start = 120 * 5;
  const card = buildStrategies({
    series,
    windowStart: series[start].date,
    symbol: "TEST",
    label: "测试",
    reference: {},
  }).find((item) => item.name === "我的策略·周线分层梯度定投");
  assert.deepEqual(
    card.buys.map((buy) => buy.amount),
    [100, 110, 120, 130],
  );
  assert.equal(card.buys.length, 4);
});


