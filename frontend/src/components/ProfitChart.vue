<script setup>
import { computed, ref, watch } from "vue";
import { annualAxis, profitCursorPoint, profitWindow } from "../profitIndex";
import { number } from "../format";

const props = defineProps({
  isIndex: Boolean,
  history: Array,
  rows: Array,
  periods: Array,
  profitSource: String,
  source: String,
});
const cursor = ref(null);
const latest = computed(() => props.history.at(-1));
const priceLabel = computed(() => props.isIndex ? "指数点位" : "股价");
const growth = computed(() => {
  const previous = props.history.at(-2);
  if (!previous || previous.year !== latest.value.year - 1 || previous.profit <= 0) return null;
  return (latest.value.profit / previous.profit - 1) * 100;
});
const period = ref("10y");
const points = computed(() => profitWindow(props.history, props.rows, period.value));
watch(points, () => { cursor.value = null; });
const daily = computed(() => Boolean(points.value[0]?.date));
const prices = computed(() => points.value.filter(p => p.price != null).map(p => p.price));
const left = computed(() => annualAxis(prices.value));
const right = computed(() => annualAxis(points.value.map(p => p.profit).filter(Number.isFinite)));
const width = computed(() => daily.value ? 800 : Math.max(800, (points.value.length - 1) * 32));
const x = i => 94 + width.value * i / (points.value.length - 1);
function moveCursor(event) {
  const matrix = event.currentTarget.getScreenCTM();
  if (!matrix) return;
  const local = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  const fraction = Math.max(0, Math.min(1, (local.x - 94) / width.value));
  cursor.value = fraction * (points.value.length - 1);
}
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
const active = computed(() => cursor.value === null ? points.value.at(-1) : profitCursorPoint(points.value, cursor.value));
const activeDate = computed(() => active.value.date || active.value.closeDate || `${active.value.year} 年末`);
</script>

<template>
  <section v-if="latest" class="valuation-metrics" aria-label="利润指数概览">
    <div>利润指数{{ isIndex ? "（估算）" : "" }}<strong>{{ number(latest.profit, 4) }}</strong></div>
    <div>{{ latest.year }} 年同比<strong>{{ growth > 0 ? "+" : "" }}{{ number(growth) }}{{ growth == null ? "" : "%" }}</strong></div>
    <div>年末{{ priceLabel }}<strong>{{ number(latest.price) }}</strong></div>
    <div>基期 · 指数为 1<strong>{{ history[0].year }} 年</strong></div>
  </section>
  <section class="valuation-history profit-chart">
    <header>
      <h2>利润指数与{{ priceLabel }}走势</h2>
      <div class="profit-periods" role="group" aria-label="利润指数时间范围">
        <button v-for="item in periods" :key="item.value" type="button"
                :aria-pressed="period === item.value" @click="period = item.value">{{ item.label }}</button>
      </div>
    </header>
    <p v-if="!history.length" role="status">{{ profitSource }}</p>
    <p v-if="points.length < 2" role="status">所选区间缺少日收盘行情</p>
    <div v-else class="valuation-reading">
      <time>{{ activeDate }}</time>
      <strong v-if="prices.length">{{ priceLabel }}（左轴） {{ number(active.price) }}</strong>
      <b v-if="latest">{{ daily ? `${latest.year} 年参考值` : "利润指数" }}（右轴） {{ number(active.profit, 4) }}</b>
      <small :style="{ visibility: active.interpolated ? 'visible' : 'hidden' }">曲线插值，非实际数据</small>
    </div>
    <div v-if="points.length > 1" :key="period" class="plot">
      <svg :viewBox="`0 0 ${width + 160} 346`" :style="{ minWidth: `${(width + 160) * 0.58}px` }"
           role="img" :aria-label="`${priceLabel}${daily ? '日收盘价' : '年末收盘价'}（左轴）${history.length ? '与利润指数（右轴）' : ''}`"
           @pointermove="moveCursor" @pointerdown="moveCursor"
           @pointerleave="cursor = null" @pointercancel="cursor = null">
        <g v-for="i in 7" :key="i" :transform="`translate(0 ${258 - (i - 1) * 40})`">
          <line x1="94" :x2="94 + width" stroke="#e2eaf0" />
          <text v-if="prices.length" x="80" y="6" text-anchor="end">{{ tick(left, i - 1) }}</text>
          <text v-if="history.length" :x="108 + width" y="6">{{ tick(right, i - 1) }}</text>
        </g>
        <path v-if="history.length" :d="path('profit', right)" class="profit" :stroke-dasharray="daily ? '7 5' : null" />
        <path :d="path('price', left)" class="price" />
        <g v-for="(p, i) in points" :key="p.date || p.year" :transform="`translate(${x(i)} 0)`">
          <template v-if="!daily || i === points.length - 1 || (i % Math.ceil(points.length / 12) === 0 && i < points.length - 2)">
            <line y1="258" y2="264" stroke="#b8cbd6" />
            <text transform="translate(0 280) rotate(-40)" text-anchor="end">{{ daily ? p.date.slice(5) : p.year }}</text>
          </template>
          <circle v-if="p.price != null" :cy="y(p.price, left)" r="2" class="price" />
          <circle v-if="!daily && p.profit != null" :cy="y(p.profit, right)" r="1.5" class="profit" />
        </g>
        <rect x="94" :width="width" height="346" fill="transparent" />
        <g :transform="`translate(${x(cursor ?? (points.length - 1))} 0)`" pointer-events="none">
          <circle v-if="active.price != null" :cy="y(active.price, left)" r="5" class="price" />
          <circle v-if="!daily && active.profit != null" :cy="y(active.profit, right)" r="5" class="profit" />
        </g>
        <g v-if="cursor !== null" :transform="`translate(${x(cursor)} 0)`" pointer-events="none">
          <line y1="18" y2="258" stroke="#748c9d" stroke-dasharray="4" />
          <rect x="-56" y="258" width="112" height="28" rx="5" fill="#253f54" />
          <text y="277" text-anchor="middle" fill="white" font-size="16">{{ activeDate }}</text>
        </g>
      </svg>
    </div>
    <footer v-if="points.length > 1">
      <div v-if="daily">
        {{ points[0].date }} 至 {{ points.at(-1).date }} · 日收盘价
        <template v-if="latest">，虚线为 {{ latest.year }} 年利润指数参考值，非月度利润</template>
      </div>
      <div v-else>
        {{ points[0].year }} 至 {{ points.at(-1).year }} 年
        <template v-if="latest && points[0].year < history[0].year"> · 利润指数从 {{ history[0].year }} 年开始，之前留空</template>
        <span v-if="prices.length < points.length"> · 缺少 12 月行情的年份不绘制价格</span>
      </div>
      数据来源：{{ source }}<template v-if="latest"> · 利润指数：{{ profitSource }}</template>
    </footer>
  </section>
</template>

<style scoped>
[role="status"] { padding-top: 14px; color: #526779; }
.price { color: #205fa5; }
.profit { color: #089ca5; }
.plot { overflow-x: auto; }
svg { display: block; width: 100%; max-height: 54vh; font: 14px sans-serif; fill: #50677b; }
path { stroke: currentColor; stroke-width: 2.5; stroke-linejoin: round; fill: none; }
circle { fill: currentColor; }
</style>
