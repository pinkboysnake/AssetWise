<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
} from "lightweight-charts";
import { DEFAULT_THEME, themePalette } from "../theme";
import { barTime } from "../format";

const props = defineProps({
  bars: { type: Array, default: () => [] },
  interval: { type: String, default: "D" },
  showVolume: Boolean,
  showAverage: Boolean,
  averagePeriods: { type: Array, default: () => [20] },
  showCrosshair: { type: Boolean, default: true },
  theme: { type: String, default: DEFAULT_THEME },
  showMacd: Boolean,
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
let zoneBottom;
let zoneTop;
let measureLine;
let measurePoints = [];
let averages = [];
let observer;
let fitted = { first: undefined, length: 0 };

function paneBottom() {
  const vol = props.showVolume;
  const macd = props.showMacd;
  return vol && macd ? 0.35 : vol ? 0.2 : macd ? 0.18 : 0.06;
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
  };
}

function applyScaleMargins() {
  if (!chart) return;
  chart.priceScale("right").applyOptions({
    scaleMargins: { top: 0.1, bottom: paneBottom() },
  });
  chart.priceScale("volume").applyOptions({
    visible: props.showVolume,
    scaleMargins: {
      top: props.showMacd ? 0.68 : 0.86,
      bottom: props.showMacd ? 0.12 : 0,
    },
  });
  chart.priceScale("macd").applyOptions({
    visible: props.showMacd,
    scaleMargins: {
      top: props.showVolume ? 0.88 : 0.85,
      bottom: 0,
    },
  });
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
  if (props.macd) {
    const macd = props.macd;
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
  updateAverages();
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
      if (group) group.count++;
      else
        groups.set(`${time}:${kind}`, {
          time,
          side,
          kind,
          price: point.price,
          count: 1,
        });
    }
  };
  add(props.buyMarkers, "buy");
  add(props.sellMarkers, "sell");
  const showText = groups.size <= 80;
  const markers = [...groups.values()].map((group) => {
    const buy = group.side === "buy";
    const label = {
      stop: "停",
      short: "空",
      cover: "补",
      buy: "买",
      sell: "卖",
    }[group.kind];
    // 箭头尖端落在成交价；周/月线同一根内多笔时取首笔成交价
    const exact = Number.isFinite(group.price);
    return {
      time: group.time,
      position: !exact
        ? buy
          ? "belowBar"
          : "aboveBar"
        : group.kind === "stop"
          ? "atPriceMiddle"
          : buy
            ? "atPriceBottom"
            : "atPriceTop",
      ...(exact ? { price: group.price } : {}),
      color: palette[buy ? "chart-gold" : "chart-blue"],
      shape: group.kind === "stop" ? "square" : buy ? "arrowUp" : "arrowDown",
      text: showText
        ? `${label}${group.count > 1 ? `×${group.count}` : ""}`
        : "",
      size: showText ? 1 : 0.7,
    };
  });
  markers.sort((left, right) => left.time.localeCompare(right.time));
  if (!strategyMarkers) strategyMarkers = createSeriesMarkers(candles, []);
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
  const colors = {
    20: palette["chart-gold"],
    60: palette["chart-blue"],
    120: palette["chart-violet"],
  };
  averages = [...new Set(props.averagePeriods)]
    .filter((period) => Number.isInteger(period) && period > 0)
    .map((period) => ({
      period,
      series: chart.addSeries(LineSeries, {
        color: colors[period] || palette.muted,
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
  candles = chart.addSeries(CandlestickSeries, candleOptions());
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
    candles.applyOptions(candleOptions());
    macdDif.applyOptions({ color: palette["chart-gold"] });
    macdDea.applyOptions({ color: palette["chart-blue"] });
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
    aria-label="价格蜡烛线和成交量图"
    role="img"
  ></div>
</template>

<style scoped>
.candle-canvas {
  position: absolute;
  inset: 0;
}
</style>
