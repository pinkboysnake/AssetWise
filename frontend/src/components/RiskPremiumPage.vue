<script setup>
import { computed, ref, watch } from "vue";
import { BaselineSeries, LineSeries, LineStyle, createChart } from "lightweight-charts";
import { number } from "../format";
import { peObservations, peStatistics, riskObservations } from "../peAnalysis";

const props = defineProps({
  name: String, isIndex: Boolean, rows: Array, earnings: Object,
  bonds: Object, bondLabel: String, status: String,
});
defineEmits(["back"]);
const observations = computed(() => peObservations(props.earnings, props.rows));
const points = computed(() => riskObservations(observations.value, props.bonds));
const stats = computed(() => peStatistics(points.value, true));
const priceLabel = computed(() => props.isIndex ? "指数点位" : "股价");
const frequency = computed(() => ({
  csi: "日度", pe: "月度 · ETF 代理估算", income: "财年末及最新 TTM",
})[props.earnings?.kind]);
const modes = { premium: "风险溢价 (%)", rank: "分位点", z: "标准差" };
const mode = ref("premium");
const guides = [
  ["low", "危险值 · 20%", "#be3838"], ["median", "中位数", "#637481"],
  ["high", "机会值 · 80%", "#128355"], ["lower", "标准差 −1", "#986014"],
  ["average", "平均值", "#8054ac"], ["upper", "标准差 +1", "#33709b"],
];
const shown = ref(["low", "median", "high"]);
const activeGuides = computed(() => mode.value === "rank" ? guides.slice(0, 3) : guides);
const host = ref(null);
const hovered = ref(null);
const reading = computed(() => hovered.value || stats.value);

function plotted(value, key) {
  const { average, deviation, ranks } = stats.value;
  if (mode.value === "rank") return key ? { low: 20, median: 50, high: 80 }[key] : ranks.get(value);
  if (mode.value === "z" && deviation) return (value - average) / deviation;
  return value;
}

watch(host, (element, _, onCleanup) => {
  if (!element) return;
  const chart = createChart(element, {
    autoSize: true,
    layout: { textColor: "#50677b" },
    grid: { vertLines: { visible: false }, horzLines: { color: "#e8eef2" } },
    leftPriceScale: { visible: true, borderVisible: false },
    rightPriceScale: { borderVisible: false },
    timeScale: { minBarSpacing: 0.01, borderColor: "#dbe4ea" },
  });
  const spread = chart.addSeries(BaselineSeries, {
    priceScaleId: "left", priceLineVisible: false, lineWidth: 2,
    topLineColor: "#089ca5", bottomLineColor: "#089ca5",
    topFillColor1: "#30b9c17a", topFillColor2: "#30b9c13a",
    bottomFillColor1: "#30b9c13a", bottomFillColor2: "#30b9c17a",
  });
  const price = chart.addSeries(LineSeries, {
    priceScaleId: "right", color: "#205fa5", priceLineVisible: false, lineWidth: 2,
  });
  // 用左轴的实时坐标绘制分区，缩放或拖动价格轴时仍与分位线对齐。
  const zones = {
    zOrder: () => "bottom",
    renderer: () => ({
      draw(target) {
        if (!stats.value || stats.value.low === stats.value.high) return;
        target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
          for (const key of ["low", "high"]) {
            if (!shown.value.includes(key)) continue;
            const y = spread.priceToCoordinate(plotted(stats.value[key], key));
            if (y == null) continue;
            context.fillStyle = key === "low" ? "#e5383817" : "#13ab681c";
            context.fillRect(0, y, width, key === "low" ? height - y : -y);
          }
        });
      },
    }),
  };
  spread.attachPrimitive({ paneViews: () => [zones] });
  chart.subscribeCrosshairMove(({ logical }) => {
    hovered.value = logical == null ? null : points.value[logical];
  });
  let lines = [];
  const stopData = watch([points, mode], ([data], [previous]) => {
    if (!data.length) return;
    if (!stats.value.deviation && mode.value === "z") mode.value = "premium";
    hovered.value = null;
    spread.setData(data.map(p => ({ time: p.date, value: plotted(p.premium) })));
    price.setData(data.map(p => ({ time: p.date, value: p.price })));
    if (data.length !== previous?.length) chart.timeScale().fitContent();
  }, { immediate: true });
  const stopGuides = watch([stats, mode, shown], () => {
    if (!stats.value) return;
    lines.forEach(line => spread.removePriceLine(line));
    lines = activeGuides.value.filter(([key]) => shown.value.includes(key)).map(([key, , color]) =>
      spread.createPriceLine({
        price: plotted(stats.value[key], key), color, lineStyle: LineStyle.Dashed,
        lineWidth: 2, axisLabelVisible: false,
      }));
  }, { immediate: true });
  onCleanup(() => {
    stopData();
    stopGuides();
    chart.remove();
  });
}, { flush: "post" });
</script>

<template>
  <main class="risk-page" aria-label="风险溢价">
    <header>
      <button class="tool-button" @click="$emit('back')">← 返回行情</button>
      <h1>{{ name }} · 风险溢价</h1>
      <span v-if="stats">最新匹配日 {{ stats.date }} · {{ points.length }} 个样本</span>
    </header>
    <p v-if="!stats" role="status">{{ status || (observations.length
      ? "暂无能与历史市盈率匹配的国债收益率" : "暂无可匹配的历史市盈率") }}</p>
    <template v-else>
      <section class="equation" aria-label="风险溢价计算">
        <div><span>风险溢价</span><strong>{{ number(stats.premium) }}%</strong></div>
        <b>=</b>
        <div>盈利收益率 · 1 / PE<strong>{{ number(stats.yieldPct) }}%</strong></div>
        <b>−</b>
        <div>{{ bondLabel }}10年期国债收益率<strong>{{ number(stats.rate) }}%</strong></div>
        <div class="rank">历史分位点<strong>{{ number(stats.rank) }}%</strong>
          <div class="scale"><i :style="{ left: `${stats.rank}%` }"></i></div>
        </div>
      </section>
      <section class="history">
        <header>
          <h2>股债风险溢价走势</h2>
          <div class="modes" role="group" aria-label="风险溢价显示方式">
            <button v-for="(label, key) in modes" :key="key" :aria-pressed="mode === key"
                    :disabled="key === 'z' && !stats.deviation" @click="mode = key">{{ label }}</button>
          </div>
        </header>
        <div class="reading">
          <time>{{ reading.date }}</time>
          <b>{{ modes[mode] }}（左轴） {{ number(plotted(reading.premium)) }}{{ mode === "rank" ? "%" : "" }}</b>
          <span v-if="mode !== 'premium'">风险溢价 {{ number(reading.premium) }}%</span>
          <strong>{{ priceLabel }}（右轴） {{ number(reading.price) }}</strong>
          <span>国债 {{ number(reading.rate) }}% · {{ reading.rateDate }}</span>
        </div>
        <div ref="host" class="plot"></div>
        <div class="legend">
          <label v-for="[key, label, color] in activeGuides" :key="key" :style="{ color }">
            <input v-model="shown" :value="key" type="checkbox" />{{ label }}
            <b>{{ number(plotted(stats[key], key)) }}{{ mode === "z" ? "" : "%" }}</b>
          </label>
        </div>
        <dl>
          <div v-for="[key, label] in [['min','最低溢价'], ['average','平均溢价'], ['max','最高溢价'],
            ['lower','均值 − 1σ'], ['upper','均值 + 1σ'], ['z','当前 Z 分数']]" :key="key">
            <dt>{{ label }}</dt><dd>{{ number(stats[key]) }}{{ key === "z" ? "" : "%" }}</dd>
          </div>
        </dl>
        <p>数据来源：{{ earnings.source }}（{{ frequency }}） · {{ bonds.source }} · {{ points[0].date }} 至 {{ stats.date }}</p>
      </section>
    </template>
    <section class="profit-method">
      <h2>如何看风险溢价？</h2>
      <p>风险溢价（%）= 100 ÷ 市盈率 − 所在市场的 10 年期国债收益率（%）。负值表示盈利收益率低于国债收益率。</p>
      <p>红色危险区低于历史 20% 分位，绿色机会区高于 80% 分位。分位点和标准差按全部匹配样本计算，不随缩放变化，仅作历史比较。</p>
      <p>使用同日或此前最近一次利率，日度最多回溯 7 天，月均值从月末起最多沿用 45 天。缺失时跳过。行情摘要采用最新报价，可能与图中末次匹配值不同。</p>
    </section>
  </main>
</template>

<style scoped>
.risk-page { flex: 1; min-height: 0; overflow: auto; padding: clamp(12px, 2vw, 32px); font-variant-numeric: tabular-nums; }
header, .reading, .legend, label { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 18px; }
header span, .modes { margin-left: auto; }
h1, h2 { font-size: 18px; }
[role="status"] { padding: 12vh 0; text-align: center; font-size: 15px; }
.equation, .history { margin-top: 16px; padding: clamp(12px, 2vw, 24px); border-radius: 10px; }
.equation { display: grid; grid-template-columns: 1fr auto 1fr auto 1.3fr 1fr; gap: 18px; align-items: center; background: #10324a; color: #c9dfea; font-size: 14px; }
.equation strong { display: block; margin-top: 4px; color: white; font-size: clamp(22px, 2vw, 32px); }
.equation > :first-child strong { color: #66f1d7; }
.equation b { font-size: 24px; }
.scale { position: relative; margin-top: 8px; height: 6px; border-radius: 4px; background: linear-gradient(to right,#ff8282 20%,#879eaf 20% 80%,#48d8a6 80%); }
.scale i { position: absolute; top: -4px; height: 14px; width: 3px; background: white; transform: translateX(-50%); }
.history { background: white; color: #16364c; font-size: 13px; }
.modes { display: flex; border: 1px solid #cddde5; border-radius: 6px; overflow: hidden; }
.modes button { padding: 8px 12px; }
.modes button[aria-pressed="true"] { background: #007e89; color: white; }
.reading { margin: 16px 0 8px; }
.reading b { color: #007982; }
.reading strong { color: #205fa5; }
.plot { height: clamp(290px, 42vh, 540px); }
.legend { justify-content: center; margin-top: 12px; }
label { gap: 4px; cursor: pointer; }
input { accent-color: currentColor; }
dl { display: grid; grid-template-columns: repeat(6, 1fr); gap: 12px; padding: 16px 8px; background: #f3f7fa; text-align: center; }
dd { margin: 4px 0 0; font-size: 16px; font-weight: 650; }
.history p, dt { color: #526779; }
@media (max-width: 780px) {
  .equation { grid-template-columns: 1fr 1fr; font-size: 12px; }
  .equation b { display: none; }
  .modes, header span { margin-left: 0; }
  .modes button { padding: 7px; }
  dl { grid-template-columns: repeat(3, 1fr); font-size: 12px; }
}
</style>
