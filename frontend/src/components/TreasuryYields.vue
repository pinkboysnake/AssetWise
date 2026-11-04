<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { LineSeries, createChart } from "lightweight-charts";
import { fetchTreasury } from "../api/stockService";
import { DEFAULT_THEME, themePalette } from "../theme";

const props = defineProps({ theme: { type: String, default: DEFAULT_THEME } });

const periods = [
  { value: 1, label: "1年" },
  { value: 3, label: "3年" },
  { value: 5, label: "5年" },
  { value: 10, label: "10年" },
];
const COLORS = computed(() => {
  const palette = themePalette(props.theme);
  return {
    DGS1MO: palette.green,
    DGS3MO: palette["chart-blue"],
    DGS6MO: palette["chart-violet"],
    DGS1: palette["chart-gold"],
    DGS2: palette.red,
    DGS10: palette.muted,
  };
});

const root = ref(null);
const historyEl = ref(null);
const spreadEl = ref(null);
const loading = ref(true);
const error = ref("");
const years = ref(1);
const tenors = ref([]);
const series = ref({});
const hidden = ref(new Set());
let historyChart;
let spreadChart;
let historyLines = {};
let disposed = false;

const labelOf = (id) =>
  tenors.value.find((item) => item.id === id)?.label || id;
const fixed = (value) => (Number.isFinite(value) ? value.toFixed(2) : "—");

const last = (id) => series.value[id]?.at(-1);
const cards = computed(() =>
  tenors.value.map((tenor) => {
    const rows = series.value[tenor.id] || [];
    const now = rows.at(-1);
    const before = rows.at(-2);
    const change = now && before ? (now.value - before.value) * 100 : null;
    return { ...tenor, value: now?.value, date: now?.date, change };
  }),
);
const latestDate = computed(
  () =>
    cards.value
      .map((item) => item.date)
      .filter(Boolean)
      .sort()
      .at(-1) || "",
);

function valueAt(id, target) {
  const rows = series.value[id] || [];
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].date <= target) return rows[i].value;
  }
  return null;
}
function shiftDate(date, months) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
}

// 收益率曲线：横轴为期限，对比当前、1个月前、1年前
const curveIds = computed(() => tenors.value.map((item) => item.id));
const curves = computed(() => {
  if (!latestDate.value) return [];
  const defs = [
    {
      name: "最新",
      date: latestDate.value,
      color: "var(--accent)",
      width: 2.4,
    },
    {
      name: "1个月前",
      date: shiftDate(latestDate.value, 1),
      color: themePalette(props.theme)["chart-gold"],
      width: 1.6,
    },
    {
      name: "1年前",
      date: shiftDate(latestDate.value, 12),
      color: themePalette(props.theme)["chart-violet"],
      width: 1.6,
    },
  ];
  return defs.map((def) => ({
    ...def,
    values: curveIds.value.map((id) => valueAt(id, def.date)),
  }));
});
const CW = 520;
const CH = 220;
const PAD = { left: 38, right: 14, top: 14, bottom: 26 };
const curveRange = computed(() => {
  const all = curves.value.flatMap((c) => c.values).filter(Number.isFinite);
  if (!all.length) return { min: 0, max: 1 };
  const min = Math.floor((Math.min(...all) - 0.1) * 5) / 5;
  const max = Math.ceil((Math.max(...all) + 0.1) * 5) / 5;
  return { min, max: max === min ? min + 1 : max };
});
const xOf = (index) =>
  PAD.left +
  (index / Math.max(curveIds.value.length - 1, 1)) *
    (CW - PAD.left - PAD.right);
const yOf = (value) => {
  const { min, max } = curveRange.value;
  return (
    PAD.top + (1 - (value - min) / (max - min)) * (CH - PAD.top - PAD.bottom)
  );
};
const curvePaths = computed(() =>
  curves.value.map((curve) => ({
    ...curve,
    path: curve.values
      .map((value, i) =>
        Number.isFinite(value) ? `${xOf(i)},${yOf(value)}` : null,
      )
      .filter(Boolean)
      .join(" "),
    points: curve.values
      .map((value, i) =>
        Number.isFinite(value) ? { x: xOf(i), y: yOf(value) } : null,
      )
      .filter(Boolean),
  })),
);
const gridTicks = computed(() => {
  const { min, max } = curveRange.value;
  const count = 4;
  return Array.from({ length: count + 1 }, (_, i) => {
    const value = min + ((max - min) * i) / count;
    return { value, y: yOf(value) };
  });
});

const spread = computed(() => {
  const ten = series.value.DGS10 || [];
  const lookup = (id) =>
    new Map((series.value[id] || []).map((r) => [r.date, r.value]));
  const two = lookup("DGS2");
  const three = lookup("DGS3MO");
  const build = (other) =>
    ten
      .filter((row) => other.has(row.date))
      .map((row) => ({
        time: row.date,
        value: +(row.value - other.get(row.date)).toFixed(3),
      }));
  return { s2: build(two), s3m: build(three) };
});
const spreadNow = computed(() => ({
  s2: spread.value.s2.at(-1)?.value,
  s3m: spread.value.s3m.at(-1)?.value,
}));

const cutoff = () => {
  const d = new Date();
  d.setFullYear(d.getFullYear() - years.value);
  return d.toISOString().slice(0, 10);
};

function themeColors() {
  const style = getComputedStyle(root.value);
  const get = (name, fallback) =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    text: get("--muted", "#9aa4b2"),
    grid: get("--chart-grid", "#2a3140"),
  };
}
function chartOptions(colors) {
  return {
    autoSize: true,
    layout: { background: { color: "transparent" }, textColor: colors.text },
    grid: {
      vertLines: { color: colors.grid },
      horzLines: { color: colors.grid },
    },
    rightPriceScale: { borderColor: colors.grid },
    timeScale: { borderColor: colors.grid },
    localization: { priceFormatter: (value) => `${value.toFixed(2)}%` },
  };
}

function drawCharts() {
  if (!historyEl.value || !tenors.value.length) return;
  const colors = themeColors();
  historyChart?.remove();
  spreadChart?.remove();
  const from = cutoff();
  historyChart = createChart(historyEl.value, chartOptions(colors));
  historyLines = {};
  for (const tenor of tenors.value) {
    const line = historyChart.addSeries(LineSeries, {
      color: COLORS.value[tenor.id],
      lineWidth: tenor.id === "DGS10" ? 1 : 2,
      lineStyle: tenor.id === "DGS10" ? 2 : 0,
      priceLineVisible: false,
      lastValueVisible: false,
      visible: !hidden.value.has(tenor.id),
    });
    line.setData(
      (series.value[tenor.id] || [])
        .filter((row) => row.date >= from)
        .map((row) => ({ time: row.date, value: row.value })),
    );
    historyLines[tenor.id] = line;
  }
  historyChart.timeScale().fitContent();

  spreadChart = createChart(spreadEl.value, chartOptions(colors));
  const add = (data, color) => {
    const line = spreadChart.addSeries(LineSeries, {
      color,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    line.setData(data.filter((row) => row.time >= from));
    return line;
  };
  const twos = add(spread.value.s2, COLORS.value.DGS2);
  add(spread.value.s3m, COLORS.value.DGS3MO);
  twos.createPriceLine({
    price: 0,
    color: colors.text,
    lineWidth: 1,
    lineStyle: 2,
    axisLabelVisible: false,
  });
  spreadChart.timeScale().fitContent();
}

function toggle(id) {
  const next = new Set(hidden.value);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  hidden.value = next;
  historyLines[id]?.applyOptions({ visible: !next.has(id) });
}

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const result = await fetchTreasury();
    if (disposed) return;
    tenors.value = result.tenors;
    series.value = result.series;
    loading.value = false;
    await nextTick();
    drawCharts();
  } catch (failure) {
    if (disposed) return;
    error.value = failure.message;
    loading.value = false;
  }
}

watch(years, () => nextTick(drawCharts));
watch(
  () => props.theme,
  () => nextTick(drawCharts),
);
onMounted(load);
onBeforeUnmount(() => {
  disposed = true;
  historyChart?.remove();
  spreadChart?.remove();
});
</script>

<template>
  <section ref="root" class="ty-view">
    <div class="ty-heading">
      <h2>美债收益率</h2>
      <span>
        来源：美国财政部 CMT 收益率（FRED），单位 %
        <template v-if="latestDate"> · 最新 {{ latestDate }}</template>
      </span>
      <div class="ty-actions">
        <div class="ty-periods" role="group" aria-label="历史范围">
          <button
            v-for="item in periods"
            :key="item.value"
            :class="{ selected: years === item.value }"
            :aria-pressed="years === item.value"
            @click="years = item.value"
          >
            {{ item.label }}
          </button>
        </div>
        <button class="ty-button" :disabled="loading" @click="load">
          刷新
        </button>
      </div>
    </div>

    <p v-if="error" class="ty-message" role="alert">{{ error }}</p>
    <div v-if="loading && !tenors.length" class="ty-empty">
      正在读取美债收益率…
    </div>

    <template v-if="tenors.length">
      <div class="ty-cards">
        <div v-for="card in cards" :key="card.id" class="ty-card">
          <span
            ><i :style="{ background: COLORS[card.id] }"></i
            >{{ card.label }}</span
          >
          <strong>{{ fixed(card.value) }}%</strong>
          <small
            :class="card.change > 0 ? 'up' : card.change < 0 ? 'down' : ''"
          >
            {{
              Number.isFinite(card.change)
                ? `${card.change > 0 ? "+" : ""}${card.change.toFixed(0)} bp`
                : "—"
            }}
          </small>
        </div>
      </div>

      <div class="ty-grid">
        <div class="ty-panel">
          <h3>收益率曲线</h3>
          <svg
            :viewBox="`0 0 ${CW} ${CH}`"
            class="ty-curve"
            role="img"
            aria-label="美债收益率曲线"
          >
            <g v-for="tick in gridTicks" :key="tick.value">
              <line
                :x1="PAD.left"
                :x2="CW - PAD.right"
                :y1="tick.y"
                :y2="tick.y"
                class="ty-grid-line"
              />
              <text
                :x="PAD.left - 6"
                :y="tick.y + 3"
                class="ty-axis"
                text-anchor="end"
              >
                {{ tick.value.toFixed(1) }}
              </text>
            </g>
            <text
              v-for="(id, i) in curveIds"
              :key="id"
              :x="xOf(i)"
              :y="CH - 8"
              class="ty-axis"
              text-anchor="middle"
            >
              {{ labelOf(id) }}
            </text>
            <g v-for="curve in curvePaths" :key="curve.name">
              <polyline
                :points="curve.path"
                fill="none"
                :stroke="curve.color"
                :stroke-width="curve.width"
                stroke-linejoin="round"
              />
              <circle
                v-for="(p, i) in curve.points"
                :key="i"
                :cx="p.x"
                :cy="p.y"
                r="2.6"
                :fill="curve.color"
              />
            </g>
          </svg>
          <ul class="ty-legend">
            <li v-for="curve in curves" :key="curve.name">
              <i :style="{ background: curve.color }"></i>{{ curve.name }}
              <small>{{ curve.date }}</small>
            </li>
          </ul>
        </div>

        <div class="ty-panel">
          <h3>
            历史走势
            <small>点击图例显示 / 隐藏</small>
          </h3>
          <div ref="historyEl" class="ty-chart"></div>
          <ul class="ty-legend">
            <li
              v-for="tenor in tenors"
              :key="tenor.id"
              :class="{ off: hidden.has(tenor.id) }"
              @click="toggle(tenor.id)"
            >
              <i :style="{ background: COLORS[tenor.id] }"></i>{{ tenor.label }}
            </li>
          </ul>
        </div>

        <div class="ty-panel ty-wide">
          <h3>
            期限利差（10年 减 短端）
            <small>
              10Y-2Y {{ fixed(spreadNow.s2) }}% · 10Y-3M
              {{ fixed(spreadNow.s3m) }}%， 低于 0 为倒挂
            </small>
          </h3>
          <div ref="spreadEl" class="ty-chart"></div>
          <ul class="ty-legend">
            <li><i :style="{ background: COLORS.DGS2 }"></i>10Y-2Y</li>
            <li><i :style="{ background: COLORS.DGS3MO }"></i>10Y-3M</li>
          </ul>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.ty-view {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 24px 28px;
  background: var(--bg);
  color: var(--text);
}
.ty-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
}
.ty-heading h2 {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
}
.ty-heading > span {
  color: var(--muted);
  font-size: 11px;
}
.ty-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
  align-items: center;
}
.ty-periods {
  display: flex;
  gap: 4px;
}
.ty-periods button,
.ty-button {
  padding: 5px 12px;
  font-size: 11px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.ty-periods button.selected {
  color: #fff;
  background: var(--accent);
  border-color: var(--accent);
}
.ty-button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.ty-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.ty-message {
  margin: 0 0 10px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--red);
  background: var(--surface);
  border: 1px solid var(--red);
  border-radius: 4px;
}
.ty-empty {
  padding: 40px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}
.ty-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.ty-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 10px 12px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
}
.ty-card span {
  color: var(--muted);
  font-size: 11px;
  display: flex;
  align-items: center;
  gap: 6px;
}
.ty-card strong {
  font-size: 18px;
  font-weight: 600;
}
.ty-card small {
  font-size: 11px;
  color: var(--muted);
}
.ty-card small.up {
  color: var(--green);
}
.ty-card small.down {
  color: var(--red);
}
.ty-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.ty-panel {
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  min-width: 0;
}
.ty-wide {
  grid-column: 1 / -1;
}
.ty-panel h3 {
  margin: 0 0 8px;
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: baseline;
  gap: 10px;
}
.ty-panel h3 small {
  color: var(--muted);
  font-weight: 400;
  font-size: 11px;
}
.ty-chart {
  height: 260px;
}
.ty-curve {
  width: 100%;
  height: 260px;
}
.ty-grid-line {
  stroke: var(--border);
  stroke-width: 1;
}
.ty-axis {
  fill: var(--muted);
  font-size: 10px;
}
.ty-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  font-size: 11px;
  color: var(--text);
}
.ty-legend li {
  display: flex;
  align-items: center;
  gap: 6px;
}
.ty-legend li[class] {
  cursor: pointer;
}
.ty-legend li.off {
  opacity: 0.4;
}
.ty-legend small {
  color: var(--muted);
}
.ty-legend i,
.ty-card i {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}
@media (max-width: 900px) {
  .ty-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
