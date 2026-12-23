import test from "node:test";
import assert from "node:assert/strict";
import { annualAxis, annualComparison, profitCursorPoint, profitWindow } from "../src/profitIndex.js";
import { peObservations, peStatistics, riskObservations } from "../src/peAnalysis.js";

test("profit cursor follows calendar dates between samples without snapping", () => {
  const years = [{ year: 2023, closeDate: "2023-12-29", profit: 1 }, { year: 2024, profit: 2 }];
  assert.deepEqual(profitCursorPoint(years, 0.5), {
    date: "2024-06-30", profit: 1.5, price: null, interpolated: true,
  });
  assert.equal(profitCursorPoint(years, 1), years[1]);
  const days = [{ date: "2025-01-03" }, { date: "2025-01-06" }];
  assert.equal(profitCursorPoint(days, 0.5).date, "2025-01-04");
});

test("profit year ranges include the starting point without rebasing or inventing history", () => {
  const history = Array.from({ length: 25 }, (_, i) => ({ year: 2001 + i, profit: i + 1 }));
  for (const years of [1, 3, 5, 10, 20]) {
    assert.deepEqual(profitWindow(history, [], `${years}y`), history.slice(-years - 1));
  }
});

test("price chart stays available while profit reports are pending or missing", () => {
  const year = new Date().getFullYear() - 1;
  const rows = [{ date: `${year - 1}-12-29`, close: 100 }, { date: `${year}-12-30`, close: 110 }];
  const annual = profitWindow([], rows, "1y");
  assert.deepEqual(annual.map(p => p.price), [100, 110]);
  assert.deepEqual(annual.map(p => p.closeDate), rows.map(row => row.date));
  assert.ok(annual.every(p => p.profit === null));
  const recent = [{ date: "2025-03-20", close: 101 }, { date: "2025-03-21", close: 103 }];
  for (const period of ["10y", "1mo", "3mo"]) {
    const points = profitWindow([], recent, period);
    assert.deepEqual(points.map(p => p.date), recent.map(r => r.date));
    assert.ok(points.every(p => p.profit === null));
  }
  assert.deepEqual(profitWindow([], [], "10y"), []);
});

test("longer windows show older prices even when profit history is short", () => {
  const history = [{ year: 2024, profit: 1, price: 130 }, { year: 2025, profit: 1.2, price: 150 }];
  const rows = [{ date: "1995-12-29", close: 10 }, { date: "2005-12-30", close: 50 }];
  for (const years of [10, 20, 30]) {
    const points = profitWindow(history, rows, `${years}y`);
    assert.equal(points.length, years + 1);
    assert.equal(points[0].year, 2025 - years);
    assert.equal(points[0].price, ({ 20: 50, 30: 10 })[years] ?? null);
    assert.ok(points.slice(0, -2).every(point => point.profit === null));
    assert.deepEqual(points.slice(-2), history);
  }
});

test("profit month ranges clamp to month end and use an explicitly dated annual reference", () => {
  const history = [{ year: 2023, profit: 1.7 }];
  const rows = ["2023-12-30", "2023-12-31", "2024-02-28", "2024-02-29", "2024-03-31"]
    .map((date, i) => ({ date, close: 100 + i }));
  const month = profitWindow(history, rows, "1mo");
  assert.deepEqual(month[0], { date: "2024-02-29", price: 103, profit: 1.7, year: 2023 });
  assert.equal(month.length, 2);
  assert.equal(profitWindow(history, rows, "3mo")[0].date, "2023-12-31");
});

test("zero rates and tied premiums have a defined rank but no Z score", () => {
  const points = riskObservations([{ date: "2025-01-02", pe: 20 }, { date: "2025-01-03", pe: 20 }],
    { series: [{ date: "2025-01-02", value: 0 }] });
  const stats = peStatistics(points, true);
  assert.equal(stats.premium, 5);
  assert.equal(stats.rank, 100);
  assert.equal(stats.z, null);
});

test("premiums match prior yields without lookahead, retain negative premiums and reject stale rates", () => {
  const prices = ["01", "03", "04", "13"].map(day => ({ date: `2025-01-${day}`, price: 100, pe: 25 }));
  const bonds = { series: [{ date: "2025-01-02", value: 5 }, { date: "2025-01-04", value: -0.5 }] };
  const points = riskObservations(prices, bonds);
  assert.deepEqual(points.map(p => p.premium), [-1, 4.5]);
  assert.equal(points[0].rateDate, "2025-01-02");
  const stats = peStatistics(points, true);
  assert.equal(stats.average, 1.75);
  assert.equal(stats.z, 1);
  assert.equal(stats.ranks.get(-1), 50);
  assert.equal(riskObservations(prices, { ...bonds, monthly: true }).length, 3);
});

test("monthly PE uses the last close in each matching month, without carrying forward missing data", () => {
  const rows = [
    { date: "2025-01-02", close: 10 }, { date: "2025-01-31", close: 11 },
    { date: "2025-03-31", close: 12 },
  ];
  const data = { kind: "pe", peHistory: { "2025-01": 18, "2025-02": 20, "2025-03": 0 } };
  assert.deepEqual(peObservations(data, rows), [{ date: "2025-01-31", price: 11, pe: 18 }]);
  assert.deepEqual(peObservations({ kind: "csi", values: { "2025-01-02": { pe: 15 } } }, rows),
    [{ date: "2025-01-02", price: 10, pe: 15 }]);
});

test("fiscal date uses prior trading day without taking future or stale prices", () => {
  const rows = [{ date: "2025-01-03", close: 10 }, { date: "2025-01-06", close: 20 }];
  const data = { kind: "income", peHistory: { "2025-01-05": 12, "2025-01-30": 20 } };
  assert.deepEqual(peObservations(data, rows), [{ date: "2025-01-03", price: 10, pe: 12 }]);
});

test("PE percentile includes ties; thresholds interpolate and Z uses population deviation", () => {
  const stats = peStatistics([10, 40, 20, 30, 20].map(pe => ({ pe })));
  assert.equal(stats.rank, 60);
  assert.equal(stats.median, 20);
  assert.equal(stats.high, 32);
  assert.equal(stats.low, 18);
  assert.equal(stats.average, 24);
  assert.equal(stats.upper, 24 + Math.sqrt(104));
  assert.equal(stats.z, -4 / Math.sqrt(104));
  assert.equal(peStatistics([{ pe: 15 }]).z, null);
  assert.equal(peStatistics([]), null);
});

test("annual chart aligns the final December close to each completed profit year without filling gaps", () => {
  const points = { kind: "income", values: { 2022: 100, 2023: 120, 2024: 108, 2025: 110 } };
  const rows = [
    { date: "2022-12-30", close: 5300 }, { date: "2022-12-29", close: 5000 },
    { date: "2023-11-30", close: 4500 }, { date: "2024-12-31", close: 4000 },
  ];
  const history = annualComparison(points, rows, 2025);
  assert.deepEqual(profitWindow(history, rows, "2y").map(p => p.closeDate), ["2022-12-30", undefined, "2024-12-31"]);
  assert.deepEqual(history, [
    { year: 2022, price: 5300, profit: 1 },
    { year: 2023, price: null, profit: 1.2 },
    { year: 2024, price: 4000, profit: 1.08 },
  ]);
  assert.deepEqual(annualAxis([5300, 4000]), { start: 0, step: 1000 });
  assert.deepEqual(annualAxis([1, 5.3]), { start: 0, step: 1 });
});

test("index profits normalize December closing levels divided by contemporaneous PE", () => {
  const rows = [{ date: "2023-12-29", close: 100 }, { date: "2024-12-31", close: 300 },
    { date: "2025-12-19", close: 400 }];
  const pe = { kind: "pe", values: { 2023: 10, 2024: 20, 2025: 50 } };
  const csi = { kind: "csi", values: { "2023-12-29": { pe: 10 }, "2024-12-31": { pe: 20 } } };
  for (const data of [pe, csi]) {
    assert.deepEqual(annualComparison(data, rows, 2025), [
      { year: 2023, profit: 1, price: 100 }, { year: 2024, profit: 1.5, price: 300 },
    ]);
  }
});

test("profit estimates omit missing or nonpositive PE and never use an earlier CSI trade date", () => {
  const rows = [{ date: "2021-12-30", close: 10 }, { date: "2021-12-31", close: 11 },
    { date: "2022-12-30", close: 20 }, { date: "2023-12-29", close: 30 }];
  const csi = { kind: "csi", values: { "2021-12-30": { pe: 10 }, "2022-12-30": { pe: 0 } } };
  assert.deepEqual(annualComparison(csi, rows, 2024), []);
  assert.deepEqual(annualComparison({ kind: "pe", values: { 2021: -2, 2023: 10 } }, rows, 2024),
    [{ year: 2023, profit: 1, price: 30 }]);
});

test("normalization uses a positive base and preserves later losses and zero profit", () => {
  const income = { kind: "income", values: { 2020: -1, 2021: 5, 2022: 0, 2023: -2, 2024: 10 } };
  assert.deepEqual(annualComparison(income, [], 2025).map(p => p.profit), [1, 0, -0.4, 2]);
});
