import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import { computed, createSSRApp, markRaw, nextTick, reactive, ref } from "vue";
import { renderToString } from "@vue/server-renderer";
import { barTime, number, percentText } from "../src/format.js";
import { cleanRows, marketMetrics } from "../src/strategies.js";

const source = readFileSync(
  new URL("../src/components/MarketWorkspace.vue", import.meta.url),
  "utf8",
);
const { descriptor } = parse(source);
const script = compileScript(descriptor, { id: "market-refresh-test" });
const names = new Set([
  "load",
  "storeQuote",
  "mergeRows",
  "recordRefreshFailure",
  "refreshLive",
  "refreshQuotes",
  "refreshVisible",
  "markOffline",
]);
const functions = script.scriptSetupAst
  .filter(
    (node) => node.type === "FunctionDeclaration" && names.has(node.id.name),
  )
  .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
  .join("\n");

function bar(date, close) {
  return { date, open: close, high: close, low: close, close, volume: 100 };
}

test("strategy chart markers stay on the actual day or containing week/month without shifting", () => {
  const source = readFileSync(
    new URL("../src/components/CandleChart.vue", import.meta.url),
    "utf8",
  );
  const { descriptor } = parse(source);
  const script = compileScript(descriptor, { id: "strategy-marker-test" });
  const declaration = script.scriptSetupAst.find(
    (node) =>
      node.type === "FunctionDeclaration" && node.id.name === "setMarkers",
  );
  let markers;
  let markerPlugins = 0;
  const state = {
    chart: {},
    candles: {},
    strategyMarkers: null,
    props: {
      interval: "D",
      bars: [bar("2026-11-06", 100), bar("2026-11-09", 110)],
      buyMarkers: [],
      sellMarkers: [],
    },
    themePalette: () => ({}),
    barTime,
    createSeriesMarkers: (_series, result) => {
      markerPlugins++;
      markers = result;
      return {
        setMarkers: (result) => {
          markers = result;
        },
      };
    },
  };
  vm.createContext(state);
  vm.runInContext(
    descriptor.scriptSetup.content.slice(declaration.start, declaration.end),
    state,
  );
  state.props.buyMarkers = [
    { date: "2026-10-30", price: 90 },
    { date: "2026-11-06", price: 100 },
    { date: "2026-11-07", price: 105 },
    { date: "2026-11-10", price: 115 },
  ];
  state.setMarkers();
  assert.deepEqual(
    Array.from(markers, (marker) => marker.time),
    ["2026-11-06"],
  );
  assert.equal(markers[0].position, "atPriceBottom");
  assert.equal(markers[0].price, 100);
  state.props.interval = "W";
  state.props.bars = [bar("2026-11-02", 100), bar("2026-11-09", 110)];
  state.props.buyMarkers = [
    { date: "2026-11-06", price: 100 },
    { date: "2026-11-09", price: 110 },
  ];
  state.setMarkers();
  assert.deepEqual(
    Array.from(markers, (marker) => marker.time),
    ["2026-11-02", "2026-11-09"],
  );
  state.props.interval = "M";
  state.props.bars = [bar("2026-10-01", 90), bar("2026-11-01", 110)];
  state.props.buyMarkers = [
    { date: "2026-11-06", price: 100 },
    { date: "2026-11-09", price: 110 },
  ];
  state.setMarkers();
  assert.deepEqual(
    Array.from(markers, (marker) => marker.time),
    ["2026-11-01"],
  );
  assert.equal(markers[0].text, "买×2");
  assert.equal(markers[0].price, 100);
  state.props.interval = "D";
  state.props.bars = [bar("2026-11-06", 100), bar("2026-11-09", 110)];
  state.props.buyMarkers = [];
  state.props.sellMarkers = [
    { date: "2026-11-06", action: "stop", price: 100 },
    { date: "2026-11-09", price: 110 },
  ];
  state.setMarkers();
  assert.deepEqual(
    Array.from(markers, (marker) => marker.text),
    ["停", "卖"],
  );
  assert.deepEqual(
    Array.from(markers, (marker) => marker.shape),
    ["square", "arrowDown"],
  );
  assert.deepEqual(
    Array.from(markers, (marker) => [marker.position, marker.price]),
    [
      ["atPriceMiddle", 100],
      ["atPriceTop", 110],
    ],
  );
  state.props.sellMarkers = [];
  state.setMarkers();
  assert.equal(markers.length, 0);
  assert.equal(markerPlugins, 1);
});

test("strategy markers stay on the strategy page and follow range or interval changes", () => {
  const template = descriptor.template.content;
  assert.doesNotMatch(descriptor.scriptSetup.content, /view\.value = "chart"/);
  assert.doesNotMatch(template, /buy-markers|sell-markers|zone-bands/);
  assert.match(template, /:active-name="strategyName"/);
  assert.match(template, /@select="strategyName = \$event"/);
  assert.match(
    template,
    /<StrategyView[^>]*:bars="bars"[^>]*:interval="interval"/,
  );
  assert.match(
    template,
    /v-if="view === 'chart' \|\| view === 'strategy'"\s+class="intervals"/,
  );
  assert.match(
    template,
    /v-if="view === 'chart' \|\| view === 'strategy'"\s+ref="indicatorMenu"/,
  );
  assert.match(
    template,
    /<StrategyView[^>]*:show-average="showAverage"[^>]*:show-volume="showVolume"[^>]*:show-macd="showMacd"[^>]*:macd="macd"/,
  );

  const { descriptor: strategyView } = parse(
    readFileSync(
      new URL("../src/components/StrategyView.vue", import.meta.url),
      "utf8",
    ),
  );
  const view = strategyView.template.content;
  const card = view.match(/<section\s[^>]*class="strategy-card"[^>]*>/)?.[0];
  assert.ok(card);
  assert.doesNotMatch(card, /@click|@keydown/);
  assert.match(
    view,
    /<button[^>]*class="strategy-open"[^>]*@click="emit\('select', item\.name\)"/,
  );
  assert.match(
    view,
    /<CandleChart[^>]*:interval="interval"[^>]*:buy-markers="selected\.buys"/,
  );
  assert.match(
    view,
    /<CandleChart[^>]*:show-average="showAverage"[^>]*:show-volume="showVolume"[^>]*:show-macd="showMacd"[^>]*:macd="macd"/,
  );
  assert.match(view, /class="volume-legend"/);
  assert.match(view, /class="macd-legend"/);

  const viewScript = compileScript(strategyView, {
    id: "strategy-select-test",
  });
  const declaration = viewScript.scriptSetupAst.find(
    (node) =>
      node.type === "VariableDeclaration" &&
      node.declarations[0].id.name === "selected",
  );
  const state = {
    props: { activeName: "" },
    strategies: { value: [] },
    ranked: { value: [] },
    computed: (getter) => ({
      get value() {
        return getter();
      },
    }),
  };
  vm.createContext(state);
  vm.runInContext(
    `${strategyView.scriptSetup.content.slice(declaration.start, declaration.end)}; this.selected = selected;`,
    state,
  );
  const preset = { name: "preset", latest: { type: "info" }, buys: [] };
  const oneYear = {
    name: "MA",
    latest: { type: "buy" },
    buys: [{ date: "2026-01-02" }],
  };
  const top = { name: "top", latest: { type: "buy" }, buys: [] };
  state.strategies.value = [preset, top, oneYear];
  state.ranked.value = [preset, top, oneYear];
  assert.equal(state.selected.value.name, "top");
  state.props.activeName = "MA";
  assert.equal(state.selected.value.buys[0].date, "2026-01-02");
  const threeYears = { ...oneYear, buys: [{ date: "2024-01-02" }] };
  state.strategies.value = [preset, top, threeYears];
  assert.equal(state.selected.value.buys[0].date, "2024-01-02");
  state.props.activeName = "preset";
  assert.equal(state.selected.value.name, "top");
});

function navigationState(saved = null, blocked = false) {
  const stored = new Map([["assetwise.navigationOrder", saved]]);
  const state = {
    ref,
    computed,
    markRaw,
    nextTick,
    view: ref("chart"),
    stored,
    localStorage: {
      getItem: (key) => {
        if (blocked) throw new Error("blocked");
        return stored.get(key);
      },
      setItem: (key, value) => {
        if (blocked) throw new Error("blocked");
        stored.set(key, value);
      },
    },
  };
  for (const icon of [
    "CandlestickChart",
    "Target",
    "BarChart3",
    "Table2",
    "ScatterChart",
    "Receipt",
    "Landmark",
  ])
    state[icon] = { render: () => null };
  const navigationNames = new Set([
    "navigationItems",
    "navigationOrder",
    "orderedNavigation",
    "draggedNavigation",
    "navigationDrop",
    "navigationDropAfter",
    "loadNavigationOrder",
    "reorderNavigation",
    "startNavigationDrag",
    "previewNavigationDrop",
    "endNavigationDrag",
    "dropNavigation",
    "keyNavigationMove",
  ]);
  const code = script.scriptSetupAst
    .filter((node) =>
      node.type === "VariableDeclaration"
        ? node.declarations.some((item) => navigationNames.has(item.id.name))
        : node.type === "FunctionDeclaration" &&
          navigationNames.has(node.id.name),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  vm.createContext(state);
  vm.runInContext(
    `${code}; Object.assign(this, { navigationOrder, orderedNavigation, draggedNavigation, navigationDrop, navigationDropAfter });`,
    state,
  );
  return state;
}

test("navigation order restores valid saved tabs and recovers from malformed or blocked storage", () => {
  const defaults = [
    "chart",
    "strategy",
    "holdings",
    "data",
    "correlation",
    "bill",
    "treasury",
  ];
  for (const saved of [null, "invalid JSON", "{}", "null"])
    assert.deepEqual(
      Array.from(navigationState(saved).navigationOrder.value),
      defaults,
    );
  const state = navigationState('["treasury","chart","treasury","removed"]');
  assert.deepEqual(Array.from(state.navigationOrder.value), [
    "treasury",
    "chart",
    "strategy",
    "holdings",
    "data",
    "correlation",
    "bill",
  ]);
  assert.deepEqual(
    Array.from(navigationState(null, true).navigationOrder.value),
    defaults,
  );
});

test("navigation drag supports insertion on either side without switching the selected page", async () => {
  const state = navigationState();
  const event = {
    clientX: 190,
    preventDefault() {},
    currentTarget: { getBoundingClientRect: () => ({ left: 100, width: 100 }) },
    dataTransfer: {
      setData(type, value) {
        assert.equal(type, "text/plain");
        assert.equal(value, "chart");
      },
    },
  };
  state.startNavigationDrag(event, "chart");
  state.previewNavigationDrop(event, "treasury");
  assert.equal(state.navigationDrop.value, "treasury");
  assert.equal(state.navigationDropAfter.value, true);
  assert.equal(state.navigationOrder.value[0], "chart");
  state.dropNavigation(event, "treasury");
  assert.equal(state.navigationOrder.value.at(-1), "chart");
  assert.equal(state.view.value, "chart");
  assert.equal(state.draggedNavigation.value, null);
  assert.equal(state.navigationDrop.value, null);
  const saved = state.stored.get("assetwise.navigationOrder");
  assert.deepEqual(
    Array.from(navigationState(saved).navigationOrder.value),
    Array.from(state.navigationOrder.value),
  );
  state.startNavigationDrag(event, "chart");
  state.dropNavigation({ ...event, clientX: 110 }, "strategy");
  assert.equal(state.navigationOrder.value[0], "chart");
  const snapshot = Array.from(state.navigationOrder.value);
  state.dropNavigation(event, "bill");
  state.reorderNavigation("unknown", "chart");
  assert.deepEqual(Array.from(state.navigationOrder.value), snapshot);
  state.startNavigationDrag(event, "chart");
  state.previewNavigationDrop(event, "bill");
  state.endNavigationDrag();
  assert.deepEqual(Array.from(state.navigationOrder.value), snapshot);
  let focused = false;
  state.keyNavigationMove(
    {
      altKey: true,
      key: "ArrowRight",
      preventDefault() {},
      currentTarget: {
        focus() {
          focused = true;
        },
      },
    },
    "chart",
  );
  await nextTick();
  assert.equal(state.navigationOrder.value[1], "chart");
  assert.equal(focused, true);
  const blocked = navigationState(null, true);
  blocked.reorderNavigation("chart", "treasury", true);
  assert.equal(blocked.navigationOrder.value.at(-1), "chart");
  const template = descriptor.template.content.match(
    /<nav class="main-nav"[\s\S]*?<\/nav>/,
  )?.[0];
  assert.ok(template);
  const html = await renderToString(
    createSSRApp({
      template,
      setup: () => ({ ...state, orderedNavigation: state.orderedNavigation }),
    }),
  );
  assert.equal((html.match(/<button\b/g) || []).length, 7);
  assert.equal((html.match(/draggable="true"/g) || []).length, 7);
  assert.match(html, /aria-current="page"/);
  assert.ok(
    html.indexOf('data-view="strategy"') < html.indexOf('data-view="chart"'),
  );
});

test("market summary resizes vertically within bounds, persists height and resets", () => {
  const functions = script.scriptSetupAst
    .filter(
      (node) =>
        node.type === "FunctionDeclaration" &&
        [
          "summaryResizeLimit",
          "startSummaryResize",
          "moveSummaryResize",
          "endSummaryResize",
          "resetSummaryResize",
          "keySummaryResize",
        ].includes(node.id.name),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const stored = new Map();
  const state = {
    summaryHeight: { value: 0 },
    summaryDrag: null,
    localStorage: {
      setItem: (key, value) => stored.set(key, value),
      removeItem: (key) => stored.delete(key),
    },
  };
  vm.createContext(state);
  vm.runInContext(functions, state);
  let captured;
  const panel = {
    offsetHeight: 120,
    parentElement: {
      offsetHeight: 600,
      querySelector: () => ({ offsetHeight: 350 }),
    },
  };
  const event = {
    button: 0,
    clientY: 500,
    pointerId: 7,
    currentTarget: {
      parentElement: panel,
      setPointerCapture: (value) => {
        captured = value;
      },
    },
  };
  state.startSummaryResize(event);
  assert.equal(captured, 7);
  state.moveSummaryResize({ clientY: 450 });
  assert.equal(state.summaryHeight.value, 170);
  state.moveSummaryResize({ clientY: 0 });
  assert.equal(state.summaryHeight.value, 270);
  state.moveSummaryResize({ clientY: 1000 });
  assert.equal(state.summaryHeight.value, 48);
  state.endSummaryResize();
  assert.equal(stored.get("assetwise.summaryHeight"), "48");
  state.moveSummaryResize({ clientY: 450 });
  assert.equal(state.summaryHeight.value, 48);
  state.resetSummaryResize();
  assert.equal(state.summaryHeight.value, 0);
  assert.equal(stored.has("assetwise.summaryHeight"), false);
  state.startSummaryResize({ ...event, button: 2 });
  assert.equal(state.summaryDrag, null);
  let prevented = false;
  state.keySummaryResize({
    ...event,
    key: "ArrowUp",
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(state.summaryHeight.value, 136);
  state.keySummaryResize({ ...event, key: "Home", preventDefault() {} });
  assert.equal(state.summaryHeight.value, 0);
  panel.parentElement.querySelector = () => ({ offsetHeight: 200 });
  state.startSummaryResize(event);
  state.moveSummaryResize({ clientY: 0 });
  assert.equal(state.summaryHeight.value, 120);
  assert.match(
    descriptor.template.content,
    /class="details-resize summary-resize"/,
  );
  assert.match(
    descriptor.template.content,
    /@pointercancel="endSummaryResize"/,
  );
  assert.match(descriptor.template.content, /@dblclick="resetSummaryResize"/);
});

test("strategy chart resizes vertically by dragging its bottom edge and persists height", () => {
  const { descriptor: strategyView } = parse(
    readFileSync(
      new URL("../src/components/StrategyView.vue", import.meta.url),
      "utf8",
    ),
  );
  const viewScript = compileScript(strategyView, {
    id: "strategy-resize-test",
  });
  const functions = viewScript.scriptSetupAst
    .filter(
      (node) =>
        node.type === "FunctionDeclaration" &&
        /Chart(Resize|Height)|chartHeightLimit/.test(node.id.name),
    )
    .map((node) => strategyView.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const stored = new Map();
  const plot = { offsetHeight: 300, closest: () => ({ clientHeight: 600 }) };
  const state = {
    CHART_HEIGHT_KEY: "assetwise.strategyChartHeight",
    MIN_CHART_HEIGHT: 160,
    plotArea: { value: plot },
    chartHeight: { value: 0 },
    chartCollapsed: { value: false },
    chartDrag: null,
    localStorage: {
      setItem: (key, value) => stored.set(key, value),
      removeItem: (key) => stored.delete(key),
    },
  };
  vm.createContext(state);
  vm.runInContext(functions, state);
  let captured;
  const event = {
    button: 0,
    clientY: 400,
    pointerId: 3,
    currentTarget: { setPointerCapture: (value) => (captured = value) },
  };
  state.startChartResize(event);
  assert.equal(captured, 3);
  state.moveChartResize({ clientY: 450 });
  assert.equal(state.chartHeight.value, 350);
  state.moveChartResize({ clientY: 2000 });
  assert.equal(state.chartHeight.value, 510);
  state.moveChartResize({ clientY: 200 });
  assert.equal(state.chartHeight.value, 160);
  assert.equal(state.chartCollapsed.value, false);
  state.moveChartResize({ clientY: 0 });
  assert.equal(state.chartCollapsed.value, true);
  state.endChartResize();
  assert.equal(stored.get("assetwise.strategyChartHeight"), "0");
  state.moveChartResize({ clientY: 450 });
  assert.equal(state.chartCollapsed.value, true);
  state.startChartResize(event);
  state.moveChartResize({ clientY: 450 });
  assert.equal(state.chartCollapsed.value, true);
  state.moveChartResize({ clientY: 500 });
  assert.equal(state.chartCollapsed.value, false);
  assert.equal(state.chartHeight.value, 160);
  state.endChartResize();
  assert.equal(stored.get("assetwise.strategyChartHeight"), "160");
  const key = (name) =>
    state.keyChartResize({ ...event, key: name, preventDefault() {} });
  plot.offsetHeight = 160;
  key("ArrowUp");
  assert.equal(state.chartCollapsed.value, true);
  assert.equal(stored.get("assetwise.strategyChartHeight"), "0");
  key("ArrowDown");
  assert.equal(state.chartCollapsed.value, false);
  assert.equal(state.chartHeight.value, 160);
  plot.offsetHeight = 300;
  key("ArrowDown");
  assert.equal(state.chartHeight.value, 316);
  state.chartCollapsed.value = true;
  state.resetChartResize();
  assert.equal(state.chartCollapsed.value, false);
  assert.equal(state.chartHeight.value, 0);
  assert.equal(stored.has("assetwise.strategyChartHeight"), false);
  state.startChartResize({ ...event, button: 2 });
  state.moveChartResize({ clientY: 450 });
  assert.equal(state.chartHeight.value, 0);
  const template = strategyView.template.content;
  assert.match(
    template,
    /class="strategy-chart-resize"[\s\S]*?@pointerdown="startChartResize"/,
  );
  assert.match(template, /@dblclick="resetChartResize"/);
  assert.match(template, /ref="plotArea"/);
});

test("market chart renders four daily metrics and updates for data, symbol and loading", async () => {
  const declarations = script.scriptSetupAst
    .filter(
      (node) =>
        node.type === "VariableDeclaration" &&
        node.declarations.some((item) =>
          ["chartMetrics", "marketStats"].includes(item.id.name),
        ),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const state = {
    computed,
    marketMetrics,
    number,
    percentText,
    rows: ref([
      bar("2025-01-01", 100),
      bar("2025-06-01", 80),
      bar("2026-01-01", 110),
    ]),
    symbol: ref("AAPL"),
    loading: ref(false),
    error: ref(""),
    interval: ref("D"),
    referenceRows: reactive({}),
  };
  state.rows.value = Array.from({ length: 25 }, (_, index) => {
    const date = new Date(Date.parse("2025-01-01") + index * 15 * 86400000)
      .toISOString()
      .slice(0, 10);
    return bar(
      date,
      index <= 12 ? 100 - (index * 20) / 12 : 80 + ((index - 12) * 30) / 12,
    );
  });
  state.rows.value.at(-1).date = "2026-01-01";
  vm.createContext(state);
  vm.runInContext(
    `${declarations}; Object.assign(this, { chartMetrics, marketStats });`,
    state,
  );
  const stats = state.marketStats.value;
  assert.deepEqual(
    Array.from(stats, (stat) => stat.label),
    ["年化收益率", "年化波动率", "夏普比率", "最大回撤"],
  );
  assert.equal(stats[0].display, "+10.00%");
  assert.equal(stats[3].display, "-20.00%");
  assert.match(stats[2].hint, /T-Bill.*\^IRX/);
  assert.match(stats[2].hint, /XIRR/);
  assert.match(stats[2].hint, /不足90天/);
  assert.match(stats[2].hint, /缺失利率按0%/);
  assert.equal(
    stats[2].display,
    number(marketMetrics(state.rows.value, "AAPL").sharpe),
  );
  state.interval.value = "M";
  assert.equal(state.marketStats.value, stats);
  state.referenceRows["^IRX"] = state.rows.value.map((row) => ({
    ...row,
    open: 5,
    high: 5,
    low: 5,
    close: 5,
  }));
  const expectedSharpe = marketMetrics(
    state.rows.value,
    "AAPL",
    state.referenceRows["^IRX"],
  ).sharpe;
  assert.equal(state.marketStats.value[2].display, number(expectedSharpe));
  assert.ok(Number.isFinite(expectedSharpe));
  const section = descriptor.template.content.match(
    /<section\s+v-(?:else-)?if="view === 'chart'"\s+class="market-summary market-performance"[\s\S]*?<\/section>/,
  )?.[0];
  assert.ok(section);
  const app = createSSRApp({
    template: section.replace("v-else-if=", "v-if="),
    setup: () => ({ ...state, view: "chart", marketStats: state.marketStats }),
  });
  const html = await renderToString(app);
  assert.equal((html.match(/<strong\b/g) || []).length, 4);
  assert.match(html, /\+10.00%/);
  assert.match(html, /-20.00%/);
  state.rows.value = state.rows.value.map((row) => ({
    ...row,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
  }));
  assert.equal(state.marketStats.value[0].display, "+0.00%");
  assert.equal(state.marketStats.value[1].display, "0.00%");
  assert.equal(state.marketStats.value[2].display, number(null));
  state.symbol.value = "^IRX";
  assert.ok(state.marketStats.value.every((stat) => stat.display === "不适用"));
  state.loading.value = true;
  assert.ok(
    state.marketStats.value.every((stat) => stat.display === number(null)),
  );
  state.loading.value = false;
  state.error.value = "network unavailable";
  assert.ok(
    state.marketStats.value.every((stat) => stat.display === number(null)),
  );
});

test("shared reference loader retains zero T-Bill rates and deduplicates requests", async () => {
  const source = readFileSync(
    new URL("../src/referenceStore.js", import.meta.url),
    "utf8",
  );
  const state = {
    referenceRows: reactive({}),
    pending: new Set(),
    cleanRows,
    markRaw,
    requests: [],
    fetchStockData: async (code, period) => {
      state.requests.push([code, period]);
      return { data: { data: [bar("2026-11-05", 0), bar("2026-11-06", 5)] } };
    },
  };
  vm.createContext(state);
  vm.runInContext(
    source
      .slice(source.indexOf("export function loadReferenceRows"))
      .replace(/^export /, ""),
    state,
  );
  state.loadReferenceRows(["^IRX"]);
  state.loadReferenceRows(["^IRX"]);
  await new Promise(setImmediate);
  assert.deepEqual(state.requests, [["^IRX", "max"]]);
  assert.deepEqual(
    state.referenceRows["^IRX"].map((row) => row.close),
    [0, 5],
  );
  state.loadReferenceRows(["^IRX"]);
  assert.equal(state.requests.length, 1);
});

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
    connected: { value: true },
    dataSource: { value: "Yahoo Finance" },
    dataWarning: { value: "" },
    dataMarketTime: { value: "" },
    strategySymbol: "^NDX",
    strategyRows: { value: [] },
    requestId: 0,
    disposed: false,
    liveRefreshing: false,
    quotesRefreshing: false,
    lastVerifiedAt: 0,
    consecutiveFailures: 0,
    nextLiveRefreshAt: 0,
    LIVE_REFRESH_MS: 3000,
    MAX_CHECK_AGE_MS: 90000,
    document: { hidden: false },
    navigator: { onLine: true },
    marketOpen: () => true,
    fetchStockQuotes: async () => ({ quotes: {} }),
    loadReferenceRows: () => {},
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
  const references = [];
  state.loadReferenceRows = (codes) => references.push(...codes);
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (_symbol, period) => {
    assert.equal(period, "10y");
    return fetchData();
  };
  await state.load();
  assert.equal(state.rows.value.length, 2);
  assert.equal(state.loading.value, false);
  assert.deepEqual(references, ["^IRX"]);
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

test("closed markets still refresh newly available closing data", async () => {
  const state = workspace({ marketOpen: () => false });
  await state.refreshLive();
  assert.equal(state.rows.value.at(-1).date, "2026-11-02");
  assert.equal(state.quotes.value["^NDX"].close, 105);
});

test("database fallback warning clears when provider data recovers", async () => {
  const state = workspace();
  const fetchData = state.fetchStockData;
  const warning = "行情源暂不可用，显示本地历史数据（截至 2026-10-30）";
  state.fetchStockData = async () => {
    const response = await fetchData();
    response.data.source = "Database cache";
    response.data.warning = warning;
    return response;
  };
  await state.load(true);
  assert.equal(state.dataSource.value, "Database cache");
  assert.equal(state.dataWarning.value, warning);

  state.fetchStockData = fetchData;
  await state.load(true);
  assert.equal(state.dataSource.value, "Yahoo Finance");
  assert.equal(state.dataWarning.value, "");
});

test("failed background refresh preserves the chart and shows a warning", async () => {
  const state = workspace({
    fetchStockData: async () => {
      throw new Error("行情请求失败");
    },
  });
  const previous = state.rows.value;
  await state.load(true);
  assert.equal(state.rows.value, previous);
  assert.equal(state.dataWarning.value, "行情请求失败");
  assert.equal(state.error.value, "");
});

test("manual refresh bypasses cache without clearing existing chart history", async () => {
  const state = workspace();
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (symbol, period, interval, options) => {
    assert.equal(symbol, "^NDX");
    assert.equal(period, "5d");
    assert.equal(interval, "1d");
    assert.equal(options.forceRefresh, true);
    return fetchData();
  };
  await state.load(false, true);
  assert.deepEqual(
    Array.from(state.rows.value, (row) => row.close),
    [90, 101, 105],
  );
});

test("old successful responses cannot roll the chart back", async () => {
  const state = workspace({
    rows: { value: [bar("2026-11-05", 200)] },
    fetchStockData: async () => ({ data: { data: [bar("2026-11-04", 100)] } }),
  });
  const previous = state.rows.value;
  await state.load(true);
  assert.equal(state.rows.value, previous);
  assert.match(state.dataWarning.value, /较旧/);
});

test("same-day responses are ordered by market time, not request time or price", async () => {
  const state = workspace({
    rows: { value: [bar("2026-11-05", 200)] },
    dataMarketTime: { value: "2026-11-05T20:00:00Z" },
    fetchStockData: async () => ({
      data: {
        data: [bar("2026-11-05", 100)],
        market_time: "2026-11-05T19:00:00Z",
      },
    }),
  });
  await state.load(true);
  assert.equal(state.rows.value.at(-1).close, 200);
  state.fetchStockData = async () => ({
    data: {
      data: [bar("2026-11-05", 100)],
      market_time: "2026-11-05T21:00:00Z",
    },
    timestamp: "2026-11-05T21:01:00Z",
  });
  await state.load(true);
  assert.equal(state.rows.value.at(-1).close, 100);
});

test("background failures back off and recovery clears the warning", async () => {
  let requests = 0;
  const state = workspace({
    fetchStockData: async () => {
      requests++;
      throw new Error("provider unavailable");
    },
  });
  await state.refreshLive();
  await state.refreshLive();
  assert.equal(requests, 1);
  assert.ok(state.nextLiveRefreshAt > Date.now());
  state.fetchStockData = async (_symbol, _period, _interval, options) => {
    assert.equal(options.forceRefresh, true);
    return {
      data: { data: [bar("2026-11-05", 200)] },
      timestamp: "2026-11-05T21:00:00Z",
    };
  };
  state.nextLiveRefreshAt = 0;
  await state.refreshLive();
  assert.equal(state.dataWarning.value, "");
  assert.equal(state.consecutiveFailures, 0);
});

test("successful background recovery clears an initial load error", async () => {
  const state = workspace({
    rows: { value: [] },
    error: { value: "initial request failed" },
  });
  await state.load(true);
  assert.equal(state.error.value, "");
  assert.ok(state.rows.value.length > 0);
});

test("a new foreground selection does not inherit the previous symbol's retry delay", async () => {
  const state = workspace({
    nextLiveRefreshAt: Date.now() + 60000,
    consecutiveFailures: 5,
  });
  await state.load();
  assert.equal(state.nextLiveRefreshAt, 0);
  assert.equal(state.consecutiveFailures, 0);
});

test("stale verification timestamps are not refreshed by a new response timestamp", async () => {
  const state = workspace({
    fetchStockData: async () => ({
      data: {
        data: [bar("2026-11-05", 200)],
        checked_at: new Date(Date.now() - 120000).toISOString(),
      },
      timestamp: new Date().toISOString(),
    }),
  });
  await state.load(true);
  assert.match(state.dataWarning.value, /90秒/);
  assert.equal(state.lastVerifiedAt, 0);
});

test("offline pages do not request data and resume immediately when visible online", async () => {
  const state = workspace({ navigator: { onLine: false } });
  let requests = 0;
  const fetchData = state.fetchStockData;
  state.fetchStockData = async (...args) => {
    requests++;
    return fetchData(...args);
  };
  await state.refreshLive();
  assert.equal(requests, 0);
  assert.match(state.dataWarning.value, /网络已断开/);
  state.navigator.onLine = true;
  state.nextLiveRefreshAt = Date.now() + 60000;
  state.refreshVisible();
  await new Promise(setImmediate);
  assert.equal(requests, 1);
  assert.equal(state.dataWarning.value, "");
});

test("sidebar prices cannot regress to an older trading date", async () => {
  const state = workspace({
    quotes: { value: { AAPL: { date: "2026-11-05", close: 200 } } },
    fetchStockQuotes: async () => ({
      quotes: { AAPL: { date: "2026-11-04", close: 100 } },
    }),
  });
  await state.refreshQuotes();
  assert.equal(state.quotes.value.AAPL.close, 200);
});

test("new chart data also updates previously loaded strategy history", async () => {
  const state = workspace({
    strategyRows: { value: [bar("2020-01-02", 50), bar("2026-10-30", 100)] },
  });
  await state.load(true);
  assert.deepEqual(
    Array.from(state.strategyRows.value, (row) => row.close),
    [50, 101, 105],
  );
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
