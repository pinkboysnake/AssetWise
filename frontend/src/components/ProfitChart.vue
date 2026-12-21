<script setup>
import { computed, ref, watch } from "vue";
import { annualAxis, profitWindow } from "../profitIndex";
import { number } from "../format";

const props = defineProps({
  name: String,
  isIndex: Boolean,
  history: Array,
  rows: Array,
  periods: Array,
  profitSource: String,
  source: String,
});
const selected = ref(null);
const name = computed(() => props.name.replace(/指数$/, ""));
const period = ref("10y");
const points = computed(() => profitWindow(props.history, props.rows, period.value));
watch(points, () => { selected.value = null; });
const daily = computed(() => Boolean(points.value[0]?.date));
const prices = computed(() => points.value.filter(p => p.price != null).map(p => p.price));
const left = computed(() => annualAxis(prices.value));
const right = computed(() => annualAxis(points.value.map(p => p.profit).filter(Number.isFinite)));
const width = computed(() => daily.value ? 800 : Math.max(800, (points.value.length - 1) * 32));
const x = i => 94 + width.value * i / (points.value.length - 1);
const y = (value, axis) => 258 - (value - axis.start) / axis.step * 40;
const tick = (axis, i) => (axis.start + i * axis.step).toLocaleString("en-US", { maximumSignificantDigits: 6 });
function path(field, axis) {
  return points.value.map((point, i) => {
    if (point[field] == null) return "";
    const previous = points.value[i - 1];
    const command = previous?.[field] == null || (!daily.value && previous.year !== point.year - 1) ? "M" : "L";
    return `${command}${x(i)},${y(point[field], axis)}`;
  }).join(" ");
}
const active = computed(() => points.value[selected.value]);
</script>

<template>
  <div class="profit-periods" role="group" aria-label="利润指数时间范围">
    <button v-for="item in periods" :key="item.value" type="button"
            :class="{ selected: period === item.value }" :aria-pressed="period === item.value"
            @click="period = item.value">{{ item.label }}</button>
    <span v-if="daily">
      {{ points[0].date }} 至 {{ points.at(-1).date }} · 日收盘价
      <template v-if="history.length">，虚线为 {{ points[0].year }} 年利润指数参考值，非月度利润</template>
    </span>
    <span v-else-if="points.length">
      {{ points[0].year }} 至 {{ points.at(-1).year }} 年
      <template v-if="history.length && points[0].year < history[0].year"> · 利润指数从 {{ history[0].year }} 年开始，之前留空</template>
    </span>
  </div>
  <div v-if="!history.length" class="profit-status" role="status">{{ profitSource }}</div>
  <p v-if="points.length < 2" role="status">所选区间缺少日收盘行情</p>
  <figure v-else :key="period" class="profit-chart">
    <figcaption>
      <span v-if="prices.length" class="price">{{ name }}{{ isIndex ? "指数点位" : "股价" }}</span>
      <span v-if="history.length" class="profit">{{ name }}利润指数{{ isIndex ? "（估算）" : "" }}{{ daily ? `（${points[0].year} 年参考线）` : "" }}</span>
    </figcaption>
    <div v-if="points.length > 1" class="plot">
      <svg :viewBox="`0 0 ${width + 160} 346`" :style="{ minWidth: `${(width + 160) * 0.58}px` }"
           role="img" :aria-label="`${name}${daily ? '日收盘价' : '年末收盘价'}（左轴）${history.length ? '与利润指数（右轴）' : ''}`"
           @pointerleave="selected = null">
        <g v-for="i in 7" :key="i" :transform="`translate(0 ${258 - (i - 1) * 40})`">
          <line x1="94" :x2="94 + width" stroke="#ffffff99" />
          <text v-if="prices.length" x="80" y="6" text-anchor="end">{{ tick(left, i - 1) }}</text>
          <text v-if="history.length" :x="108 + width" y="6">{{ tick(right, i - 1) }}</text>
        </g>
        <path v-if="history.length" :d="path('profit', right)" class="profit" :stroke-dasharray="daily ? '7 5' : null" />
        <path :d="path('price', left)" class="price" />
        <g v-for="(p, i) in points" :key="p.date || p.year" :transform="`translate(${x(i)} 0)`">
          <template v-if="!daily || i === points.length - 1 || (i % Math.ceil(points.length / 12) === 0 && i < points.length - 2)">
            <line y1="258" y2="264" stroke="white" />
            <text transform="translate(5 272) rotate(-90)" text-anchor="end">{{ daily ? p.date.slice(5) : `${p.year}/12` }}</text>
          </template>
          <line v-if="active === p" y1="18" y2="258" stroke="#fff9" stroke-dasharray="4" />
          <circle v-if="p.price != null" :cy="y(p.price, left)" :r="active === p ? 5 : 2" class="price" />
          <circle v-if="!daily && p.profit != null" :cy="y(p.profit, right)" :r="active === p ? 5 : 1.5" class="profit" />
          <rect :x="-width / (points.length - 1) / 2" :width="width / (points.length - 1)"
                height="340" fill="transparent" @pointerenter="selected = i" @pointerdown="selected = i" />
        </g>
      </svg>
    </div>
    <footer>
      <template v-if="active">{{ active.date || `${active.year}/12` }}　收盘：{{ number(active.price) }}
        <template v-if="history.length">　{{ daily ? `${active.year} 年参考值` : "利润指数" }}：{{ number(active.profit, 4) }}</template>
      </template>
      <template v-else>数据来源：{{ source }}（{{ daily ? "日收盘" : "年末收盘" }}）<template v-if="history.length">　利润指数：{{ profitSource }}</template></template>
      <span v-if="prices.length < points.length">　缺少 12 月行情的年份不绘制价格</span>
    </footer>
  </figure>
</template>

<style scoped>
.profit-status { margin-bottom: 12px; font-size: 14px; color: var(--muted); }
.profit-chart {
  margin: 0; padding: 14px 12px 10px; color: #fafafa; background-color: #3e3e3e;
  background-image: linear-gradient(#ffffff08 1px, transparent 1px), linear-gradient(90deg, #ffffff08 1px, transparent 1px);
  background-size: 36px 36px;
}
figcaption { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 26px; font-weight: bold; font-size: clamp(14px, 1.5vw, 21px); }
figcaption span::before { content: ""; display: inline-block; width: 24px; border-top: 2px solid; vertical-align: middle; margin-right: 4px; }
.price { color: #ff3535; }
.profit { color: #a3d965; }
.plot { overflow-x: auto; }
svg { display: block; width: 100%; max-height: 68vh; font: 17px sans-serif; fill: #fafafa; }
path { stroke: currentColor; stroke-width: 2.5; stroke-linejoin: round; fill: none; }
circle { fill: currentColor; }
footer { color: #ffa456; font-size: 13px; font-style: italic; padding: 4px 2% 0; }
</style>
