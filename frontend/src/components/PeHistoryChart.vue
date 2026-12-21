<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { AreaSeries, LineSeries, LineStyle, createChart } from "lightweight-charts";
import { number } from "../format";
import { peObservations, peStatistics } from "../peAnalysis";

const props = defineProps({
  name: String,
  isIndex: Boolean,
  rows: Array,
  earnings: Object,
  status: String,
});
const points = computed(() => peObservations(props.earnings, props.rows));
const stats = computed(() => peStatistics(points.value));
const priceLabel = computed(() => props.isIndex ? "指数点位" : "股价");
const frequency = computed(() => ({
  csi: "日度", pe: "月度 · ETF 代理估算", income: "财年末及最新 TTM",
})[props.earnings?.kind]);
const fields = [
  ["min", "最低市盈率"], ["average", "平均市盈率"], ["max", "最高市盈率"],
  ["lower", "均值 − 1σ"], ["upper", "均值 + 1σ"], ["z", "当前 Z 分数"],
];
const guides = [
  ["low", "机会值 · 20%", "#128355"], ["median", "中位数", "#637481"],
  ["high", "危险值 · 80%", "#be3838"], ["upper", "标准差 (+1)", "#986014"],
  ["average", "平均值", "#7456a5"], ["lower", "标准差 (−1)", "#437fa1"],
];
const visible = ref(["high", "median", "low"]);
const host = ref(null);
const hovered = ref(null);
const reading = computed(() => hovered.value || stats.value);
let chart, area, line;
let levels = [];

function drawGuides() {
  if (!area) return;
  levels.forEach(level => area.removePriceLine(level));
  levels = [];
  if (!stats.value) return;
  for (const [key, , color] of guides) {
    const price = stats.value[key];
    if (Number.isFinite(price) && visible.value.includes(key)) levels.push(area.createPriceLine({
      price, color, lineWidth: 2, lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
    }));
  }
}

function draw(previousLength = 0) {
  if (!chart) return;
  hovered.value = null;
  area.setData(points.value.map(p => ({ time: p.date, value: p.pe })));
  line.setData(points.value.map(p => ({ time: p.date, value: p.price })));
  drawGuides();
  if (previousLength !== points.value.length) chart.timeScale().fitContent();
}

onMounted(() => {
  chart = createChart(host.value, {
    autoSize: true,
    layout: { textColor: "#50677b", fontSize: 12 },
    grid: { vertLines: { visible: false }, horzLines: { color: "#e8eef2" } },
    leftPriceScale: { visible: true, borderVisible: false },
    rightPriceScale: { borderVisible: false },
    timeScale: { minBarSpacing: 0.01, borderColor: "#dbe4ea" },
  });
  area = chart.addSeries(AreaSeries, {
    priceScaleId: "left", lineColor: "#089ca5", topColor: "#30b9c17a",
    bottomColor: "#30b9c10a", lineWidth: 2, priceLineVisible: false,
  });
  line = chart.addSeries(LineSeries, {
    priceScaleId: "right", color: "#205fa5", lineWidth: 2, priceLineVisible: false,
  });
  chart.subscribeCrosshairMove(event => {
    hovered.value = event.logical == null ? null : points.value[event.logical];
  });
  draw();
});
watch(points, (_, previous) => draw(previous.length), { flush: "post" });
watch(visible, drawGuides);
onUnmounted(() => chart?.remove());
</script>

<template>
  <p v-if="!stats" role="status">{{ status || "暂无可匹配的历史市盈率" }}</p>
  <section v-else class="valuation-metrics" aria-label="市盈率概览">
    <div>最新市盈率{{ earnings.kind === "pe" ? "（估算）" : "" }}<strong>{{ number(stats.pe) }} 倍</strong></div>
    <div>历史中位数<strong>{{ number(stats.median) }} 倍</strong></div>
    <div>{{ priceLabel }}<strong>{{ number(stats.price) }}</strong></div>
    <div>历史分位点<strong>{{ number(stats.rank) }}%</strong>
      <div class="scale"><i :style="{ left: `${stats.rank}%` }"></i></div>
    </div>
  </section>
  <section v-show="stats" class="valuation-history" aria-label="历史市盈率">
    <header v-if="stats">
      <h2>{{ name }} · 市盈率走势</h2>
      <span>最新匹配日 {{ stats.date }} · {{ points.length }} 个有效样本</span>
    </header>
    <div v-if="stats" class="valuation-reading">
      <time>{{ reading.date }}</time>
      <b>市盈率（左轴） {{ number(reading.pe) }} 倍</b>
      <strong>{{ priceLabel }}（右轴） {{ number(reading.price) }}</strong>
    </div>
    <div ref="host" class="chart"></div>
    <template v-if="stats">
      <div class="legend">
        <label v-for="[key, text, color] in guides" :key="key" :style="{ color }">
          <input v-model="visible" type="checkbox" :value="key" />{{ text }} <b>{{ number(stats[key]) }}</b>
        </label>
      </div>
      <dl>
        <div v-for="[key, label] in fields" :key="key">
          <dt>{{ label }}</dt><dd>{{ number(stats[key]) }}{{ key === "z" ? "" : " 倍" }}</dd>
        </div>
      </dl>
      <footer>数据来源：{{ earnings.source }}（{{ frequency }}） · {{ points[0].date }} 至 {{ stats.date }}</footer>
    </template>
  </section>
  <section v-if="stats" class="profit-method">
    <h2>如何看市盈率？</h2>
    <p>市盈率表示每一元盈利对应的价格。历史分位点是样本中市盈率不高于最新值的比例。</p>
    <p>绿色表示低于历史 20% 分位，红色表示高于历史 80% 分位。统计仅使用匹配到价格的正市盈率，不随图表缩放变化。</p>
  </section>
</template>

<style scoped>
.scale { position: relative; margin-top: 8px; height: 6px; border-radius: 4px; background: linear-gradient(to right,#48d8a6 20%,#879eaf 20% 80%,#ff8282 80%); }
.scale i { position: absolute; top: -4px; height: 14px; width: 3px; background: white; transform: translateX(-50%); }
.chart { height: clamp(290px, 42vh, 540px); }
.legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px 18px; margin-top: 12px; }
dl { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; padding: 16px 8px; background: #f3f7fa; text-align: center; }
dt { color: #526779; }
dd { margin: 4px 0 0; font-size: 16px; font-weight: 650; }
label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
input { accent-color: currentColor; }
@media (max-width: 780px) {
  dl { grid-template-columns: repeat(3, 1fr); font-size: 12px; }
}
</style>
