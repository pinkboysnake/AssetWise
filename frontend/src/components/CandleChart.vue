<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
} from "lightweight-charts";
import { DEFAULT_THEME, themePalette } from "../theme";
import { barTime, number } from "../format";
import { createTradeMarkers } from "../tradeMarkers";
import { adx, dmiForBars, kdj, rsi, rsiForBars } from "../strategies";
import { oscillatorBand, oscillatorHeight } from "../chartLayout";

const props = defineProps({
  navLine: Boolean,
  bars: { type: Array, default: () => [] },
  interval: { type: String, default: "D" },
  pricePrecision: { type: Number, default: 2 },
  showVolume: Boolean,
  showAverage: Boolean,
  averagePeriods: { type: Array, default: () => [20] },
  showCrosshair: { type: Boolean, default: true },
  theme: { type: String, default: DEFAULT_THEME },
  showMacd: Boolean,
  showRsi: Boolean,
  showPe: Boolean,
  peHistory: { type: Object, default: () => ({}) },
  peStatus: String,
  showKdj: Boolean,
  showDmi: Boolean,
  rsiPeriod: { type: Number, default: 14 },
  kdjParams: { type: Array, default: () => [9, 3, 3] },
  dmiPeriod: { type: Number, default: 14 },
  rsiRows: { type: Array, default: () => [] },
  macd: { type: Object, default: null },
  buyMarkers: { type: Array, default: () => [] },
  sellMarkers: { type: Array, default: () => [] },
  zoneBands: { type: Array, default: () => [] },
  measureMode: Boolean,
});
const emit = defineEmits(["hover", "measure"]);
const container = ref(null);
let chart;
let candles;
let strategyMarkers;
let volume;
let macdHist;
let macdDif;
let macdDea;
let rsiLine;
let peLine;
let percentileLine;
let sellLine;
let buyLine;
let rsiUpper;
let rsiLower;
let kdjK;
let kdjD;
let kdjJ;
let kdjUpper;
let kdjLower;
let dmiPlus;
let dmiMinus;
let dmiAdx;
let dmiLevel;
let zoneBottom;
let zoneTop;
let measureLine;
let measurePoints = [];
let averages = [];
let observer;
let fitted = { first: undefined, length: 0 };
const rsiValues = computed(() =>
  props.showRsi && props.rsiRows.length
    ? rsiForBars(props.bars, props.rsiRows, props.rsiPeriod)
    : rsi(
        props.bars.map((bar) => bar.close),
        props.rsiPeriod,
      ),
);
const kdjTuple = computed(() => {
  const [n = 9, m1 = 3, m2 = 3] = props.kdjParams || [];
  return [n, m1, m2];
});
const kdjValues = computed(() => kdj(props.bars, ...kdjTuple.value));
const dmiValues = computed(() =>
  props.showDmi && props.rsiRows.length
    ? dmiForBars(props.bars, props.rsiRows, props.dmiPeriod)
    : adx(props.bars, props.dmiPeriod),
);
const hoverDate = ref(null);
const hoverIndex = computed(() =>
  hoverDate.value === null
    ? props.bars.length - 1
    : props.bars.findIndex((bar) => bar.date === hoverDate.value),
);
const activeRsi = computed(() => rsiValues.value[hoverIndex.value] ?? null);
const peValues = computed(() =>
  props.bars.map((bar) => props.peHistory[bar.endDate ?? bar.date]),
);
const activePe = computed(() => peValues.value[hoverIndex.value]);
const activeKdj = computed(() => {
  const index = hoverIndex.value;
  const values = kdjValues.value;
  return values.k[index] == null
    ? null
    : { k: values.k[index], d: values.d[index], j: values.j[index] };
});
const activeDmi = computed(() => {
  const index = hoverIndex.value;
  const values = dmiValues.value;
  return values.plus[index] == null
    ? null
    : { plus: values.plus[index], minus: values.minus[index], adx: values.value[index] };
});
const legendStyle = (offset) =>
  offset
    ? { bottom: `calc(${Math.round(offset * 100)}% + 24px)` }
    : { left: "52px" };
const rsiLegendStyle = computed(() => legendStyle(bandOffsets().rsi));
const dmiLegendStyle = computed(() => legendStyle(bandOffsets().dmi));
const chartLabel = computed(() => {
  return [
    props.navLine ? "单位净值走势" : "价格蜡烛线",
    props.showVolume && "成交量",
    props.showPe && "PE市盈率及十年分位（80%卖出、20%买入）",
    props.showRsi && "RSI相对强弱指数",
    props.showKdj && "KDJ随机指标",
    props.showDmi && "DMI趋向指标",
  ].filter(Boolean).join("、") + "图";
});

// 底部指标区自下而上依次为 KDJ、RSI、DMI、PE
function lowerHeight() {
  return oscillatorHeight(props.showRsi, props.showKdj, props.showDmi, props.showPe);
}
function bandOffsets() {
  const band = oscillatorBand(props.showRsi, props.showKdj, props.showDmi, props.showPe);
  const rsiOffset = props.showKdj ? band : 0;
  return {
    band,
    kdj: 0,
    rsi: rsiOffset,
    dmi: rsiOffset + (props.showRsi ? band : 0),
    pe: Math.max(0, lowerHeight() - band),
  };
}

function paneBottom() {
  const vol = props.showVolume;
  const macd = props.showMacd;
  const bottom = vol && macd ? 0.35 : vol ? 0.2 : macd ? 0.18 : 0.06;
  return bottom + lowerHeight();
}

function colors() {
  const palette = themePalette(props.theme);
  return {
    layout: {
      background: {
        type: ColorType.Solid,
        color: palette.bg,
      },
      textColor: palette.muted,
      fontFamily: '"IBM Plex Mono", Consolas, monospace',
      fontSize: 11,
      attributionLogo: true,
    },
    grid: {
      vertLines: { color: palette["chart-grid"] },
      horzLines: { color: palette["chart-grid"] },
    },
    rightPriceScale: {
      borderColor: palette.border,
      scaleMargins: { top: 0.1, bottom: paneBottom() },
    },
    timeScale: {
      borderColor: palette.border,
      rightOffset: 6,
      barSpacing: 9,
      minBarSpacing: 0.01,
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: {
        color: palette.muted,
        labelBackgroundColor: palette.accent,
        visible: props.showCrosshair,
        labelVisible: props.showCrosshair,
      },
      horzLine: {
        color: palette.muted,
        labelBackgroundColor: palette.accent,
        visible: props.showCrosshair,
        labelVisible: props.showCrosshair,
      },
    },
  };
}

function candleOptions() {
  const palette = themePalette(props.theme);
  return {
    upColor: palette.green,
    downColor: palette.red,
    borderVisible: false,
    wickUpColor: palette.green,
    wickDownColor: palette.red,
    priceFormat: { type: "price", precision: props.pricePrecision, minMove: 10 ** -props.pricePrecision },
  };
}

function applyScaleMargins() {
  if (!chart) return;
  const height = lowerHeight();
  const offsets = bandOffsets();
  const bandMargins = (offset) => ({
    top: 1 - offset - offsets.band + 0.02,
    bottom: offset + 0.03,
  });
  chart.priceScale("right").applyOptions({
    scaleMargins: { top: 0.1, bottom: paneBottom() },
  });
  chart.priceScale("volume").applyOptions({
    visible: props.showVolume,
    scaleMargins: {
      top: (props.showMacd ? 0.68 : 0.86) - height,
      bottom: (props.showMacd ? 0.12 : 0) + height,
    },
  });
  chart.priceScale("macd").applyOptions({
    visible: props.showMacd,
    scaleMargins: {
      top: (props.showVolume ? 0.88 : 0.85) - height,
      bottom: height,
    },
  });
  rsiLine?.priceScale().applyOptions({ scaleMargins: bandMargins(offsets.rsi) });
  kdjK?.priceScale().applyOptions({ scaleMargins: bandMargins(offsets.kdj) });
  dmiAdx?.priceScale().applyOptions({ scaleMargins: bandMargins(offsets.dmi) });
  for (const line of [peLine, percentileLine])
    line?.priceScale().applyOptions({ scaleMargins: bandMargins(offsets.pe) });
}

function updatePe() {
  if (!peLine) return;
  for (const [line, field] of [[peLine, "pe"], [percentileLine, "percentile"]]) {
    line.applyOptions({ visible: props.showPe });
    line.setData(props.showPe ? props.bars.map(({ date: time }, index) => {
      const value = peValues.value[index]?.[field];
      return value == null ? { time } : { time, value };
    }) : []);
  }
}

function updateDmi() {
  if (!dmiAdx) return;
  const values = props.showDmi ? dmiValues.value : null;
  const points = (key) =>
    values
      ? props.bars.map((bar, index) => {
          const value = values[key][index];
          return value === null ? { time: bar.date } : { time: bar.date, value };
        })
      : [];
  dmiPlus.setData(points("plus"));
  dmiMinus.setData(points("minus"));
  dmiAdx.setData(points("value"));
}

function updateKdj() {
  if (!kdjK) return;
  const values = props.showKdj ? kdjValues.value : null;
  const points = (key) =>
    values
      ? props.bars.map((bar, index) => {
          const value = values[key][index];
          return value === null ? { time: bar.date } : { time: bar.date, value };
        })
      : [];
  kdjK.setData(points("k"));
  kdjD.setData(points("d"));
  kdjJ.setData(points("j"));
}

function updateRsi() {
  if (!rsiLine) return;
  rsiLine.setData(props.showRsi
    ? props.bars.map((bar, index) => {
        const value = rsiValues.value[index];
        return value === null ? { time: bar.date } : { time: bar.date, value };
      })
    : []);
}

function updateMacd() {
  if (!macdHist) return;
  const palette = themePalette(props.theme);
  const macd = props.macd;
  if (!macd) {
    macdHist.setData([]);
    macdDif.setData([]);
    macdDea.setData([]);
    return;
  }
  macdHist.setData(
    props.bars.map((bar, index) => ({
      time: bar.date,
      value: macd.hist[index],
      color: `${macd.hist[index] >= 0 ? palette.green : palette.red}60`,
    })),
  );
  macdDif.setData(
    props.bars.map((bar, index) => ({
      time: bar.date,
      value: macd.dif[index],
    })),
  );
  macdDea.setData(
    props.bars.map((bar, index) => ({
      time: bar.date,
      value: macd.dea[index],
    })),
  );
}

function update() {
  if (!chart) return;
  const palette = themePalette(props.theme);
  const zoneByDate = new Map(props.zoneBands.map((band) => [band.date, band]));
  const zoneColors = {
    bottom: {
      upColor: palette.green,
      downColor: palette.green,
      wickUpColor: palette.green,
      wickDownColor: palette.green,
      borderColor: palette.green,
    },
    top: {
      upColor: palette.red,
      downColor: palette.red,
      wickUpColor: palette.red,
      wickDownColor: palette.red,
      borderColor: palette.red,
    },
    middle: {
      upColor: palette["chart-neutral"],
      downColor: palette["chart-neutral"],
      wickUpColor: palette["chart-neutral"],
      wickDownColor: palette["chart-neutral"],
      borderColor: palette["chart-neutral"],
    },
  };
  candles.setData(
    props.bars.map((bar) => {
      if (props.navLine) return { time: bar.date, value: bar.close };
      const colors = zoneColors[zoneByDate.get(bar.date)?.zone];
      return {
        time: bar.date,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        ...(colors || {}),
      };
    }),
  );
  const bottomPoints = [];
  const topPoints = [];
  for (const bar of props.bars) {
    const band = zoneByDate.get(bar.date);
    if (band?.bottom != null)
      bottomPoints.push({ time: bar.date, value: band.bottom });
    if (band?.top != null) topPoints.push({ time: bar.date, value: band.top });
  }
  zoneBottom?.setData(bottomPoints);
  zoneTop?.setData(topPoints);
  volume.setData(
    props.bars.map((bar) => ({
      time: bar.date,
      value: bar.volume,
      color: `${bar.close >= bar.open ? palette.green : palette.red}60`,
    })),
  );
  updateMacd();
  updateAverages();
  updateRsi();
  updatePe();
  updateKdj();
  updateDmi();
  setMarkers();
  // 只在换标的/周期等数据集变化时铺满，后台刷新保留用户的缩放
  const first = props.bars[0]?.date;
  if (first !== fitted.first || Math.abs(props.bars.length - fitted.length) > 1)
    chart.timeScale().fitContent();
  fitted = { first, length: props.bars.length };
}

function setMarkers() {
  if (!chart || !candles) return;
  const palette = themePalette(props.theme);
  if (!props.buyMarkers.length && !props.sellMarkers.length) {
    strategyMarkers?.setMarkers([]);
    return;
  }
  const barDates = new Set(props.bars.map((bar) => bar.date));
  const groups = new Map();
  const add = (points, side) => {
    for (const point of points) {
      const time = barTime(point.date, props.interval);
      if (!barDates.has(time)) continue;
      const kind = ["stop", "short", "cover"].includes(point.action)
        ? point.action
        : side;
      const group = groups.get(`${time}:${kind}`);
      if (group) {
        group.count++;
        group.largeBuy ||= side === "buy" && point.amount === 10000;
      }
      else
        groups.set(`${time}:${kind}`, {
          time,
          side,
          kind,
          count: 1,
          largeBuy: side === "buy" && point.amount === 10000,
        });
    }
  };
  add(props.buyMarkers, "buy");
  add(props.sellMarkers, "sell");
  const showText = groups.size <= 80;
  const markers = [...groups.values()].map((group) => {
    const buy = group.side === "buy";
    const label = {
      stop: "stop",
      short: "s",
      cover: "b",
      buy: "b",
      sell: "s",
    }[group.kind];
    return {
      time: group.time,
      position: buy ? "belowBar" : "aboveBar",
      color: palette[buy && !group.largeBuy ? "chart-gold" : "chart-blue"],
      shape: group.kind === "stop" ? "square" : buy ? "arrowUp" : "arrowDown",
      text: showText
        ? `${label}${group.count > 1 ? `×${group.count}` : ""}`
        : "",
      size: showText ? 1 : 0.7,
    };
  });
  markers.sort((left, right) => left.time.localeCompare(right.time));
  if (!strategyMarkers) strategyMarkers = createTradeMarkers(candles);
  strategyMarkers.setMarkers(markers);
}

function handleContainerClick(event) {
  if (!props.measureMode || !candles || !measureLine || !chart) return;
  const rect = container.value.getBoundingClientRect();
  const time = chart.timeScale().coordinateToTime(event.clientX - rect.left);
  if (time === null) return;
  const value = candles.coordinateToPrice(event.clientY - rect.top);
  if (!Number.isFinite(value)) return;
  const date =
    typeof time === "string"
      ? time
      : `${time.year}-${String(time.month).padStart(2, "0")}-${String(time.day).padStart(2, "0")}`;
  if (measurePoints.length >= 2) measurePoints = [];
  measurePoints.push({ date, price: value });
  if (measurePoints.length === 2) {
    const [from, to] = measurePoints;
    const sorted = [from, to].sort((left, right) =>
      left.date.localeCompare(right.date),
    );
    measureLine.setData(
      sorted.map((point) => ({ time: point.date, value: point.price })),
    );
    createSeriesMarkers(
      measureLine,
      sorted.map((point, index) => ({
        time: point.date,
        position: "inBar",
        shape: "circle",
        color: themePalette(props.theme)["chart-gold"],
        size: index === 0 ? 1.2 : 1.5,
      })),
    );
    emit("measure", { from, to });
  } else {
    measureLine.setData([]);
    createSeriesMarkers(measureLine, []);
    emit("measure", null);
  }
}

function clearMeasure() {
  measurePoints = [];
  if (measureLine) {
    measureLine.setData([]);
    createSeriesMarkers(measureLine, []);
  }
  emit("measure", null);
}

function updateAverages() {
  for (const { period, series } of averages) {
    const points = [];
    let total = 0;
    props.bars.forEach((bar, index) => {
      total += bar.close;
      if (index >= period) total -= props.bars[index - period].close;
      if (index >= period - 1)
        points.push({ time: bar.date, value: total / period });
    });
    series.setData(points);
  }
}

function configureAverages() {
  if (!chart) return;
  for (const { series } of averages) chart.removeSeries(series);
  const palette = themePalette(props.theme);
  const slotColors = [
    palette["chart-gold"],
    palette["chart-blue"],
    palette["chart-violet"],
  ];
  const seen = new Set();
  averages = props.averagePeriods
    .map((period, slot) => ({
      period,
      color: slotColors[slot] || palette.muted,
    }))
    .filter(
      ({ period }) =>
        Number.isInteger(period) && period > 0 && !seen.has(period) && seen.add(period),
    )
    .map(({ period, color }) => ({
      period,
      series: chart.addSeries(LineSeries, {
        color,
        lineWidth: 1,
        visible: props.showAverage,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      }),
    }));
  updateAverages();
}

onMounted(() => {
  const palette = themePalette(props.theme);
  chart = createChart(container.value, {
    ...colors(),
    width: container.value.clientWidth,
    height: container.value.clientHeight,
    localization: { locale: "zh-CN" },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
  });
  candles = props.navLine
    ? chart.addSeries(LineSeries, {
        color: themePalette(props.theme)["chart-blue"],
        lineWidth: 2,
        priceFormat: { type: "price", precision: 4, minMove: 0.0001 },
      })
    : chart.addSeries(CandlestickSeries, candleOptions());
  volume = chart.addSeries(HistogramSeries, {
    priceFormat: { type: "volume" },
    priceScaleId: "volume",
    visible: props.showVolume,
    priceLineVisible: false,
    lastValueVisible: false,
  });
  macdHist = chart.addSeries(HistogramSeries, {
    priceScaleId: "macd",
    visible: props.showMacd,
    priceLineVisible: false,
    lastValueVisible: false,
  });
  macdDif = chart.addSeries(LineSeries, {
    priceScaleId: "macd",
    color: palette["chart-gold"],
    lineWidth: 1,
    visible: props.showMacd,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  macdDea = chart.addSeries(LineSeries, {
    priceScaleId: "macd",
    color: palette["chart-blue"],
    lineWidth: 1,
    visible: props.showMacd,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  const peOptions = { priceLineVisible: false, lastValueVisible: false, visible: props.showPe };
  peLine = chart.addSeries(LineSeries, {
    ...peOptions, priceScaleId: "pe", color: palette["chart-gold"], lineWidth: 1,
  });
  percentileLine = chart.addSeries(LineSeries, {
    ...peOptions, priceScaleId: "pe-percentile", color: palette["chart-blue"], lineWidth: 2,
    autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }),
  });
  const threshold = (price, title, color) => percentileLine.createPriceLine({
    price, title, color, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: false,
  });
  sellLine = threshold(80, "80% 卖出", palette.red);
  buyLine = threshold(20, "20% 买入", palette.green);
  rsiLine = chart.addSeries(LineSeries, {
    priceScaleId: "rsi",
    color: palette["chart-violet"],
    lineWidth: 3,
    visible: props.showRsi,
    priceLineVisible: false,
    lastValueVisible: false,
    priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    autoscaleInfoProvider: () => ({
      priceRange: { minValue: 0, maxValue: 100 },
    }),
  });
  rsiUpper = rsiLine.createPriceLine({
    price: 70,
    color: palette.red,
    lineWidth: 2,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  });
  rsiLower = rsiLine.createPriceLine({
    price: 30,
    color: palette.green,
    lineWidth: 2,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  });
  // J 值可超出 0–100，坐标至少覆盖 0–100 并随 J 扩展
  const kdjOptions = (color) => ({
    priceScaleId: "kdj",
    color,
    lineWidth: 2,
    visible: props.showKdj,
    priceLineVisible: false,
    lastValueVisible: false,
    priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    autoscaleInfoProvider: (original) => {
      const range = original()?.priceRange;
      return {
        priceRange: {
          minValue: Math.min(0, range?.minValue ?? 0),
          maxValue: Math.max(100, range?.maxValue ?? 100),
        },
      };
    },
  });
  kdjK = chart.addSeries(LineSeries, kdjOptions(palette["chart-gold"]));
  kdjD = chart.addSeries(LineSeries, kdjOptions(palette["chart-blue"]));
  kdjJ = chart.addSeries(LineSeries, kdjOptions(palette["chart-violet"]));
  kdjUpper = kdjK.createPriceLine({
    price: 80,
    color: palette.red,
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  });
  kdjLower = kdjK.createPriceLine({
    price: 20,
    color: palette.green,
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  });
  // DI、ADX 取值 0–100，常见区间偏低，坐标至少覆盖 0–50
  const dmiOptions = (color) => ({
    priceScaleId: "dmi",
    color,
    lineWidth: 2,
    visible: props.showDmi,
    priceLineVisible: false,
    lastValueVisible: false,
    priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    autoscaleInfoProvider: (original) => ({
      priceRange: {
        minValue: 0,
        maxValue: Math.max(50, original()?.priceRange?.maxValue ?? 50),
      },
    }),
  });
  dmiPlus = chart.addSeries(LineSeries, dmiOptions(palette.green));
  dmiMinus = chart.addSeries(LineSeries, dmiOptions(palette.red));
  dmiAdx = chart.addSeries(LineSeries, dmiOptions(palette["chart-gold"]));
  dmiLevel = dmiAdx.createPriceLine({
    price: 25,
    color: palette.muted,
    lineWidth: 1,
    lineStyle: LineStyle.Dashed,
    axisLabelVisible: false,
  });
  zoneBottom = chart.addSeries(LineSeries, {
    color: palette.green,
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  zoneTop = chart.addSeries(LineSeries, {
    color: palette.red,
    lineWidth: 2,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  measureLine = chart.addSeries(LineSeries, {
    color: palette["chart-gold"],
    lineWidth: 2,
    lineStyle: LineStyle.Dashed,
    priceLineVisible: false,
    lastValueVisible: false,
    crosshairMarkerVisible: false,
  });
  chart.priceScale("volume").applyOptions({
    scaleMargins: { top: 0.83, bottom: 0 },
    visible: props.showVolume,
  });
  chart.priceScale("macd").applyOptions({
    scaleMargins: { top: 0.85, bottom: 0 },
    visible: props.showMacd,
  });
  applyScaleMargins();
  configureAverages();
  let lastHoverDate = null;
  chart.subscribeCrosshairMove((event) => {
    hoverDate.value = typeof event.time === "string" ? event.time : null;
    const bar = event.seriesData.get(candles);
    if (!bar) {
      if (lastHoverDate !== null) {
        lastHoverDate = null;
        emit("hover", null);
      }
      return;
    }
    const date =
      typeof event.time === "string"
        ? event.time
        : event.time
          ? `${event.time.year}-${String(event.time.month).padStart(2, "0")}-${String(event.time.day).padStart(2, "0")}`
          : "";
    if (date === lastHoverDate) return;
    lastHoverDate = date;
    emit("hover", {
      ...bar,
      close: props.navLine ? bar.value : bar.close,
      volume: event.seriesData.get(volume)?.value,
      date,
    });
  });
  observer = new ResizeObserver(([entry]) => {
    chart.resize(
      Math.floor(entry.contentRect.width),
      Math.floor(entry.contentRect.height),
    );
  });
  observer.observe(container.value);
  container.value.addEventListener("click", handleContainerClick);
  update();
});

watch(() => props.bars, update);
watch(() => props.pricePrecision, () => {
  if (candles && !props.navLine) candles.applyOptions(candleOptions());
});
watch(() => props.peHistory, updatePe);
watch(() => props.showPe, () => {
  updatePe();
  applyScaleMargins();
});
watch(() => props.macd, updateMacd);
watch(() => props.rsiPeriod, updateRsi);
watch(() => props.kdjParams, updateKdj, { deep: true });
watch(() => props.dmiPeriod, updateDmi);
watch(() => props.rsiRows, () => {
  updateRsi();
  updateDmi();
});
watch(() => [props.buyMarkers, props.sellMarkers], setMarkers, { deep: true });
watch(() => props.zoneBands, update, { deep: true });
watch(
  () => props.measureMode,
  (value) => {
    if (!value) clearMeasure();
  },
);
watch(
  () => props.theme,
  () => {
    if (!chart) return;
    const palette = themePalette(props.theme);
    chart.applyOptions(colors());
    candles.applyOptions(props.navLine ? { color: palette["chart-blue"] } : candleOptions());
    macdDif.applyOptions({ color: palette["chart-gold"] });
    macdDea.applyOptions({ color: palette["chart-blue"] });
    rsiLine.applyOptions({ color: palette["chart-violet"] });
    peLine.applyOptions({ color: palette["chart-gold"] });
    percentileLine.applyOptions({ color: palette["chart-blue"] });
    sellLine.applyOptions({ color: palette.red });
    buyLine.applyOptions({ color: palette.green });
    rsiUpper.applyOptions({ color: palette.red });
    rsiLower.applyOptions({ color: palette.green });
    kdjK.applyOptions({ color: palette["chart-gold"] });
    kdjD.applyOptions({ color: palette["chart-blue"] });
    kdjJ.applyOptions({ color: palette["chart-violet"] });
    kdjUpper.applyOptions({ color: palette.red });
    kdjLower.applyOptions({ color: palette.green });
    dmiPlus.applyOptions({ color: palette.green });
    dmiMinus.applyOptions({ color: palette.red });
    dmiAdx.applyOptions({ color: palette["chart-gold"] });
    dmiLevel.applyOptions({ color: palette.muted });
    zoneBottom.applyOptions({ color: palette.green });
    zoneTop.applyOptions({ color: palette.red });
    measureLine.applyOptions({ color: palette["chart-gold"] });
    configureAverages();
    update();
  },
);
watch(
  () => props.showVolume,
  (value) => {
    volume?.applyOptions({ visible: value });
    chart?.applyOptions(colors());
    applyScaleMargins();
  },
);
watch(
  () => props.showMacd,
  (value) => {
    macdHist?.applyOptions({ visible: value });
    macdDif?.applyOptions({ visible: value });
    macdDea?.applyOptions({ visible: value });
    chart?.applyOptions(colors());
    applyScaleMargins();
  },
);
watch(
  () => props.showRsi,
  (visible) => {
    rsiLine?.applyOptions({ visible });
    updateRsi();
    applyScaleMargins();
  },
);
watch(
  () => props.showKdj,
  (visible) => {
    for (const series of [kdjK, kdjD, kdjJ]) series?.applyOptions({ visible });
    updateKdj();
    applyScaleMargins();
  },
);
watch(
  () => props.showDmi,
  (visible) => {
    for (const series of [dmiPlus, dmiMinus, dmiAdx]) series?.applyOptions({ visible });
    updateDmi();
    applyScaleMargins();
  },
);
watch(
  () => props.showAverage,
  (visible) => {
    for (const { series } of averages) series.applyOptions({ visible });
  },
);
watch(() => props.averagePeriods, configureAverages, { deep: true });
watch(
  () => props.showCrosshair,
  (visible) =>
    chart?.applyOptions({
      crosshair: {
        vertLine: { visible, labelVisible: visible },
        horzLine: { visible, labelVisible: visible },
      },
    }),
);
onUnmounted(() => {
  observer?.disconnect();
  container.value?.removeEventListener("click", handleContainerClick);
  chart?.remove();
});

defineExpose({
  screenshot: () => chart?.takeScreenshot().toDataURL("image/png"),
  fit: () => chart?.timeScale().fitContent(),
  clearMeasure,
  zoom: (factor) => {
    if (chart)
      chart.timeScale().applyOptions({
        barSpacing: Math.max(
          2,
          Math.min(60, chart.timeScale().options().barSpacing * factor),
        ),
      });
  },
});
</script>

<template>
  <div
    ref="container"
    class="candle-canvas"
    :aria-label="chartLabel"
    role="img"
  ></div>
  <div v-if="showPe" class="rsi-legend pe-legend" :style="legendStyle(bandOffsets().pe)" role="status">
    <template v-if="activePe">
      <strong>PE {{ number(activePe.pe) }} 倍</strong>
      十年分位 {{ number(activePe.percentile) }}%
      <em>80% 卖出</em> <i>20% 买入</i>
    </template>
    <template v-else>{{ peStatus || "该日暂无 PE 数据" }}</template>
  </div>
  <div v-if="showRsi" class="rsi-legend" :style="rsiLegendStyle" role="status">
    RSI({{ rsiPeriod }}) <b>{{ number(activeRsi) }}</b>
    <span>超买 70 / 超卖 30</span>
    <span v-if="activeRsi === null">至少需要 {{ rsiPeriod + 1 }} 根 K 线</span>
  </div>
  <div v-if="showKdj" class="kdj-legend" :style="legendStyle(0)" role="status">
    KDJ({{ kdjTuple.join(",") }})
    <template v-if="activeKdj">
      <b class="kdj-k">K {{ number(activeKdj.k) }}</b>
      <b class="kdj-d">D {{ number(activeKdj.d) }}</b>
      <b class="kdj-j">J {{ number(activeKdj.j) }}</b>
    </template>
    <span>超买 80 / 超卖 20</span>
    <span v-if="!activeKdj">至少需要 {{ kdjTuple[0] }} 根 K 线</span>
  </div>
  <div v-if="showDmi" class="dmi-legend" :style="dmiLegendStyle" role="status">
    DMI({{ dmiPeriod }})
    <template v-if="activeDmi">
      <b class="dmi-plus">+DI {{ number(activeDmi.plus) }}</b>
      <b class="dmi-minus">−DI {{ number(activeDmi.minus) }}</b>
      <b class="dmi-adx">ADX {{ number(activeDmi.adx) }}</b>
    </template>
    <span>ADX 25 参考线</span>
    <span v-if="!activeDmi">至少需要 {{ dmiPeriod + 1 }} 根 K 线</span>
    <span v-else-if="activeDmi.adx === null">ADX 至少需要 {{ dmiPeriod * 2 }} 根 K 线</span>
  </div>
</template>

<style scoped>
.candle-canvas {
  position: absolute;
  inset: 0;
}
.rsi-legend {
  position: absolute;
  bottom: 28px;
  left: 12px;
  z-index: 2;
  color: var(--chart-violet);
  font-size: 12px;
  pointer-events: none;
}
.rsi-legend b {
  font-size: 16px;
  font-weight: 700;
}
.pe-legend { color: var(--chart-blue); font-weight: 600; }
.pe-legend strong { color: var(--chart-gold); margin-right: 6px; }
.pe-legend em { color: var(--red); margin-left: 6px; font-style: normal; }
.pe-legend i { color: var(--green); font-style: normal; }
.rsi-legend span {
  margin-left: 8px;
  color: var(--muted);
}
.kdj-legend,
.dmi-legend {
  position: absolute;
  bottom: 28px;
  left: 12px;
  z-index: 2;
  color: var(--muted);
  font-size: 12px;
  pointer-events: none;
}
.kdj-legend b,
.dmi-legend b {
  margin-left: 8px;
  font-size: 14px;
  font-weight: 700;
}
.kdj-legend span,
.dmi-legend span {
  margin-left: 8px;
}
.kdj-legend .kdj-k {
  color: var(--chart-gold);
}
.kdj-legend .kdj-d {
  color: var(--chart-blue);
}
.kdj-legend .kdj-j {
  color: var(--chart-violet);
}
.dmi-legend .dmi-plus {
  color: var(--green);
}
.dmi-legend .dmi-minus {
  color: var(--red);
}
.dmi-legend .dmi-adx {
  color: var(--chart-gold);
}
</style>
