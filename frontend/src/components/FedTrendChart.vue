<script setup>
import { computed } from "vue";
import { percentText } from "../format";

const props = defineProps({
  days: { type: Array, required: true },
  assets: { type: Array, required: true },
});
const colors = ["#598aff", "#26a69a", "#b5862a", "#b777bf"];
const values = computed(() => props.days.flatMap(day => day.changes.filter(Number.isFinite)));
const limit = computed(() => Math.max(0.01, Math.ceil(Math.max(0, ...values.value.map(Math.abs)) * 100) / 100));
const x = offset => 64 + (offset + 5) * 28;
const y = value => 126 - value / limit.value * 96;
function path(asset) {
  let command = "M";
  return props.days.map(day => {
    const change = day.changes[asset];
    if (change === null) { command = "M"; return ""; }
    const point = `${command}${x(day.offset)},${y(change)}`;
    command = "L";
    return point;
  }).join(" ");
}
</script>

<template>
  <figure>
    <figcaption>决议前后累计涨跌走势</figcaption>
    <p>以决议前一交易日收盘为 0%，横轴为相对决议日的交易日。缺少报价时折线断开。</p>
    <div class="legend">
      <span v-for="(asset, i) in assets" :key="asset.symbol">
        <i :style="{ background: colors[i] }"></i>{{ asset.name }}
        <template v-if="!days.some(day => day.changes[i] !== null)">（无数据）</template>
      </span>
    </div>
    <p v-if="!values.length" role="status">暂无可对齐的区间行情。</p>
    <div v-else class="plot">
      <svg viewBox="0 0 798 254" role="img" aria-label="四类资产决议前5个至后20个交易日累计涨跌折线图">
        <g v-for="tick in [-limit, 0, limit]" :key="tick">
          <line x1="64" x2="764" :y1="y(tick)" :y2="y(tick)" />
          <text x="54" :y="y(tick) + 4" text-anchor="end">{{ (tick * 100).toFixed(0) }}%</text>
        </g>
        <line :x1="x(0)" :x2="x(0)" y1="18" y2="222" class="decision" />
        <text v-for="tick in [-5, 0, 5, 10, 15, 20]" :key="tick" :x="x(tick)" y="246" text-anchor="middle">
          {{ tick === 0 ? "决议日" : `${tick > 0 ? "+" : ""}${tick}日` }}
        </text>
        <g v-for="(asset, i) in assets" :key="asset.symbol">
          <path :d="path(i)" :stroke="colors[i]" fill="none" stroke-width="2" />
          <template v-for="day in days" :key="day.date">
            <circle v-if="day.changes[i] !== null" :cx="x(day.offset)" :cy="y(day.changes[i])" r="2.5" :fill="colors[i]">
              <title>{{ asset.name }} · {{ day.date }} · {{ percentText(day.changes[i]) }}</title>
            </circle>
          </template>
        </g>
      </svg>
    </div>
  </figure>
</template>

<style scoped>
figure { margin: 24px 0 0; border-top: 1px solid var(--border); padding-top: 16px; }
figcaption { font-size: 15px; font-weight: 600; }
p, text { color: var(--muted); }
.legend { display: flex; flex-wrap: wrap; gap: 6px 16px; }
i { display: inline-block; width: 14px; height: 3px; margin-right: 5px; vertical-align: middle; }
.plot { overflow-x: auto; }
svg { display: block; width: 100%; min-width: 500px; max-height: 340px; }
line { stroke: var(--border); }
.decision { stroke: var(--muted); stroke-dasharray: 4 4; }
text { fill: currentColor; font-size: 12px; }
</style>
