<script setup>
import { computed } from "vue";
import { impactWindows } from "../fedImpact";
import { percentText } from "../format";

const props = defineProps({ rows: { type: Array, required: true } });
const limit = computed(() => Math.max(
  0, ...props.rows.flatMap(row => row.values.map(v => Math.abs(v?.change ?? 0))),
));
</script>

<template>
  <p>以中线为 0%，向右为上涨，向左为下跌；四张图使用相同刻度。</p>
  <div class="charts">
    <figure v-for="(w, i) in impactWindows" :key="w.label">
      <figcaption>{{ w.label }}</figcaption>
      <div v-for="row in rows" :key="row.symbol" class="asset">
        <div class="label">
          <strong>{{ row.name }}</strong>
          <span>{{ row.error ? "行情不可用" : percentText(row.values[i]?.change) }}</span>
        </div>
        <div v-if="row.values[i] && !row.error" class="track" aria-hidden="true">
          <span class="bar" :class="{ down: row.values[i].change < 0 }"
            :style="{ width: `${limit ? 50 * Math.abs(row.values[i].change) / limit : 0}%` }"></span>
        </div>
        <small>{{ row.error || (row.values[i] ? `${row.values[i].start} → ${row.values[i].end}` : "缺少区间行情") }}</small>
      </div>
    </figure>
  </div>
</template>

<style scoped>
.charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; }
figure { margin: 0; padding: 14px; border: 1px solid var(--border); border-radius: 6px; }
figcaption { font-size: 14px; font-weight: 600; }
.asset { margin-top: 14px; font-variant-numeric: tabular-nums; }
.label { display: flex; justify-content: space-between; gap: 8px; }
.track { position: relative; margin: 4px 0; height: 12px; background: var(--bg); }
.track::after { content: ''; position: absolute; inset: 0 auto 0 50%; border-left: 1px solid var(--muted); }
.bar { position: absolute; left: 50%; top: 2px; bottom: 2px; background: var(--green); }
.bar.down { left: auto; right: 50%; background: var(--red); }
p, small { color: var(--muted); }
</style>
