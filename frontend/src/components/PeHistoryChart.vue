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
const fields = computed(() => [
  ["pe", "当前值"], ["rank", "分位点"], ["high", "危险值", "80%分位点"],
  ["median", "中位数"], ["low", "机会值", "20%分位点"],
  ["price", priceLabel.value],
  ["max", "最大值"], ["average", "平均值"], ["min", "最小值"],
  ["upper", "标准差 (+1)"], ["lower", "标准差 (−1)"], ["z", "Z 分数"],
]);
const guides = [
  ["high", "危险值", "#a42b23"], ["median", "中位数", "#68777d"],
  ["low", "机会值", "#15945a"], ["upper", "标准差 (+1)", "#b37923"],
  ["average", "平均值", "#7456a5"], ["lower", "标准差 (−1)", "#437fa1"],
];
const visible = ref(["high", "median", "low"]);
const host = ref(null);
const hovered = ref(null);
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
    layout: { textColor: "#475660", fontSize: 12 },
    grid: { vertLines: { visible: false }, horzLines: { color: "#e3e7eb" } },
    leftPriceScale: { visible: true, borderColor: "#cad3d9" },
    rightPriceScale: { visible: true, borderColor: "#cad3d9" },
    timeScale: { minBarSpacing: 0.01, borderColor: "#cad3d9" },
  });
  area = chart.addSeries(AreaSeries, {
    priceScaleId: "left", lineColor: "#55bdc1", topColor: "#64c8cddb",
    bottomColor: "#64c8cd70", lineWidth: 2, priceLineVisible: false,
  });
  line = chart.addSeries(LineSeries, {
    priceScaleId: "right", color: "#1779a0", lineWidth: 2, priceLineVisible: false,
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
  <section class="pe-panel" aria-label="历史市盈率">
    <header>
      <h2>{{ name }}历史市盈率</h2>
      <span v-if="stats">{{ earnings.source }} · {{ frequency }} · {{ points.length }} 个有效样本</span>
    </header>
    <p v-if="!stats" role="status">{{ earnings ? "暂无可匹配的历史市盈率" : status }}</p>
    <div v-show="stats" class="comparison">
      <dl v-if="stats">
        <div v-for="[key, label, hint] in fields" :key="key" :class="{ divider: key === 'max' }">
          <dt>{{ label }} <em v-if="hint">{{ hint }}</em></dt>
          <dd>{{ number(stats[key]) }}{{ key === "rank" ? "%" : "" }}</dd>
        </div>
      </dl>
      <div class="plot">
        <div ref="host" class="chart"></div>
        <div v-if="stats" class="reading">
          <span>{{ hovered ? "选中时点" : "当前时点" }}：{{ (hovered || stats).date }}</span>
          <b>{{ number((hovered || stats).pe) }} 倍 PE</b>
          <span>{{ priceLabel }}：{{ number((hovered || stats).price) }}</span>
        </div>
        <div class="legend">
          <span class="area">市盈率（左轴）</span><span>{{ priceLabel }}（右轴）</span>
          <label v-for="[key, text, color] in guides" :key="key" :style="{ color }">
            <input v-model="visible" type="checkbox" :value="key" />{{ text }}
          </label>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.pe-panel { margin-top: 20px; padding: 20px; background: #fff; color: #273741; border-radius: 6px; }
header, .reading, .legend { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 18px; }
header { justify-content: space-between; color: #526570; margin-bottom: 14px; }
h2 { margin: 0; font-size: 19px; color: #28704c; }
.comparison { display: grid; grid-template-columns: minmax(230px, 22%) minmax(0, 1fr); gap: 20px; }
dl { margin: 0; font-size: 15px; font-variant-numeric: tabular-nums; }
dl div { display: flex; align-items: baseline; justify-content: space-between; padding: 6px 0; }
.divider { margin-top: 16px; padding-top: 14px; border-top: 1px solid #ccd6da; }
dd { margin: 0; font-weight: 650; }
em, b { font-style: normal; color: #be610a; }
em { font-size: 12px; }
.chart { height: clamp(300px, 42vh, 500px); }
.reading { justify-content: flex-end; margin: 10px 0; font-size: 14px; }
.legend { color: #1779a0; font-weight: 600; }
.area { color: #117b80; }
label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
input { accent-color: currentColor; }
@media (max-width: 800px) {
  .pe-panel { padding: 12px; }
  .comparison { grid-template-columns: minmax(0, 1fr); }
  dl { font-size: 14px; }
}
</style>
