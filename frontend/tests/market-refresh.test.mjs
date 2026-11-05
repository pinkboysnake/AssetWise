import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";

const source = readFileSync(
  new URL("../src/components/MarketWorkspace.vue", import.meta.url),
  "utf8",
);
const { descriptor } = parse(source);
const script = compileScript(descriptor, { id: "market-refresh-test" });
const names = new Set(["load", "storeQuote", "refreshLive", "refreshQuotes"]);
const functions = script.scriptSetupAst
  .filter(
    (node) => node.type === "FunctionDeclaration" && names.has(node.id.name),
  )
  .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
  .join("\n");

function bar(date, close) {
  return { date, open: close, high: close, low: close, close, volume: 100 };
}

function workspace(overrides = {}) {
  const state = {
    rows: { value: [bar("2025-01-02", 90), bar("2026-10-30", 100)] },
    symbol: { value: "^NDX" },
    period: { value: "10y" },
    quotes: { value: {} },
    allSymbols: { value: ["^NDX", "AAPL"] },
    loading: { value: false },
    error: { value: "" },
    hovered: { value: null },
    updatedAt: { value: "" },
    strategySymbol: "^NDX",
    requestId: 0,
    disposed: false,
    liveRefreshing: false,
    quotesRefreshing: false,
    document: { hidden: false },
    marketOpen: () => true,
    fetchStockQuotes: async () => ({ quotes: {} }),
    fetchStockData: async () => ({
      data: { data: [bar("2026-10-30", 101), bar("2026-11-02", 105)] },
      timestamp: "2026-11-02T15:00:00Z",
    }),
    ...overrides,
  };
  vm.createContext(state);
  vm.runInContext(functions, state);
  return state;
}

test("background refresh fetches five days and merges without losing history", async () => {
  const state = workspace();
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (symbol, period) => {
    assert.equal(symbol, "^NDX");
    assert.equal(period, "5d");
    return fetchData();
  };
  await state.load(true);
  assert.deepEqual(
    Array.from(state.rows.value, (row) => row.close),
    [90, 101, 105],
  );
  assert.equal(state.quotes.value["^NDX"].close, 105);
  assert.equal(state.quotes.value["^NDX"].change, 4);
});

test("foreground load still requests the selected full period", async () => {
  const state = workspace();
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (_symbol, period) => {
    assert.equal(period, "10y");
    return fetchData();
  };
  await state.load();
  assert.equal(state.rows.value.length, 2);
  assert.equal(state.loading.value, false);
});

test("chart and strategy share the monthly range controls", () => {
  const declaration = script.scriptSetupAst.find(
    (node) =>
      node.type === "VariableDeclaration" &&
      node.declarations.some((item) => item.id.name === "periods"),
  );
  const options = vm.runInNewContext(
    `${descriptor.scriptSetup.content.slice(declaration.start, declaration.end)}; periods`,
  );
  assert.deepEqual(
    Array.from(options, (item) => [item.value, item.label]),
    [
      ["1mo", "1个月"],
      ["3mo", "3个月"],
      ["6mo", "6个月"],
      ["1y", "1年"],
      ["3y", "3年"],
      ["5y", "5年"],
      ["10y", "10年"],
      ["20y", "20年"],
    ],
  );
  assert.match(
    descriptor.template.content,
    /v-if="view === 'chart' \|\| view === 'strategy'"\s+class="range-options"/,
  );
});

const strategySource = readFileSync(
  new URL("../src/components/StrategyView.vue", import.meta.url),
  "utf8",
);
const { descriptor: strategyDescriptor } = parse(strategySource);
const strategyScript = compileScript(strategyDescriptor, {
  id: "strategy-range-test",
});
const windowDeclarations = strategyScript.scriptSetupAst
  .filter(
    (node) =>
      node.type === "VariableDeclaration" &&
      node.declarations.some((item) =>
        ["WINDOW_DAYS", "windowStart"].includes(item.id.name),
      ),
  )
  .map((node) =>
    strategyDescriptor.scriptSetup.content.slice(node.start, node.end),
  )
  .join("\n");

for (const [period, days] of [
  ["1mo", 31],
  ["3mo", 93],
  ["6mo", 186],
  ["20y", 7320],
]) {
  test(`${period} loads the requested chart range and matching strategy window`, async () => {
    const state = workspace({ period: { value: period } });
    const fetchData = state.fetchStockData;
    state.fetchStockData = async (_symbol, requested) => {
      assert.equal(requested, period);
      return fetchData();
    };
    await state.load();
    assert.equal(state.error.value, "");
    const today = new Date();
    const midnight = Date.UTC(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
    );
    const start = vm.runInNewContext(
      `${windowDeclarations}; windowStart.value`,
      {
        props: { period },
        computed: (getter) => ({ value: getter() }),
        Date,
      },
    );
    assert.equal((midnight - Date.parse(start)) / 86400000, days);
  });
}

test("twenty-year strategies load full history for indicator warmup", async () => {
  const requested = [];
  const state = workspace({
    period: { value: "20y" },
    strategySymbol: "",
    strategyRows: { value: [] },
  });
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (_symbol, period) => {
    requested.push(period);
    return fetchData();
  };
  await state.load();
  await new Promise(setImmediate);
  assert.deepEqual(requested, ["20y", "max"]);
  assert.equal(state.strategyRows.value.length, 2);
});

test("twenty-year daily history can fit the full chart viewport", () => {
  const chartSource = readFileSync(
    new URL("../src/components/CandleChart.vue", import.meta.url),
    "utf8",
  );
  const { descriptor: chartDescriptor } = parse(chartSource);
  const chartScript = compileScript(chartDescriptor, {
    id: "chart-range-test",
  });
  const chartFunctions = chartScript.scriptSetupAst
    .filter(
      (node) =>
        node.type === "FunctionDeclaration" &&
        ["colors", "paneBottom"].includes(node.id.name),
    )
    .map((node) =>
      chartDescriptor.scriptSetup.content.slice(node.start, node.end),
    )
    .join("\n");
  const options = vm.runInNewContext(`${chartFunctions}; colors()`, {
    props: {},
    themePalette: () => ({}),
    ColorType: { Solid: "solid" },
    CrosshairMode: { Normal: 0 },
  });
  assert.ok(options.timeScale.minBarSpacing * 7320 <= 600);
  assert.equal(options.timeScale.barSpacing, 9);
});

test("invalid background data preserves the existing chart", async () => {
  const state = workspace({
    fetchStockData: async () => ({ data: { data: [bar("invalid", NaN)] } }),
  });
  const previous = state.rows.value;
  await state.load(true);
  assert.equal(state.rows.value, previous);
});

test("slow chart requests do not overlap", async () => {
  const state = workspace();
  let release;
  let requests = 0;
  state.fetchStockData = () => {
    requests++;
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const pending = state.refreshLive();
  await state.refreshLive();
  assert.equal(requests, 1);
  release({ data: { data: [] } });
  await pending;
  assert.equal(state.liveRefreshing, false);
});

test("sidebar quotes cannot overwrite the selected chart price", async () => {
  const state = workspace({
    fetchStockQuotes: async () => ({
      quotes: {
        "^NDX": { close: 99 },
        AAPL: { close: 200 },
      },
    }),
  });
  await state.load(true);
  await state.refreshQuotes();
  assert.equal(state.quotes.value["^NDX"].close, 105);
  assert.equal(state.quotes.value.AAPL.close, 200);
});

test("hidden pages stop both chart and sidebar polling", async () => {
  const state = workspace({
    document: { hidden: true },
    fetchStockData: () => assert.fail("hidden chart request"),
    fetchStockQuotes: () => assert.fail("hidden sidebar request"),
  });
  await state.refreshLive();
  await state.refreshQuotes();
});
