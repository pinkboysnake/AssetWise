<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { createChart, LineSeries } from "lightweight-charts";
import { fetchFundPerformance } from "../api/stockService";
import { FUND_SYMBOL } from "../symbols";
import { themePalette } from "../theme";

const props = defineProps({ theme: String, showCrosshair: Boolean, navDate: String });
const emit = defineEmits(["summary"]);
const periods = { "1mo": "近1月", "3mo": "近3月", "6mo": "近6月", "1y": "近1年", max: "成立以来" };
const labels = { fund: "本基金", benchmark: "业绩基准", csi300: "沪深300" };
const keys = Object.keys(labels);
const container = ref(null);
const range = ref({ period: "1y" });
const start = ref("");
const end = ref("");
const result = shallowRef(null);
const hover = shallowRef(null);
const loading = ref(false);
const error = ref("");
const palette = computed(() => themePalette(props.theme));
const colors = computed(() => ({
  fund: "#e75140", benchmark: palette.value["chart-blue"], csi300: palette.value["chart-gold"],
}));
const lines = {};
let chart;
let requestId = 0;

function styleChart() {
  const grid = { color: palette.value["chart-grid"] };
  const cursor = { visible: props.showCrosshair, labelVisible: props.showCrosshair };
  chart.applyOptions({
    layout: { background: { color: palette.value.surface }, textColor: palette.value.muted },
    grid: { vertLines: grid, horzLines: grid },
    crosshair: { vertLine: cursor, horzLine: cursor },
  });
  for (const key of keys) lines[key].applyOptions({ color: colors.value[key] });
}

async function load(next = range.value) {
  const id = ++requestId;
  range.value = next;
  loading.value = true;
  error.value = "";
  hover.value = result.value = null;
  emit("summary", null);
  for (const key of keys) lines[key].setData([]);
  try {
    const data = await fetchFundPerformance(FUND_SYMBOL, next);
    if (id !== requestId) return;
    for (const key of keys) lines[key].setData(data[key]);
    chart.timeScale().fitContent();
    result.value = data;
    emit("summary", data);
  } catch (failure) {
    if (id === requestId) error.value = failure.message;
  } finally {
    if (id === requestId) loading.value = false;
  }
}

function percent(key) {
  const value = hover.value ? hover.value.seriesData.get(lines[key])?.value : result.value?.[key].at(-1)?.value;
  return Number.isFinite(value) ? `${value.toFixed(2)}%` : "—";
}

onMounted(() => {
  chart = createChart(container.value, {
    autoSize: true,
    localization: { locale: "zh-CN", priceFormatter: value => `${value.toFixed(2)}%` },
    timeScale: { minBarSpacing: 0.05, rightOffset: 0 },
  });
  for (const key of keys) {
    lines[key] = chart.addSeries(LineSeries, {
      lineWidth: 2, priceLineVisible: false, lastValueVisible: false,
    });
  }
  styleChart();
  chart.subscribeCrosshairMove(event => { hover.value = event.time ? event : null; });
  load();
});
watch([palette, () => props.showCrosshair], styleChart);
watch(() => props.navDate, day => {
  if (range.value.period && result.value && day > result.value.fund.at(-1).time) load();
});
onBeforeUnmount(() => {
  requestId++;
  chart.remove();
});
defineExpose({
  refresh: () => load(),
  screenshot: () => chart.takeScreenshot().toDataURL("image/png"),
  fit: () => chart.timeScale().fitContent(),
  zoom: factor => {
    const scale = chart.timeScale();
    scale.applyOptions({ barSpacing: scale.options().barSpacing * factor });
  },
});
</script>

<template>
  <section class="chart-surface fund-performance" aria-label="基金收益走势">
    <div class="fund-row">
      <strong>收益走势</strong>
      <span>红利再投资 · 南方基金</span>
      <span v-if="result">{{ result.fund[0].time }} 至 {{ result.fund.at(-1).time }}</span>
    </div>
    <div class="fund-row">
      <span v-for="key in keys" :key="key" :style="{ color: colors[key] }">
        ━ {{ labels[key] }} <b>{{ percent(key) }}</b>
      </span>
      <span v-if="hover">{{ hover.time }}</span>
    </div>
    <div class="plot-area">
      <div ref="container" class="fund-plot"></div>
      <div v-if="error || loading" class="chart-overlay" role="status">
        {{ error || "正在获取南方基金收益走势…" }}
        <button v-if="error" class="retry-button" @click="load()">重试</button>
      </div>
    </div>
    <div class="fund-row">
      <div class="range-options" role="group" aria-label="基金收益区间">
        <button v-for="(label, key) in periods" :key="key" :class="{ selected: range.period === key }"
          :aria-pressed="range.period === key" @click="load({ period: key })">{{ label }}</button>
      </div>
      <form @submit.prevent="load({ start, end })">
        <input v-model="start" type="date" required aria-label="起始时间" :max="end || navDate" />
        至
        <input v-model="end" type="date" required aria-label="结束时间" :min="start" />
        <button class="tool-button" :disabled="!start || !end || start >= end">确定</button>
      </form>
    </div>
  </section>
</template>

<style scoped>
.fund-row, form { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 16px; }
.fund-row { padding: 5px 14px; color: var(--muted); font-variant-numeric: tabular-nums; }
.fund-row strong { color: var(--text); font-size: 14px; }
.fund-plot { position: absolute; inset: 0; }
form { gap: 6px; }
input { background: var(--surface); color: var(--text); border: 1px solid var(--border); border-radius: 4px; padding: 4px; font: inherit; }
</style>
