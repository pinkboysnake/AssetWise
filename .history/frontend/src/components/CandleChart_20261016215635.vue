<script setup>
import { onMounted, onUnmounted, ref, watch } from "vue";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
} from "lightweight-charts";

const props = defineProps({
  bars: { type: Array, default: () => [] },
  showVolume: Boolean,
  showAverage: Boolean,
  averagePeriods: { type: Array, default: () => [20] },
  showCrosshair: { type: Boolean, default: true },
  theme: { type: String, default: "dark" },
});
const emit = defineEmits(["hover"]);
const container = ref(null);
let chart;
let candles;
let volume;
let averages = [];
let observer;

function colors() {
  const dark = props.theme === "dark";
  return {
    layout: {
      background: {
        type: ColorType.Solid,
        color: dark ? "#13161b" : "#ffffff",
      },
      textColor: dark ? "#8c939f" : "#6b7280",
      fontFamily: '"IBM Plex Mono", Consolas, monospace',
      fontSize: 11,
      attributionLogo: true,
    },
    grid: {
      vertLines: { color: dark ? "#1e222a" : "#f0f1f4" },
      horzLines: { color: dark ? "#1e222a" : "#f0f1f4" },
    },
    rightPriceScale: {
      borderColor: dark ? "#2a2e37" : "#e3e5e9",
      scaleMargins: { top: 0.1, bottom: props.showVolume ? 0.24 : 0.08 },
    },
    timeScale: {
      borderColor: dark ? "#2a2e37" : "#e3e5e9",
      rightOffset: 6,
      barSpacing: 9,
      minBarSpacing: 2,
    },
  };
}

function update() {
  if (!chart) return;
  candles.setData(
    props.bars.map((bar) => ({
      time: bar.date,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
    })),
  );
  volume.setData(
    props.bars.map((bar) => ({
      time: bar.date,
      value: bar.volume,
      color: bar.close >= bar.open ? "#26a69a60" : "#ef535060",
    })),
  );
  updateAverages();
  chart.timeScale().fitContent();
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
  const colors = { 20: "#b7791f", 60: "#2962ff", 120: "#b33677" };
  averages = [...new Set(props.averagePeriods)]
    .filter((period) => Number.isInteger(period) && period > 0)
    .map((period) => ({
      period,
      series: chart.addSeries(LineSeries, {
        color: colors[period] || "#6b7280",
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
  chart = createChart(container.value, {
    ...colors(),
    width: container.value.clientWidth,
    height: container.value.clientHeight,
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: {
        color: "#777f8e",
        labelBackgroundColor: "#414957",
        visible: props.showCrosshair,
        labelVisible: props.showCrosshair,
      },
      horzLine: {
        color: "#777f8e",
        labelBackgroundColor: "#414957",
        visible: props.showCrosshair,
        labelVisible: props.showCrosshair,
      },
    },
    localization: { locale: "zh-CN" },
    handleScroll: {
      mouseWheel: true,
      pressedMouseMove: true,
      horzTouchDrag: true,
      vertTouchDrag: false,
    },
  });
  candles = chart.addSeries(CandlestickSeries, {
    upColor: "#26a69a",
    downColor: "#ef5350",
    borderVisible: false,
    wickUpColor: "#26a69a",
    wickDownColor: "#ef5350",
  });
  volume = chart.addSeries(HistogramSeries, {
    priceFormat: { type: "volume" },
    priceScaleId: "volume",
    visible: props.showVolume,
    priceLineVisible: false,
    lastValueVisible: false,
  });
  chart
    .priceScale("volume")
    .applyOptions({ scaleMargins: { top: 0.83, bottom: 0 }, visible: false });
  configureAverages();
  chart.subscribeCrosshairMove((event) => {
    const bar = event.seriesData.get(candles);
    emit(
      "hover",
      bar
        ? {
            ...bar,
            volume: event.seriesData.get(volume)?.value,
            date:
              typeof event.time === "string"
                ? event.time
                : event.time
                  ? `${event.time.year}-${String(event.time.month).padStart(2, "0")}-${String(event.time.day).padStart(2, "0")}`
                  : "",
          }
        : null,
    );
  });
  observer = new ResizeObserver(([entry]) => {
    chart.resize(
      Math.floor(entry.contentRect.width),
      Math.floor(entry.contentRect.height),
    );
  });
  observer.observe(container.value);
  update();
});

watch(() => props.bars, update);
watch(
  () => props.theme,
  () => chart?.applyOptions(colors()),
);
watch(
  () => props.showVolume,
  (value) => {
    volume?.applyOptions({ visible: value });
    chart?.applyOptions(colors());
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
  chart?.remove();
});

defineExpose({
  screenshot: () => chart?.takeScreenshot().toDataURL("image/png"),
  fit: () => chart?.timeScale().fitContent(),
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
