import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import { createSSRApp, isReactive, markRaw, ref } from "vue";
import { renderToString } from "@vue/server-renderer";
import {
  CORRELATION_ASSETS,
  CORRELATION_BASES,
  CORRELATION_PERIODS,
  CRYPTO_CORRELATION_ASSETS,
  assetCorrelation,
  correlationMatrix,
  correlationStart,
  correlationStrength,
  createCorrelationAnalysis,
  goldCorrelation,
  rankCorrelations,
} from "../src/correlations.js";

const asOf = new Date("2026-03-31T12:00:00Z");
const series = (
  values,
  dates = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"],
) => values.map((close, index) => ({ date: dates[index], close }));

test("scatter axes show only midpoint values while preserving every grid line", async () => {
  const source = readFileSync(
    new URL("../src/components/CorrelationView.vue", import.meta.url),
    "utf8",
  );
  const { descriptor } = parse(source);
  const script = compileScript(descriptor, { id: "correlation-ticks-test" });
  const declarations = script.scriptSetupAst.filter(
    (node) =>
      node.type === "VariableDeclaration" &&
      node.declarations.some((declaration) =>
        ["ticks", "xOf", "yOf", "yExtent", "percent", "yFormat"].includes(
          declaration.id.name,
        ),
      ),
  );
  const state = { xExtent: { value: 0.02 } };
  vm.createContext(state);
  vm.runInContext(
    declarations
      .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
      .join("\n") +
      "\nObject.assign(this, { ticks, xOf, yOf, yExtent, yFormat });",
    state,
  );
  const grid = descriptor.template.content.match(
    /<g v-for="tick in ticks"[\s\S]*?<\/g>/,
  )?.[0];
  assert.ok(grid);
  for (const [xMeasure, yMeasure, expected] of [
    ["return", "return", ["0.00%", "0.00%"]],
    ["return", "yield-change", ["0.00%", "0.0 bp"]],
    ["yield-change", "return", ["0.0 bp", "0.00%"]],
  ]) {
    const app = createSSRApp({
      template: `<svg>${grid}</svg>`,
      setup: () => ({
        ...state,
        group: { xExtent: state.xExtent.value },
        baseline: { measure: xMeasure },
        asset: { measure: yMeasure, extent: 0.04 },
      }),
    });
    const html = await renderToString(app);
    const labels = [...html.matchAll(/<text\b[^>]*>(.*?)<\/text>/gs)];
    assert.deepEqual(
      labels.map((match) => match[1].trim()),
      expected,
    );
    assert.equal((html.match(/<line\b/g) || []).length, 10);
  }
});

test("labels correlation strength at the requested positive boundaries without rounding", () => {
  for (const [value, label] of [
    [0.001, "弱正相关"],
    [0.299999, "弱正相关"],
    [0.3, "中等正相关"],
    [0.699999, "中等正相关"],
    [0.7, "强正相关"],
    [0.999999, "强正相关"],
    [1, "完全正相关"],
  ]) {
    assert.equal(correlationStrength(value), label, String(value));
  }
});

test("labels negative correlations symmetrically and keeps zero and unavailable values distinct", () => {
  for (const [value, label] of [
    [-0.001, "弱负相关"],
    [-0.299999, "弱负相关"],
    [-0.3, "中等负相关"],
    [-0.699999, "中等负相关"],
    [-0.7, "强负相关"],
    [-0.999999, "强负相关"],
    [-1, "完全负相关"],
    [0, "无线性相关"],
    [-0, "无线性相关"],
  ]) {
    assert.equal(correlationStrength(value), label, String(value));
  }
  for (const value of [
    null,
    undefined,
    NaN,
    Infinity,
    -Infinity,
    1.01,
    -1.01,
    "0.7",
  ]) {
    assert.equal(correlationStrength(value), "不可用");
  }
});

test("offers all requested assets and eight time windows", () => {
  assert.deepEqual(
    CORRELATION_ASSETS.map((asset) => asset.symbol),
    ["^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB", "BZ=F"],
  );
  assert.deepEqual(
    CORRELATION_PERIODS.map((period) => period.months),
    [1, 3, 6, 12, 36, 60, 120, 240],
  );
  assert.equal(CORRELATION_PERIODS.at(-1).label, "20年");
});

function correlationView(fetchCorrelationHistory) {
  const source = readFileSync(
    new URL("../src/components/CorrelationView.vue", import.meta.url),
    "utf8",
  );
  const { descriptor } = parse(source);
  const script = compileScript(descriptor, { id: "correlation-range-test" });
  const loadedAssets = script.scriptSetupAst.find(
    (node) =>
      node.type === "VariableDeclaration" &&
      node.declarations.some((item) => item.id.name === "LOADED_ASSETS"),
  );
  const load = script.scriptSetupAst.find(
    (node) => node.type === "FunctionDeclaration" && node.id.name === "load",
  );
  const state = {
    CORRELATION_BASES,
    CRYPTO_CORRELATION_ASSETS,
    markRaw,
    requestId: 0,
    loading: { value: false },
    errors: { value: {} },
    history: { value: {} },
    asOf: { value: asOf },
    updated: { value: "" },
    fetchCorrelationHistory,
  };
  vm.createContext(state);
  vm.runInContext(
    `${descriptor.scriptSetup.content.slice(loadedAssets.start, loadedAssets.end)}\n${descriptor.scriptSetup.content.slice(load.start, load.end)}; this.LOADED_ASSETS = LOADED_ASSETS;`,
    state,
  );
  return state;
}

test("loads every asset with one compact snapshot without deep proxies", async () => {
  let requests = 0;
  const rows = series([100, 101, 103.02, 101.9898]);
  const allAssets = [...CORRELATION_BASES, ...CRYPTO_CORRELATION_ASSETS];
  const state = correlationView(async () => {
    requests++;
    return {
      history: Object.fromEntries(
        allAssets.map((asset) => [asset.symbol, rows]),
      ),
      errors: {},
      timestamp: asOf.toISOString(),
    };
  });
  await state.load();
  assert.equal(requests, 1);
  assert.equal(
    Object.keys(state.history.value).length,
    allAssets.length,
  );
  assert.equal(Object.keys(state.errors.value).length, 0);
  assert.equal(state.loading.value, false);
  assert.equal(isReactive(ref(state.history.value).value.GLD), false);
  assert.equal(state.asOf.value.toISOString(), asOf.toISOString());
});

test("a failed snapshot clears loading and can be retried", async () => {
  const allAssets = [...CORRELATION_BASES, ...CRYPTO_CORRELATION_ASSETS];
  const state = correlationView(async () => {
    throw new Error("network unavailable");
  });
  await state.load();
  assert.equal(state.loading.value, false);
  assert.equal(state.errors.value.GLD, "network unavailable");
  state.fetchCorrelationHistory = async () => ({
    history: Object.fromEntries(
      allAssets.map((asset) => [
        asset.symbol,
        series([100, 101, 102, 103]),
      ]),
    ),
    errors: {},
    timestamp: asOf.toISOString(),
  });
  await state.load();
  assert.equal(Object.keys(state.errors.value).length, 0);
  assert.equal(
    Object.keys(state.history.value).length,
    allAssets.length,
  );
});

test("uses the 13-week Treasury yield rather than long-duration bonds", () => {
  const treasury = CORRELATION_ASSETS.find((asset) => asset.symbol === "^IRX");
  assert.equal(treasury.label, "美国3个月国债");
  assert.equal(treasury.measure, "yield-change");
  assert.ok(!CORRELATION_ASSETS.some((asset) => asset.symbol === "TLT"));
});

test("prepared analysis reuses each window and preserves every pair's results", () => {
  const history = Object.fromEntries(
    CORRELATION_BASES.map((asset, index) => [
      asset.symbol,
      asset.measure === "yield-change"
        ? series([-0.01, 0, 0.02, 0.01])
        : series([100, 101 + index, 103.02 - index, 101.9898 + index]),
    ]),
  );
  const analysis = createCorrelationAnalysis(history, asOf);
  for (const base of CORRELATION_BASES) {
    for (const asset of CORRELATION_BASES) {
      for (const period of CORRELATION_PERIODS) {
        const result = analysis.compare(
          base.symbol,
          asset.symbol,
          period.months,
        );
        assert.deepEqual(
          result,
          assetCorrelation(
            history[base.symbol],
            history[asset.symbol],
            period.months,
            asOf,
            { xMeasure: base.measure, yMeasure: asset.measure },
          ),
        );
        assert.equal(
          analysis.compare(base.symbol, asset.symbol, period.months),
          result,
        );
      }
    }
  }
  assert.deepEqual(analysis.matrix(240), correlationMatrix(history, 240, asOf));
});

test("maps the BRN1! display symbol to Yahoo Brent futures, not WTI", () => {
  const brent = CORRELATION_BASES.find((asset) => asset.short === "BRN1!");
  assert.equal(brent.symbol, "BZ=F");
  assert.equal(brent.label, "布伦特原油");
  assert.equal(brent.measure ?? "return", "return");
  assert.ok(!CORRELATION_ASSETS.some((asset) => asset.symbol === "CL=F"));
});

test("keeps existing baseline order and appends Brent futures", () => {
  assert.deepEqual(
    CORRELATION_BASES.map((asset) => asset.symbol),
    ["GLD", "^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB", "BZ=F"],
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

test("builds a symmetric seven-asset matrix including Brent with self-correlations and isolated errors", () => {
  const history = Object.fromEntries(
    CORRELATION_BASES.map((asset) => [
      asset.symbol,
      series([100, 101, 103.02, 101.9898]),
    ]),
  );
  history["^IRX"] = series([-0.01, 0, 0.02, 0.01]);
  const rows = correlationMatrix(history, 1, asOf);
  assert.equal(rows.length, 7);
  rows.forEach((row, rowIndex) => {
    assert.equal(row.cells.length, 7);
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
  const brentIndex = CORRELATION_BASES.findIndex(
    (asset) => asset.symbol === "BZ=F",
  );
  assert.ok(
    rows[brentIndex].cells.every((cell) => Number.isFinite(cell.coefficient)),
  );
  const failedBrent = correlationMatrix(history, 1, asOf, {
    "BZ=F": "unavailable",
  });
  assert.ok(
    failedBrent[brentIndex].cells.every((cell) => cell.error === "unavailable"),
  );
  assert.ok(
    failedBrent.every((row) => row.cells[brentIndex].error === "unavailable"),
  );
  assert.equal(failedBrent[0].cells[1].error, "");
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
  assert.equal(correlationStart(240, asOf), "2006-03-31");
});

test("twenty-year correlations include returns older than ten years", () => {
  const dates = [
    "2006-03-30",
    "2006-03-31",
    "2006-04-03",
    "2006-04-04",
    "2016-03-30",
    "2016-03-31",
    "2016-04-01",
    "2016-04-04",
    "2026-03-30",
    "2026-03-31",
  ];
  const rows = series(
    [100, 101, 103, 102, 110, 112, 111, 114, 120, 123],
    dates,
  );
  const twentyYears = assetCorrelation(rows, rows, 240, asOf);
  const tenYears = assetCorrelation(rows, rows, 120, asOf);
  assert.equal(twentyYears.points[0].date, "2006-03-31");
  assert.equal(twentyYears.start, "2006-03-30");
  assert.equal(tenYears.points[0].date, "2016-03-31");
  assert.ok(twentyYears.count > tenYears.count);
  assert.ok(Math.abs(twentyYears.coefficient - 1) < 1e-12);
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
