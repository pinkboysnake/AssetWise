import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { compileScript, parse } from "@vue/compiler-sfc";
import { computed, createSSRApp, markRaw, nextTick, reactive, ref, watch } from "vue";
import { renderToString } from "@vue/server-renderer";
import { barTime, number, percentText } from "../src/format.js";
import { adx, cleanRows, kdj, marketMetrics, rsi } from "../src/strategies.js";
import {
  DEFAULT_INDICATOR_PARAMS,
  computeMacd,
  isDefaultIndicatorParams,
  legendOffset,
  normalizeIndicatorParams,
  oscillatorBand,
  oscillatorHeight,
} from "../src/chartLayout.js";
import { describeStrategy } from "../src/strategyDescriptions.js";
import { createTradeMarkers } from "../src/tradeMarkers.js";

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
  "dailyRows",
  "requestHistory",
  "saveSnapshot",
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

test("RSI chart data retains warmup gaps, clears on disable, and reserves a separate scale band", () => {
  const { descriptor: candle } = parse(readFileSync(
    new URL("../src/components/CandleChart.vue", import.meta.url), "utf8",
  ));
  const parsed = compileScript(candle, { id: "rsi-chart-test" });
  const names = new Set(["paneBottom", "lowerHeight", "bandOffsets", "applyScaleMargins", "updateRsi", "updateKdj", "updateDmi", "updatePe"]);
  const code = parsed.scriptSetupAst.filter(node =>
    node.type === "FunctionDeclaration" && names.has(node.id.name),
  ).map(node => candle.scriptSetup.content.slice(node.start, node.end)).join("\n");
  const margins = {};
  let points;
  const kdjPoints = {};
  const kdjSeries = key => ({ setData: data => { kdjPoints[key] = data; } });
  const dmiPoints = {};
  const dmiSeries = key => ({ setData: data => { dmiPoints[key] = data; } });
  const peSeries = {
    applyOptions() {},
    setData(data) { this.data = data; },
    priceScale: () => ({ applyOptions: options => { margins.pe = options; } }),
  };
  const state = {
    peLine: { ...peSeries },
    percentileLine: { ...peSeries },
    peValues: { value: [{ pe: 7.3, percentile: 66 }] },
    oscillatorBand,
    oscillatorHeight,
    props: { showVolume: true, showMacd: true, showRsi: false, showKdj: false, showDmi: false, bars: [] },
    rsiValues: { value: [] },
    kdjValues: { value: { k: [], d: [], j: [] } },
    dmiValues: { value: { plus: [], minus: [], value: [] } },
    chart: { priceScale: key => ({ applyOptions: options => { margins[key] = options; } }) },
    rsiLine: {
      setData: data => { points = data; },
      priceScale: () => ({ applyOptions: options => { margins.rsi = options; } }),
    },
    kdjK: {
      ...kdjSeries("k"),
      priceScale: () => ({ applyOptions: options => { margins.kdj = options; } }),
    },
    kdjD: kdjSeries("d"),
    kdjJ: kdjSeries("j"),
    dmiPlus: dmiSeries("plus"),
    dmiMinus: dmiSeries("minus"),
    dmiAdx: {
      ...dmiSeries("adx"),
      priceScale: () => ({ applyOptions: options => { margins.dmi = options; } }),
    },
  };
  vm.createContext(state);
  vm.runInContext(code, state);
  state.applyScaleMargins();
  assert.equal(margins.right.scaleMargins.bottom, 0.35);
  state.props.showRsi = true;
  state.applyScaleMargins();
  assert.ok(Math.abs(margins.right.scaleMargins.bottom - 0.65) < 1e-12);
  const rsiCurveFraction = 1 - margins.rsi.scaleMargins.top - margins.rsi.scaleMargins.bottom;
  assert.ok(rsiCurveFraction >= 0.25, "RSI curve gets at least 25% of chart height");
  assert.ok(1 - margins.right.scaleMargins.bottom < margins.volume.scaleMargins.top);
  assert.ok(1 - margins.volume.scaleMargins.bottom <= margins.macd.scaleMargins.top);
  assert.ok(1 - margins.macd.scaleMargins.bottom < margins.rsi.scaleMargins.top);
  state.props.bars = Array.from({ length: 16 }, (_, i) =>
    bar(`2026-11-${String(i + 1).padStart(2, "0")}`, 100 + i));
  state.rsiValues.value = rsi(state.props.bars.map(row => row.close));
  state.updateRsi();
  assert.equal(points.length, 16);
  assert.ok(points.slice(0, 14).every(point => !("value" in point)));
  assert.equal(points[14].value, 100);
  assert.equal(points[14].time, "2026-11-15");
  state.props.bars = [bar("2026-11-01", 50)];
  state.rsiValues.value = [null];
  state.updateRsi();
  assert.equal(points.length, 1);
  assert.equal("value" in points[0], false);
  state.props.showRsi = false;
  state.updateRsi();
  state.applyScaleMargins();
  assert.equal(points.length, 0);
  assert.equal(margins.macd.scaleMargins.bottom, 0);
  assert.equal(margins.right.scaleMargins.bottom, 0.35);
  state.props.showKdj = true;
  state.props.bars = Array.from({ length: 10 }, (_, i) =>
    bar(`2026-11-${String(i + 1).padStart(2, "0")}`, 100 + i));
  state.kdjValues.value = kdj(state.props.bars);
  state.updateKdj();
  state.applyScaleMargins();
  assert.equal(kdjPoints.j.length, 10);
  assert.ok(kdjPoints.k.slice(0, 8).every(point => !("value" in point)));
  assert.equal(kdjPoints.d[9].value, state.kdjValues.value.d[9]);
  assert.ok(1 - margins.kdj.scaleMargins.top - margins.kdj.scaleMargins.bottom >= 0.25);
  state.props.showRsi = true;
  state.applyScaleMargins();
  assert.ok(Math.abs(margins.right.scaleMargins.bottom - 0.75) < 1e-12);
  assert.ok(1 - margins.macd.scaleMargins.bottom < margins.rsi.scaleMargins.top);
  assert.ok(1 - margins.rsi.scaleMargins.bottom < margins.kdj.scaleMargins.top, "KDJ sits below RSI");
  assert.deepEqual(legendOffset(2, true, true), { bottom: "42%" });
  assert.deepEqual(legendOffset(18, true, false), { bottom: "48%" });
  assert.equal(legendOffset(18, false, false), undefined);
  state.props.showDmi = true;
  state.props.bars = Array.from({ length: 30 }, (_, i) =>
    bar(`2026-11-${String(i + 1).padStart(2, "0")}`, 100 + i));
  state.dmiValues.value = adx(state.props.bars);
  state.updateDmi();
  state.applyScaleMargins();
  assert.equal(dmiPoints.adx.length, 30);
  assert.ok(dmiPoints.plus.slice(0, 14).every(point => !("value" in point)));
  assert.ok(dmiPoints.adx.slice(0, 27).every(point => !("value" in point)));
  assert.equal(dmiPoints.adx[29].value, state.dmiValues.value.value[29]);
  assert.ok(Math.abs(margins.right.scaleMargins.bottom - 0.8) < 1e-12);
  assert.ok(1 - margins.macd.scaleMargins.bottom < margins.dmi.scaleMargins.top);
  assert.ok(1 - margins.dmi.scaleMargins.bottom < margins.rsi.scaleMargins.top, "DMI sits above RSI");
  assert.ok(1 - margins.rsi.scaleMargins.bottom < margins.kdj.scaleMargins.top);
  assert.deepEqual(legendOffset(2, true, true, true), { bottom: "47%" });
  state.props.showPe = true;
  state.applyScaleMargins();
  state.updatePe();
  assert.ok(1 - margins.pe.scaleMargins.bottom < margins.dmi.scaleMargins.top);
  assert.ok(margins.right.scaleMargins.bottom < 0.9);
  assert.equal(state.peLine.data[0].value, 7.3);
  assert.equal(state.percentileLine.data[0].value, 66);
  assert.equal(state.percentileLine.data[1].value, undefined);
  state.props.showPe = false;
  state.updatePe();
  assert.equal(state.percentileLine.data.length, 0);
  state.props.showRsi = false;
  state.props.showKdj = false;
  state.applyScaleMargins();
  assert.ok(Math.abs(margins.dmi.scaleMargins.top - 0.72) < 1e-12);
  assert.ok(Math.abs(margins.dmi.scaleMargins.bottom - 0.03) < 1e-12);
  state.props.showDmi = false;
  state.updateDmi();
  assert.deepEqual(Object.values(dmiPoints).map(data => data.length), [0, 0, 0]);
  state.props.showKdj = true;
  state.props.showRsi = true;
  state.props.showKdj = false;
  state.updateKdj();
  assert.deepEqual(Object.values(kdjPoints).map(data => data.length), [0, 0, 0]);
  assert.match(descriptor.template.content, /v-model="showKdj"/);
  assert.match(descriptor.template.content, /<CandleChart[\s\S]*?:show-kdj="showKdj"/);
  assert.match(descriptor.template.content, /<StrategyView[\s\S]*?:show-kdj="showKdj"/);
  assert.match(descriptor.template.content, /v-model="showDmi"/);
  assert.match(descriptor.template.content, /<CandleChart[\s\S]*?:show-dmi="showDmi"/);
  assert.match(descriptor.template.content, /<StrategyView[\s\S]*?:show-dmi="showDmi"/);
  assert.match(descriptor.template.content, /v-model="showRsi"/);
  assert.match(descriptor.template.content, /<CandleChart[\s\S]*?:show-rsi="showRsi"/);
  assert.match(descriptor.template.content, /<StrategyView[\s\S]*?:show-rsi="showRsi"/);
  const strategy = readFileSync(new URL("../src/components/StrategyView.vue", import.meta.url), "utf8");
  assert.match(strategy, /<CandleChart[\s\S]*?:show-rsi="showRsi"/);
  assert.match(strategy, /<CandleChart[\s\S]*?:show-kdj="showKdj"/);
  assert.match(strategy, /<CandleChart[\s\S]*?:show-dmi="showDmi"/);
});

test("indicator parameters normalize within bounds, update MACD/chart series, and support reset", () => {
  assert.deepEqual(normalizeIndicatorParams(), DEFAULT_INDICATOR_PARAMS);
  assert.equal(isDefaultIndicatorParams(DEFAULT_INDICATOR_PARAMS), true);

  const custom = normalizeIndicatorParams({
    ma: ["5", 9999, "abc"],
    macd: [0, "400", 5],
    rsi: 1,
    kdj: ["14", 0, 150],
    dmi: "7.8",
  });
  assert.deepEqual(custom, {
    ma: [5, 500, 120],
    macd: [1, 300, 5],
    rsi: 2,
    kdj: [14, 1, 100],
    dmi: 8,
  });
  assert.equal(isDefaultIndicatorParams(custom), false);

  const bars = Array.from({ length: 20 }, (_, i) =>
    bar(`2026-11-${String(i + 1).padStart(2, "0")}`, 100 + i * 2),
  );
  assert.equal(computeMacd(bars, [12, 26, 9]), null);
  const fastMacd = computeMacd(bars, [5, 10, 4]);
  assert.equal(fastMacd.dif.length, 20);
  assert.ok(fastMacd.dif[19] > 0);

  const { descriptor: candle } = parse(
    readFileSync(new URL("../src/components/CandleChart.vue", import.meta.url), "utf8"),
  );
  const parsed = compileScript(candle, { id: "macd-update-test" });
  const updateMacdCode = parsed.scriptSetupAst
    .filter(node => node.type === "FunctionDeclaration" && node.id.name === "updateMacd")
    .map(node => candle.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const macdData = {};
  const macdState = {
    props: { bars, macd: fastMacd, theme: "comfort" },
    themePalette: () => ({ green: "#236b55", red: "#a64545" }),
    macdHist: { setData: data => { macdData.hist = data; } },
    macdDif: { setData: data => { macdData.dif = data; } },
    macdDea: { setData: data => { macdData.dea = data; } },
  };
  vm.runInNewContext(`${updateMacdCode}; updateMacd()`, macdState);
  assert.equal(macdData.dif.length, 20);
  macdState.props.macd = null;
  vm.runInNewContext(`${updateMacdCode}; updateMacd()`, macdState);
  assert.deepEqual(Object.values(macdData).map(data => data.length), [0, 0, 0]);

  assert.match(descriptor.template.content, /:average-periods="indicatorParams\.ma"/);
  assert.match(descriptor.template.content, /:rsi-period="indicatorParams\.rsi"/);
  assert.match(descriptor.template.content, /:kdj-params="indicatorParams\.kdj"/);
  assert.match(descriptor.template.content, /:dmi-period="indicatorParams\.dmi"/);
  assert.match(descriptor.template.content, /<StrategyView[\s\S]*?:macd-params="indicatorParams\.macd"/);
  const strategy = readFileSync(new URL("../src/components/StrategyView.vue", import.meta.url), "utf8");
  assert.match(strategy, /<CandleChart[\s\S]*?:average-periods="averagePeriods"/);
  assert.match(strategy, /<CandleChart[\s\S]*?:rsi-period="rsiPeriod"/);
  assert.match(strategy, /<CandleChart[\s\S]*?:kdj-params="kdjParams"/);
  assert.match(strategy, /<CandleChart[\s\S]*?:dmi-period="dmiPeriod"/);
});

test("strategy chart markers stay on their dates and sit outside candles for readability", () => {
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
    themePalette: () => ({ "chart-blue": "blue", "chart-gold": "gold" }),
    barTime,
    createTradeMarkers: () => {
      markerPlugins++;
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
  assert.equal(markers[0].position, "belowBar");
  assert.equal(markers[0].color, "gold");
  assert.equal("price" in markers[0], false);
  assert.equal(markers[0].text, "b");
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
  assert.equal(markers[0].text, "b×2");
  assert.equal(markers[0].position, "belowBar");
  assert.equal(markers[0].color, "gold");
  state.props.buyMarkers = [
    { date: "2026-11-06", price: 100, amount: 100 },
    { date: "2026-11-09", price: 110, amount: 10000 },
  ];
  state.setMarkers();
  assert.equal(markers[0].text, "b×2");
  assert.equal(markers[0].color, "blue");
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
    ["stop", "s"],
  );
  assert.deepEqual(
    Array.from(markers, (marker) => marker.shape),
    ["square", "arrowDown"],
  );
  assert.deepEqual(
    Array.from(markers, (marker) => marker.position),
    ["aboveBar", "aboveBar"],
  );
  state.props.sellMarkers = [{ date: "2026-11-06", action: "short", price: 100 }];
  state.props.buyMarkers = [{ date: "2026-11-09", action: "cover", price: 110 }];
  state.setMarkers();
  assert.deepEqual(Array.from(markers, (marker) => marker.text), ["s", "b"]);
  assert.deepEqual(
    Array.from(markers, (marker) => marker.position),
    ["aboveBar", "belowBar"],
  );
  state.props.buyMarkers = [{ date: "2026-11-06", price: 100 }];
  state.props.sellMarkers = [{ date: "2026-11-06", price: 100 }];
  state.setMarkers();
  assert.deepEqual(
    Array.from(markers, (marker) => [marker.time, marker.text, marker.position]),
    [
      ["2026-11-06", "b", "belowBar"],
      ["2026-11-06", "s", "aboveBar"],
    ],
  );
  state.props.sellMarkers = [];
  state.props.buyMarkers = [];
  state.setMarkers();
  assert.equal(markers.length, 0);
  assert.equal(markerPlugins, 1);
});

test("trade marker renderer bolds only b/s and tracks chart coordinates without changing axis fonts", () => {
  let primitive;
  let updates = 0;
  let xShift = 0;
  let yShift = 0;
  const dates = ["2026-11-06", "2026-11-09"];
  const options = { layout: { fontFamily: "monospace", fontSize: 11 } };
  const originalOptions = structuredClone(options);
  const range = { from: 0, to: 1 };
  const scale = {
    options: () => ({ barSpacing: 12 }),
    timeToIndex: (time) => dates.includes(time) ? dates.indexOf(time) : null,
    timeToCoordinate: (time) => dates.indexOf(time) * 20 + 10 + xShift,
    getVisibleLogicalRange: () => range,
  };
  const chart = { options: () => options, timeScale: () => scale };
  const series = {
    attachPrimitive(value) {
      primitive = value;
      primitive.attached({ chart, requestUpdate: () => updates++ });
    },
    dataByIndex: () => ({ high: 120, low: 80 }),
    priceToCoordinate: (price) => 200 - price + yShift,
  };
  const plugin = createTradeMarkers(series);
  const text = [];
  const context = {
    save() {}, restore() {}, translate() {}, scale() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, fillRect() {},
    fillText(value, x, y) {
      text.push({ value, font: this.font, baseline: this.textBaseline, x, y, color: this.fillStyle });
    },
  };
  const draw = () => {
    text.length = 0;
    primitive.paneViews()[0].renderer().draw({
      useMediaCoordinateSpace: (callback) => callback({ context }),
    });
  };
  plugin.setMarkers([
    { time: dates[0], position: "belowBar", text: "b×2", color: "gold", shape: "arrowUp", size: 1 },
    { time: dates[0], position: "aboveBar", text: "s", color: "blue", shape: "arrowDown", size: 1 },
    { time: dates[0], position: "aboveBar", text: "stop", color: "blue", shape: "square", size: 1 },
    { time: "missing", position: "belowBar", text: "b", size: 1 },
  ]);
  draw();
  assert.deepEqual(text.map(({ value, font }) => [value, font]), [
    ["b×2", "700 11px monospace"],
    ["s", "700 11px monospace"],
    ["stop", "400 11px monospace"],
  ]);
  assert.equal(text[0].baseline, "top");
  assert.equal(text[1].baseline, "bottom");
  assert.ok(text[0].y > 120);
  assert.ok(text[1].y < 80);
  assert.ok(text[2].y < text[1].y);
  assert.deepEqual(text.map(({ color }) => color), ["gold", "blue", "blue"]);
  assert.deepEqual(options, originalOptions);
  const autoscale = primitive.autoscaleInfo(0, 1);
  assert.equal(autoscale.priceRange, null);
  assert.ok(autoscale.margins.above > autoscale.margins.below);
  const original = structuredClone(text);
  xShift = 50;
  yShift = 25;
  draw();
  assert.deepEqual(text.map(({ x, y }) => [x, y]), original.map(({ x, y }) => [x + 50, y + 25]));
  range.from = 1;
  draw();
  assert.equal(text.length, 0);
  assert.equal(primitive.autoscaleInfo(1, 1), null);
  plugin.setMarkers([]);
  assert.equal(updates, 3);
  assert.equal(primitive.autoscaleInfo(0, 1), null);
  primitive.detached();
  draw();
  assert.equal(text.length, 0);
});

test("strategy markers stay on the strategy page and follow range or interval changes", async () => {
  const template = descriptor.template.content;
  assert.doesNotMatch(template.match(/<StrategyView[^>]*>/)?.[0] ?? "", /view = 'chart'/);
  assert.doesNotMatch(template, /buy-markers|sell-markers|zone-bands/);
  assert.match(template, /:active-name="strategyName"/);
  assert.match(template, /@select="strategyName = \$event"/);
  assert.match(
    template,
    /<StrategyView[^>]*:bars="bars"[^>]*:interval="interval"/,
  );
  assert.match(
    template,
    /v-if="!fundPerformanceChart && \(view === 'chart' \|\| view === 'strategy'\)"\s+class="intervals"/,
  );
  assert.match(
    template,
    /v-if="!fundPerformanceChart && \(view === 'chart' \|\| view === 'strategy'\)"\s+ref="indicatorMenu"/,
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
    props: reactive({ activeName: "", loading: false, error: "" }),
    strategies: ref([]),
    ranked: ref([]),
    unsupported: ref(false),
    computed,
    watch,
    describeStrategy,
    emit: (event, value) => {
      assert.equal(event, "describe");
      state.description = value;
    },
  };
  vm.createContext(state);
  const descriptionWatch = viewScript.scriptSetupAst.find(
    (node) => node.type === "ExpressionStatement" &&
      node.expression.callee?.name === "watch" &&
      node.expression.arguments[0]?.name === "activeDescription",
  );
  assert.ok(descriptionWatch);
  vm.runInContext(
    `${strategyView.scriptSetup.content.slice(declaration.start, descriptionWatch.end)}; this.selected = selected;`,
    state,
  );
  assert.equal(state.description, null);
  const preset = { name: "preset", latest: { type: "info" }, buys: [] };
  const oneYear = {
    name: "MA",
    tag: "Moving average strategy",
    latest: { type: "buy" },
    buys: [{ date: "2026-01-02" }],
  };
  const top = { name: "top", tag: "Top strategy", latest: { type: "buy" }, buys: [] };
  state.strategies.value = [preset, top, oneYear];
  state.ranked.value = [preset, top, oneYear];
  assert.equal(state.selected.value.name, "top");
  await nextTick();
  assert.equal(state.description.name, "top");
  assert.equal(state.description.description, "Top strategy");
  state.props.activeName = "MA";
  assert.equal(state.selected.value.buys[0].date, "2026-01-02");
  await nextTick();
  assert.equal(state.description.name, "MA");
  assert.equal(state.description.description, oneYear.tag);
  const threeYears = { ...oneYear, tag: "Updated strategy", buys: [{ date: "2024-01-02" }] };
  state.strategies.value = [preset, top, threeYears];
  assert.equal(state.selected.value.buys[0].date, "2024-01-02");
  await nextTick();
  assert.equal(state.description.description, threeYears.tag);
  state.props.activeName = "preset";
  assert.equal(state.selected.value.name, "top");
  await nextTick();
  assert.equal(state.description.name, "top");
  for (const key of ["loading", "error"]) {
    state.props[key] = key === "loading" ? true : "Request failed";
    await nextTick();
    assert.equal(state.description, null);
    state.props[key] = key === "loading" ? false : "";
    await nextTick();
    assert.equal(state.description.name, "top");
  }
  state.unsupported.value = true;
  await nextTick();
  assert.equal(state.description, null);
  state.unsupported.value = false;
  state.strategies.value = [];
  state.ranked.value = [];
  await nextTick();
  assert.equal(state.description, null);
});

test("simulation table pages in date order, filters actions and follows the selected strategy", async () => {
  const history = Array.from({ length: 23 }, (_, i) => ({
    date: `2026-01-${String(i + 1).padStart(2, "0")}`,
    close: 100, equity: i < 7 ? 10000 : 9990,
    side: i === 7 ? "buy" : null,
    signal: i === 7 ? "金叉" : i < 7 ? "等待" : "持有",
    action: i === 7 ? "全仓买入" : i < 7 ? "空仓" : "不操作",
  }));
  const state = { ref, watch, computed, symbol: ref("^NDX"), period: ref("1y") };
  const setup = descriptor.scriptSetup.content;
  const first = setup.indexOf("const strategyDescription =");
  const last = script.scriptSetupAst.find((node) => node.type === "ExpressionStatement" &&
    node.expression.callee?.name === "watch" && node.expression.arguments[0]?.name === "historyPages");
  vm.runInNewContext(`${setup.slice(first, last.end)}
    Object.assign(this, { strategyDescription, historySignalsOnly, historyPage, historyRows, historyPages, historySlice });`, state);
  state.strategyDescription.value = { name: "MACD金叉死叉", history };
  await nextTick();
  const template = descriptor.template.content.match(
    /<section\s+v-if="view === 'strategy' && strategyDescription"[\s\S]*?<\/section>/,
  )[0];
  const render = () => renderToString(createSSRApp({
    template,
    setup: () => ({ ...state, view: "strategy", ticker: () => "NDX", isIndex: () => true, isFund: false, price: number, number }),
  }));
  const latest = await render();
  assert.match(latest, /MACD信号[\s\S]*2026-01-14[\s\S]*2026-01-23/);
  assert.doesNotMatch(latest, /2026-01-13/);
  state.historyPage.value = 2;
  assert.equal(state.historySlice.value.length, 3);
  state.historySignalsOnly.value = true;
  await nextTick();
  const actions = await render();
  assert.match(actions, /2026-01-08[\s\S]*金叉[\s\S]*全仓买入[\s\S]*9,990\.00/);
  assert.doesNotMatch(actions, /不操作|空仓/);
  state.historySignalsOnly.value = false;
  await nextTick();
  state.historyPage.value = 1;
  state.strategyDescription.value = { name: "RSI超买超卖", history };
  await nextTick();
  assert.equal(state.historyPage.value, 0);
  assert.doesNotMatch(await render(), /MACD信号/);
});

test("current strategy description renders below the market summary only on the strategy page", async () => {
  const template = descriptor.template.content;
  assert.match(template, /@describe="strategyDescription = \$event"/);
  const section = template.match(
    /<section\s+v-if="view === 'strategy' && strategyDescription"[\s\S]*?<\/section>/,
  )?.[0];
  assert.ok(section);
  assert.ok(template.indexOf(section) > template.indexOf("当日成交量"));
  const state = {
    view: "strategy",
    strategyDescription: describeStrategy({
      name: "我的策略·20均线定投", tag: "Buy below MA20", group: "定投类",
    }),
  };
  const render = () => renderToString(createSSRApp({
    template: section,
    setup: () => state,
  }));
  const initial = await render();
  assert.match(initial, /交易策略 · 我的策略·20均线定投[\s\S]*Buy below MA20/);
  assert.match(initial, /资金与仓位 · 分次定投[\s\S]*每天投 100 元[\s\S]*不卖出/);
  assert.match(initial, /详细规则[\s\S]*执行与回测口径[\s\S]*风险与限制[\s\S]*名词解释/);
  assert.match(initial, /简单移动平均线/);
  state.strategyDescription = describeStrategy({
    name: "RSI超买超卖", tag: "RSI strategy", group: "均值回归类",
  });
  const updated = await render();
  assert.match(updated, /交易策略 · RSI超买超卖[\s\S]*RSI strategy/);
  assert.match(updated, /资金与仓位 · 全仓择时[\s\S]*100%[\s\S]*不留底仓/);
  assert.doesNotMatch(updated, /每天投 100 元/);
  assert.match(updated, /相对强弱指标/);
  assert.doesNotMatch(updated, /MA20/);
  assert.doesNotMatch(updated, /简单移动平均线/);
  state.view = "chart";
  assert.doesNotMatch(await render(), /strategy-description/);
  state.view = "strategy";
  state.strategyDescription = null;
  assert.doesNotMatch(await render(), /strategy-description/);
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
    "Wallet",
    "PieChart",
    "ChevronDown",
    "BarChart3",
    "Table2",
    "ScatterChart",
    "Receipt",
    "Landmark",
    "Banknote",
    "LayoutGrid",
  ])
    state[icon] = { render: () => null };
  const navigationNames = new Set([
    "navigationItems",
    "navigationOrder",
    "orderedNavigation",
    "navigationGroups",
    "mainNav",
    "resizeNavigation",
    "visibleCount",
    "moreOpen",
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
    `${code}; Object.assign(this, { navigationOrder, orderedNavigation, navigationGroups, mainNav, visibleCount, moreOpen, draggedNavigation, navigationDrop, navigationDropAfter });`,
    state,
  );
  return state;
}

test("navigation reserves room for More and keeps all tabs accessible on resize", () => {
  const state = navigationState();
  state.getComputedStyle = () => ({ columnGap: "10px" });
  state.mainNav.value = {
    clientWidth: 160,
    querySelector: () => ({ offsetWidth: 40 }),
    querySelectorAll: () => state.orderedNavigation.value.map(() => ({
      getBoundingClientRect: () => ({ width: 50 }),
    })),
  };
  for (const [width, count] of [[160, 2], [159, 1], [40, 0], [1200, 10]]) {
    state.mainNav.value.clientWidth = width;
    state.resizeNavigation();
    const [primary, more] = state.navigationGroups.value;
    assert.equal(primary.length, count);
    assert.deepEqual([...primary, ...more], [...state.orderedNavigation.value]);
  }
});

test("navigation order restores valid saved tabs and recovers from malformed or blocked storage", () => {
  const defaults = [
    "chart",
    "strategy",
    "paper",
    "portfolio",
    "data",
    "correlation",
    "bill",
    "treasury",
    "fx",
    "fed",
    "finviz",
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
    "paper",
    "portfolio",
    "data",
    "correlation",
    "bill",
    "fx",
    "fed",
    "finviz",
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
  state.previewNavigationDrop(event, "finviz");
  assert.equal(state.navigationDrop.value, "finviz");
  assert.equal(state.navigationDropAfter.value, true);
  assert.equal(state.navigationOrder.value[0], "chart");
  state.dropNavigation(event, "finviz");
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
  blocked.reorderNavigation("chart", "finviz", true);
  assert.equal(blocked.navigationOrder.value.at(-1), "chart");
  state.visibleCount.value = 4;
  const template = descriptor.template.content.match(
    /<nav class="main-nav"[\s\S]*?<\/nav>/,
  )?.[0];
  assert.ok(template);
  const html = await renderToString(
    createSSRApp({
      template,
      components: { ChevronDown: state.ChevronDown },
      setup: () => ({ ...state, orderedNavigation: state.orderedNavigation }),
    }),
  );
  const [primary, overflow] = html.split('id="nav-overflow"');
  assert.equal((primary.match(/data-view=/g) || []).length, 4);
  assert.match(primary, /aria-expanded="false"[^>]*>更多/);
  assert.equal((overflow.match(/data-view=/g) || []).length, 7);
  assert.equal((html.match(/draggable="true"/g) || []).length, 11);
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
  assert.equal(state.summaryHeight.value, 470);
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
  assert.equal(state.summaryHeight.value, 320);
  assert.match(
    descriptor.template.content,
    /class="details-resize summary-resize"/,
  );
  assert.match(
    descriptor.template.content,
    /@pointercancel=[\s\S]*view === 'strategy'[\s\S]*endSummaryResize\(\)/,
  );
  assert.match(
    descriptor.template.content,
    /@dblclick=[\s\S]*view === 'strategy'[\s\S]*resetSummaryResize\(\)/,
  );
});

test("watchlist sidebar drags left up to the drawing rail and collapses when dragged right", () => {
  const names = new Set([
    "sidebarResizeLimit",
    "startSidebarResize",
    "moveSidebarResize",
    "endSidebarResize",
  ]);
  const functions = script.scriptSetupAst
    .filter(
      (node) => node.type === "FunctionDeclaration" && names.has(node.id.name),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const stored = new Map();
  const state = {
    sidebar: { value: true },
    sidebarWidth: { value: 0 },
    sidebarDrag: null,
    localStorage: { setItem: (key, value) => stored.set(key, value) },
  };
  vm.createContext(state);
  vm.runInContext(functions, state);
  const sidebarElement = {
    offsetWidth: 300,
    parentElement: {
      clientWidth: 1200,
      querySelector: () => ({ offsetWidth: 49 }),
    },
  };
  const event = {
    clientX: 900,
    pointerId: 3,
    currentTarget: { parentElement: sidebarElement, setPointerCapture() {} },
  };
  state.startSidebarResize(event);
  state.moveSidebarResize({ clientX: 500 });
  assert.equal(state.sidebarWidth.value, 700);
  state.moveSidebarResize({ clientX: 0 });
  assert.equal(state.sidebarWidth.value, 1151);
  state.endSidebarResize();
  assert.equal(stored.get("assetwise.sidebarWidth"), "1151");
  state.startSidebarResize(event);
  state.moveSidebarResize({ clientX: 1100 });
  assert.equal(state.sidebar.value, false);
  assert.match(
    descriptor.template.content,
    /'--sidebar-w': `minmax\(0, \$\{sidebarWidth\}px\)`/,
  );
});

test("instrument details panel drags all the way to the top of the sidebar and resets", () => {
  const names = new Set([
    "detailsResizeLimit",
    "startDetailsResize",
    "moveDetailsResize",
    "endDetailsResize",
    "resetDetailsResize",
  ]);
  const functions = script.scriptSetupAst
    .filter(
      (node) => node.type === "FunctionDeclaration" && names.has(node.id.name),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const stored = new Map();
  const state = {
    detailsHeight: { value: 0 },
    detailsDrag: null,
    localStorage: {
      setItem: (key, value) => stored.set(key, value),
      removeItem: (key) => stored.delete(key),
    },
  };
  vm.createContext(state);
  vm.runInContext(functions, state);
  const panel = {
    offsetHeight: 360,
    parentElement: { clientHeight: 800, offsetHeight: 800 },
  };
  const event = {
    clientY: 440,
    pointerId: 4,
    currentTarget: { parentElement: panel, setPointerCapture() {} },
  };
  state.startDetailsResize(event);
  state.moveDetailsResize({ clientY: 0 });
  assert.equal(state.detailsHeight.value, 800);
  state.moveDetailsResize({ clientY: 1200 });
  assert.equal(state.detailsHeight.value, 48);
  state.endDetailsResize();
  assert.equal(stored.get("assetwise.detailsHeight"), "48");
  state.resetDetailsResize();
  assert.equal(state.detailsHeight.value, 0);
  assert.equal(stored.has("assetwise.detailsHeight"), false);
});

test("strategy market summary and description panel resizes, collapses and persists independently", () => {
  const names = new Set([
    "strategySummaryResizeLimit",
    "startStrategySummaryResize",
    "moveStrategySummaryResize",
    "endStrategySummaryResize",
    "resetStrategySummaryResize",
    "keyStrategySummaryResize",
  ]);
  const functions = script.scriptSetupAst
    .filter(
      (node) => node.type === "FunctionDeclaration" && names.has(node.id.name),
    )
    .map((node) => descriptor.scriptSetup.content.slice(node.start, node.end))
    .join("\n");
  const stored = new Map();
  const panel = {
    offsetHeight: 260,
    parentElement: {
      offsetHeight: 800,
      querySelector: (selector) =>
        selector === ".strategy-view" ? { offsetHeight: 316 } : null,
    },
  };
  const state = {
    strategySummaryHeight: { value: 0 },
    strategySummaryDrag: null,
    getComputedStyle: () => ({ paddingTop: "0px", paddingBottom: "16px" }),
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
    pointerId: 9,
    currentTarget: {
      parentElement: panel,
      setPointerCapture: (value) => (captured = value),
    },
  };
  state.startStrategySummaryResize(event);
  assert.equal(captured, 9);
  state.moveStrategySummaryResize({ clientY: 350 });
  assert.equal(state.strategySummaryHeight.value, 310);
  state.moveStrategySummaryResize({ clientY: 0 });
  assert.equal(state.strategySummaryHeight.value, 560);
  state.moveStrategySummaryResize({ clientY: 1000 });
  assert.equal(state.strategySummaryHeight.value, 48);
  state.endStrategySummaryResize();
  assert.equal(stored.get("assetwise.strategySummaryHeight"), "48");
  state.resetStrategySummaryResize();
  assert.equal(state.strategySummaryHeight.value, 0);
  assert.equal(stored.has("assetwise.strategySummaryHeight"), false);
  let prevented = false;
  state.keyStrategySummaryResize({
    ...event,
    key: "ArrowUp",
    preventDefault: () => (prevented = true),
  });
  assert.equal(prevented, true);
  assert.equal(state.strategySummaryHeight.value, 276);
  state.keyStrategySummaryResize({
    ...event,
    key: "Home",
    preventDefault() {},
  });
  assert.equal(state.strategySummaryHeight.value, 0);
  const template = descriptor.template.content;
  assert.match(template, /resizable: view === 'chart' \|\| view === 'strategy'/);
  assert.match(template, /view === 'strategy' && strategySummaryHeight === 48/);
  assert.match(template, /@pointerdown=[\s\S]*?startStrategySummaryResize\(\$event\)/);
  assert.match(template, /@pointermove=[\s\S]*?moveStrategySummaryResize\(\$event\)/);
  assert.match(template, /@dblclick=[\s\S]*?resetStrategySummaryResize\(\)/);
  assert.match(template, /行情摘要与策略说明已收起 · 向上拖动展开/);
});

test("strategy chart toggles, resizes and persists collapsed or expanded state", () => {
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
        /Chart(Resize|Height)|chartHeightLimit|toggleChart/.test(node.id.name),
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
  state.toggleChart();
  assert.equal(state.chartCollapsed.value, true);
  assert.equal(stored.get("assetwise.strategyChartHeight"), "0");
  state.toggleChart();
  assert.equal(state.chartCollapsed.value, false);
  assert.equal(stored.has("assetwise.strategyChartHeight"), false);
  state.setChartHeight(280);
  state.toggleChart();
  assert.equal(stored.get("assetwise.strategyChartHeight"), "0");
  state.toggleChart();
  assert.equal(state.chartCollapsed.value, false);
  assert.equal(state.chartHeight.value, 280);
  assert.equal(stored.get("assetwise.strategyChartHeight"), "280");
  const template = strategyView.template.content;
  assert.match(template, /:aria-expanded="!chartCollapsed"/);
  assert.match(template, /aria-controls="strategy-trade-plot"[\s\S]*?@click="toggleChart"/);
  assert.ok(template.indexOf('class="strategy-chart-toggle"') < template.indexOf('ref="plotArea"'));
  assert.match(
    template,
    /class="strategy-chart-resize"[\s\S]*?@pointerdown="startChartResize"/,
  );
  assert.match(template, /@dblclick="resetChartResize"/);
  assert.match(template, /ref="plotArea"/);
});

test("risk premium subtracts the local 10Y yield in percentage points and requires positive PE", () => {
  const source = descriptor.scriptSetup.content;
  const state = {
    computed, valuation: ref({ pe: 20, yield10y: 4 }), peSymbol: ref(null),
    latest: ref({ date: "2026-12-18" }), peHistory: ref({ "2026-12-18": { pe: 10 } }),
  };
  vm.runInNewContext(
    source.slice(source.indexOf("const currentPe ="), source.indexOf("const marketNames =")) +
      "\nthis.result = premium;",
    state,
  );
  assert.equal(state.result.value, 1);
  state.valuation.value.pe = 50;
  assert.equal(state.result.value, -2);
  state.valuation.value.pe = -5;
  assert.equal(state.result.value, null);
  state.peSymbol.value = "000922.CSI";
  assert.equal(state.result.value, 6);
  state.valuation.value.yield10y = null;
  assert.equal(state.result.value, null);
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
    chartSnapshots: new Map(),
    historyRequests: new Map(),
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

test("recent charts preview immediately and share revalidation without overwriting newer prices", async () => {
  const state = workspace();
  await state.load();
  let release;
  let calls = 0;
  state.fetchStockData = () => {
    calls++;
    return new Promise(resolve => { release = resolve; });
  };
  const first = state.load();
  const second = state.load();
  assert.equal(state.rows.value.at(-1).close, 105);
  assert.equal(state.loading.value, true);
  assert.equal(calls, 1);
  release({ data: { data: [bar("2026-10-30", 98)] } });
  await Promise.all([first, second]);
  assert.equal(state.rows.value.at(-1).close, 105);
  assert.match(state.dataWarning.value, /较旧/);
  assert.equal(state.historyRequests.size, 0);
});

test("returning to an instrument reuses indicator history and merges the new close", async () => {
  const state = workspace({ strategySymbol: "" });
  const downloads = [];
  state.fetchStockData = async (code, period) => {
    if (period === "max") downloads.push(code);
    const data = [bar("2026-11-02", downloads.length + 100)];
    if (period === "max") data.unshift(bar("2001-01-01", 10));
    return { data: { data }, timestamp: "2026-11-02T15:00:00Z" };
  };
  for (const code of ["AAPL", "MSFT", "AAPL"]) {
    state.symbol.value = code;
    await state.load();
    await new Promise(setImmediate);
  }
  assert.deepEqual(downloads, ["AAPL", "MSFT"]);
  assert.deepEqual(Array.from(state.strategyRows.value, row => row.close), [10, 102]);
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
      ["15y", "15年"],
      ["20y", "20年"],
      ["25y", "25年"],
      ["30y", "30年"],
    ],
  );
  assert.match(
    descriptor.template.content,
    /v-if="!fundPerformanceChart && \(view === 'chart' \|\| view === 'strategy'\)"\s+class="range-options"/,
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
  ["15y", 5490],
  ["20y", 7320],
  ["25y", 9150],
  ["30y", 10980],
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
        ["colors", "paneBottom", "lowerHeight"].includes(node.id.name),
    )
    .map((node) =>
      chartDescriptor.scriptSetup.content.slice(node.start, node.end),
    )
    .join("\n");
  const options = vm.runInNewContext(`${chartFunctions}; colors()`, {
    props: {},
    oscillatorHeight,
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
