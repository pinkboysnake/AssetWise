<script setup>
import { computed, onMounted, ref, toRaw, watch } from "vue";
import { fetchStrategies, saveStrategies } from "../api/stockService";
import {
  FEE_RATE,
  backtestable,
  buildStrategies,
  referenceSymbols,
} from "../strategies";
import { loadReferenceRows, referenceRows } from "../referenceStore";
import { barTime, compact, number, price } from "../format";
import { legendOffset } from "../chartLayout";
import CandleChart from "./CandleChart.vue";
import { describeStrategy } from "../strategyDescriptions";

const props = defineProps({
  symbol: { type: String, required: true },
  period: { type: String, required: true },
  label: { type: String, required: true },
  rows: { type: Array, required: true },
  strategyRows: { type: Array, required: true },
  bars: { type: Array, default: () => [] },
  interval: { type: String, default: "D" },
  theme: { type: String, default: undefined },
  showAverage: Boolean,
  showVolume: Boolean,
  showMacd: Boolean,
  showRsi: Boolean,
  showKdj: Boolean,
  showDmi: Boolean,
  averagePeriods: { type: Array, default: () => [20, 60, 120] },
  macdParams: { type: Array, default: () => [12, 26, 9] },
  rsiPeriod: { type: Number, default: 14 },
  kdjParams: { type: Array, default: () => [9, 3, 3] },
  dmiPeriod: { type: Number, default: 14 },
  macd: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  error: { type: String, default: "" },
  intervalName: { type: String, default: "" },
  activeName: { type: String, default: "" },
});
const emit = defineEmits(["select", "describe"]);

const WINDOW_DAYS = {
  "1mo": 31,
  "3mo": 93,
  "6mo": 186,
  "1y": 366,
  "3y": 1096,
  "5y": 1830,
  "10y": 3660,
  "15y": 5490,
  "20y": 7320,
  "25y": 9150,
  "30y": 10980,
};
const feeText = `${(FEE_RATE * 100).toFixed(1)}%`;

watch(
  () => props.symbol,
  (value) => loadReferenceRows(referenceSymbols(value)),
  { immediate: true },
);

// 行情数组只整体替换、不原地修改，取原始数组避免回测循环走响应式代理
const series = computed(() =>
  toRaw(props.strategyRows.length ? props.strategyRows : props.rows),
);
const windowStart = computed(() => {
  const today = new Date();
  const start = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  start.setUTCDate(start.getUTCDate() - (WINDOW_DAYS[props.period] || 366));
  return start.toISOString().slice(0, 10);
});
const strategies = computed(() =>
  buildStrategies({
    series: series.value,
    windowStart: windowStart.value,
    symbol: props.symbol,
    label: props.label,
    reference: referenceRows,
  }),
);
const unsupported = computed(
  () => series.value.length >= 60 && !backtestable(series.value),
);
const referenceMissing = computed(() =>
  referenceSymbols(props.symbol).some((code) => !referenceRows[code]?.length),
);

const strategyGroup = ref("");
const groupOptions = computed(() => {
  const counts = new Map();
  for (const item of strategies.value) {
    counts.set(item.group, (counts.get(item.group) || 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ name, count }));
});
const SORT_KEYS = { annualized: "年化收益", return: "总收益" };
const SORT_KEY = "assetwise.strategySort";
function readLocal(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
const initialSort = readLocal(SORT_KEY);
const sortBy = ref(SORT_KEYS[initialSort] ? initialSort : "annualized");
watch(sortBy, (value) => {
  try {
    localStorage.setItem(SORT_KEY, value);
  } catch {}
});
// 主键缺失（如不足 3 个月无法年化）的排在后面，再按另一口径排
const ranked = computed(() => {
  const primary = sortBy.value;
  const secondary = primary === "annualized" ? "return" : "annualized";
  return strategies.value
    .filter(
      (item) => !strategyGroup.value || item.group === strategyGroup.value,
    )
    .sort(
      (left, right) =>
        (right[primary] ?? -Infinity) - (left[primary] ?? -Infinity) ||
        (right[secondary] ?? -Infinity) - (left[secondary] ?? -Infinity),
    );
});
// 按名称从最新回测结果里取，切换范围或标的后标记自动更新；未选时显示排名第一的策略
const selected = computed(() => {
  const charted = strategies.value.filter(
    (item) => item.latest?.type !== "info",
  );
  return (
    charted.find((item) => item.name === props.activeName) ||
    ranked.value.find((item) => item.latest?.type !== "info") ||
    charted[0] ||
    null
  );
});
const activeDescription = computed(() =>
  props.loading || props.error || unsupported.value || !selected.value
    ? null
    : describeStrategy(selected.value),
);
watch(activeDescription, (value) => emit("describe", value), {
  immediate: true,
});

const ACTION_TEXT = {
  buy: "买入",
  sell: "卖出",
  short: "开空",
  cover: "回补",
  stop: "停止定投",
};
const hoverTime = ref("");
const AVERAGE_SLOT_COLORS = [
  "var(--chart-gold)",
  "var(--chart-blue)",
  "var(--chart-violet)",
];
const indicatorIndex = computed(() => {
  const index = props.bars.findIndex((bar) => bar.date === hoverTime.value);
  return index >= 0 ? index : props.bars.length - 1;
});
const averageValues = computed(() => {
  const index = indicatorIndex.value;
  const seen = new Set();
  return props.averagePeriods
    .map((period, slot) => ({
      period,
      color: AVERAGE_SLOT_COLORS[slot] || "var(--muted)",
    }))
    .filter(
      ({ period }) =>
        Number.isInteger(period) && period > 0 && !seen.has(period) && seen.add(period),
    )
    .map(({ period, color }) => {
      if (index + 1 < period) return { period, color, value: null };
      let sum = 0;
      for (let at = index - period + 1; at <= index; at += 1)
        sum += props.bars[at].close;
      return { period, color, value: sum / period };
    });
});
const macdValue = computed(() => {
  const data = props.macd;
  const index = indicatorIndex.value;
  if (!data || index < 0 || index >= data.dif.length) return null;
  return { dif: data.dif[index], dea: data.dea[index], hist: data.hist[index] };
});

const CHART_HEIGHT_KEY = "assetwise.strategyChartHeight";
const MIN_CHART_HEIGHT = 160;
const plotArea = ref(null);
const storedChartHeight = readLocal(CHART_HEIGHT_KEY);
// "0" persists the collapsed state; no value means the CSS default height.
const chartCollapsed = ref(storedChartHeight === "0");
const chartHeight = ref(Number(storedChartHeight) || 0);
let chartDrag = null;
function chartHeightLimit() {
  const view = plotArea.value?.closest(".strategy-view");
  return Math.max(
    MIN_CHART_HEIGHT,
    Math.floor((view?.clientHeight || 0) * 0.85),
  );
}
function setChartHeight(value, max = chartHeightLimit()) {
  chartCollapsed.value = value < MIN_CHART_HEIGHT / 2;
  if (chartCollapsed.value) return;
  chartHeight.value = Math.round(
    Math.min(Math.max(value, MIN_CHART_HEIGHT), max),
  );
}
function saveChartHeight() {
  try {
    if (!chartCollapsed.value && !chartHeight.value) {
      localStorage.removeItem(CHART_HEIGHT_KEY);
      return;
    }
    localStorage.setItem(
      CHART_HEIGHT_KEY,
      chartCollapsed.value ? "0" : String(chartHeight.value),
    );
  } catch {}
}
function toggleChart() {
  chartDrag = null;
  chartCollapsed.value = !chartCollapsed.value;
  saveChartHeight();
}
function startChartResize(event) {
  if (event.button !== 0 || !plotArea.value) return;
  chartDrag = {
    y: event.clientY,
    height: chartCollapsed.value ? 0 : plotArea.value.offsetHeight,
    max: chartHeightLimit(),
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function moveChartResize(event) {
  if (!chartDrag) return;
  setChartHeight(chartDrag.height + event.clientY - chartDrag.y, chartDrag.max);
}
function endChartResize() {
  if (!chartDrag) return;
  chartDrag = null;
  saveChartHeight();
}
function resetChartResize() {
  chartDrag = null;
  chartCollapsed.value = false;
  chartHeight.value = 0;
  try {
    localStorage.removeItem(CHART_HEIGHT_KEY);
  } catch {}
}
function keyChartResize(event) {
  if (event.key === "Home") {
    event.preventDefault();
    resetChartResize();
    return;
  }
  if (!["ArrowUp", "ArrowDown"].includes(event.key) || !plotArea.value) return;
  event.preventDefault();
  const height = chartCollapsed.value ? 0 : plotArea.value.offsetHeight;
  if (event.key === "ArrowDown")
    setChartHeight(Math.max(height + 16, MIN_CHART_HEIGHT));
  else setChartHeight(height > MIN_CHART_HEIGHT ? height - 16 : 0);
  saveChartHeight();
}
const hoveredTrades = computed(() => {
  if (!selected.value || !hoverTime.value) return [];
  return [
    ...selected.value.buys.map((point) => ({ ...point, side: "buy" })),
    ...(selected.value.sells || []).map((point) => ({
      ...point,
      side: "sell",
    })),
  ]
    .filter((point) => barTime(point.date, props.interval) === hoverTime.value)
    .sort((left, right) => left.date.localeCompare(right.date));
});

const saveState = ref({ busy: false, text: "", error: false });
const savedStrategies = ref([]);
let savedRequestId = 0;

async function loadSaved() {
  const current = ++savedRequestId;
  try {
    const response = await fetchStrategies(props.symbol, props.period);
    if (current === savedRequestId) {
      savedStrategies.value = Array.isArray(response?.data) ? response.data : [];
    }
  } catch {
    if (current === savedRequestId) savedStrategies.value = [];
  }
}

onMounted(() => {
  loadSaved();
  watch(() => [props.symbol, props.period], loadSaved);
});

const savedSummary = computed(() => {
  if (!savedStrategies.value.length) return "";
  const latest = savedStrategies.value
    .map((item) => item.updated_at || "")
    .sort()
    .at(-1);
  return `已存档 ${savedStrategies.value.length} 个${latest ? ` (${latest.slice(0, 16)})` : ""}`;
});

async function save() {
  const state = saveState.value;
  if (state.busy || !strategies.value.length) return;
  state.busy = true;
  state.text = "";
  try {
    const response = await saveStrategies({
      symbol: props.symbol,
      period: props.period,
      strategies: strategies.value.map((item) => ({
        name: item.name,
        description: item.tag,
        total_return: item.return,
        profit: item.profit,
        latest_type: item.latest?.type,
        latest_text: item.latest?.text,
        buys: item.buys,
        sells: item.sells || [],
        stats: item.stats.map(({ label, value }) => ({ label, value })),
      })),
    });
    state.error = false;
    state.text = response.message || "已保存";
    await loadSaved();
  } catch (failure) {
    state.error = true;
    state.text = failure.message;
  } finally {
    state.busy = false;
  }
}
</script>

<template>
  <div class="strategy-view">
    <div class="strategy-heading">
      <h2>交易策略</h2>
      <select
        v-model="strategyGroup"
        class="strategy-filter"
        aria-label="策略类型"
      >
        <option value="">全部类型 ({{ strategies.length }})</option>
        <option
          v-for="group in groupOptions"
          :key="group.name"
          :value="group.name"
        >
          {{ group.name }} ({{ group.count }})
        </option>
      </select>
      <select v-model="sortBy" class="strategy-filter" aria-label="排序方式">
        <option v-for="(text, key) in SORT_KEYS" :key="key" :value="key">
          按{{ text }}排序
        </option>
      </select>
      <span
        ><span class="strategy-count" role="status"
          >共 {{ strategies.length }} 个策略<template v-if="strategyGroup">
            · 当前显示 {{ ranked.length }} 个</template
          ></span
        >
        · 基于 {{ rows.length }} 个交易日 · {{ intervalName }} · 按{{
          SORT_KEYS[sortBy]
        }}排序 · 仅用于研究，非投资建议</span
      >
      <span v-if="savedSummary && !saveState.text" role="status">{{
        savedSummary
      }}</span>
      <span
        v-if="saveState.text"
        :class="saveState.error ? 'negative' : 'positive'"
        role="status"
        >{{ saveState.text }}</span
      >
      <button
        class="strategy-save"
        :disabled="saveState.busy || loading || !strategies.length"
        @click="save"
      >
        {{ saveState.busy ? "保存中…" : "保存到数据库" }}
      </button>
    </div>
    <div v-if="loading || error" class="table-message" role="status">
      {{ loading ? "正在加载行情…" : error }}
    </div>
    <div v-else-if="unsupported" class="table-message" role="status">
      该标的含零或负值（如收益率指数），不能按价格回测
    </div>
    <div v-else-if="!strategies.length" class="table-message" role="status">
      数据不足，无法计算策略指标（至少需要 60 个交易日）
    </div>
    <template v-else>
      <p v-if="referenceMissing" class="strategy-note">
        参考指数或汇率数据未就绪（加载中或失败），配对、轮动、双动量与因子策略暂缺
      </p>
      <section
        v-if="selected"
        class="strategy-chart"
        :class="{ collapsed: chartCollapsed }"
        :aria-label="`${selected.name} 买卖点图表`"
      >
        <div class="strategy-chart-toolbar">
          <span>买卖点图表</span>
          <button
            type="button"
            class="strategy-chart-toggle"
            :aria-expanded="!chartCollapsed"
            aria-controls="strategy-trade-plot"
            @click="toggleChart"
          >
            {{ chartCollapsed ? "展开图表" : "收起图表" }}
          </button>
        </div>
        <div
          id="strategy-trade-plot"
          ref="plotArea"
          class="plot-area"
          :aria-hidden="chartCollapsed"
          :style="
            !chartCollapsed && chartHeight
              ? { height: `${chartHeight}px` }
              : undefined
          "
        >
          <CandleChart
            :bars="bars"
            :interval="interval"
            :theme="theme"
            :show-average="showAverage"
            :average-periods="averagePeriods"
            :show-volume="showVolume"
            :show-macd="showMacd"
            :macd="macd"
            :show-rsi="showRsi"
            :show-kdj="showKdj"
            :show-dmi="showDmi"
            :rsi-period="rsiPeriod"
            :kdj-params="kdjParams"
            :dmi-period="dmiPeriod"
            :rsi-rows="series"
            :buy-markers="selected.buys"
            :sell-markers="selected.sells || []"
            :zone-bands="selected.bands || []"
            @hover="hoverTime = $event?.date || ''"
          />
          <div class="strategy-trade-readout" role="status">
            <span v-if="showAverage && bars.length" class="strategy-averages"
              ><span
                v-for="item in averageValues"
                :key="item.period"
                :style="{ color: item.color }"
                >MA{{ item.period }} <b>{{ number(item.value) }}</b></span
              ></span
            >
            <template v-if="hoveredTrades.length">
              <span
                v-for="(trade, index) in hoveredTrades.slice(0, 6)"
                :key="index"
                :class="trade.side"
                >{{ trade.date }}
                {{ ACTION_TEXT[trade.action || trade.side] }}
                {{ price(trade.price)
                }}<template v-if="trade.amount">
                  · 金额 {{ number(trade.amount, 0) }}</template
                ></span
              >
              <span v-if="hoveredTrades.length > 6"
                >… 本根共 {{ hoveredTrades.length }} 笔</span
              >
            </template>
            <template v-else
              >b 在 K 线下方 · s 在 K 线上方 · 悬停查看实际成交价</template
            >
          </div>
          <div
            v-if="showVolume && bars.length"
            class="volume-legend"
            :style="legendOffset(18, showRsi, showKdj, showDmi)"
          >
            成交量 <b>{{ compact(bars[indicatorIndex]?.volume) }}</b>
          </div>
          <div
            v-if="showMacd && macdValue"
            class="macd-legend"
            :style="legendOffset(2, showRsi, showKdj, showDmi)"
          >
            MACD({{ macdParams.join(",") }})
            <b>DIF {{ number(macdValue.dif, 3) }}</b>
            <b>DEA {{ number(macdValue.dea, 3) }}</b>
            <b :class="macdValue.hist >= 0 ? 'positive' : 'negative'">
              {{ number(macdValue.hist, 3) }}</b
            >
          </div>
          <div class="strategy-markers-legend">
            <span class="marker-arrow">▲</span>
            {{ selected.name }}
            {{
              selected.buys.some((point) => point.action === "cover")
                ? "买入 / 回补"
                : "买入点"
            }}
            <template
              v-if="
                (selected.sells || []).some((point) => point.action !== 'stop')
              "
            >
              <span class="marker-arrow sell">▼</span
              >{{
                selected.sells.some((point) => point.action === "short")
                  ? "卖出 / 开空"
                  : "卖出 / 减仓"
              }}
            </template>
            <template
              v-if="
                (selected.sells || []).some((point) => point.action === 'stop')
              "
            >
              <span class="marker-arrow sell">&#9632;</span>停止定投（未卖出）
            </template>
            <template v-if="selected.latestMult != null">
              <span class="legend-sep">·</span>
              <span class="zone-dot bottom"></span>底部线
              <span class="zone-dot top"></span>顶部线
              <span class="zone-status" :class="`zone-${selected.latestZone}`"
                >{{ selected.latestMult.toFixed(2) }} 倍 ·
                {{
                  {
                    bottom: "底部区·便宜",
                    top: "顶部区·贵",
                    middle: "中间区",
                  }[selected.latestZone] || selected.latestZone
                }}</span
              >
            </template>
          </div>
        </div>
        <div
          class="strategy-chart-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整策略图表高度"
          :aria-valuenow="chartCollapsed ? 0 : chartHeight || undefined"
          aria-valuemin="0"
          tabindex="0"
          title="上下拖动调整图表高度，拖到顶部收起，双击恢复默认"
          @pointerdown="startChartResize"
          @pointermove="moveChartResize"
          @pointerup="endChartResize"
          @pointercancel="endChartResize"
          @lostpointercapture="endChartResize"
          @dblclick="resetChartResize"
          @keydown="keyChartResize"
        >
          <span v-if="chartCollapsed"
            >{{ selected.name }} 买卖点图表已收起 · 向下拖动或双击展开</span
          >
        </div>
      </section>
      <div v-if="!ranked.length" class="table-message" role="status">
        该类型暂无可用策略
      </div>
      <div class="strategy-grid">
        <section
          v-for="item in ranked"
          :key="item.name"
          class="strategy-card"
          :class="{ 'strategy-card-active': selected?.name === item.name }"
        >
          <header>
            <h3>{{ item.name }}</h3>
            <span class="strategy-group-badge">{{ item.group }}</span>
            <span class="strategy-tag">{{ item.tag }}</span>
            <strong
              :class="
                item.latest.type === 'buy'
                  ? 'positive'
                  : item.latest.type === 'sell'
                    ? 'negative'
                    : ''
              "
              >{{ item.latest.text }}</strong
            >
          </header>
          <dl class="strategy-stats">
            <div v-for="stat in item.stats" :key="stat.label">
              <dt>{{ stat.label }}</dt>
              <dd :class="stat.className">{{ stat.value }}</dd>
            </div>
          </dl>
          <div v-if="item.rows.length" class="strategy-signals">
            <div
              v-for="row in item.rows"
              :key="`${row.left}-${row.center}`"
              class="signal-row"
            >
              <span>{{ row.left }}</span
              ><b :class="row.centerClass">{{ row.center }}</b
              ><span :class="row.rightClass">{{ row.right }}</span>
            </div>
          </div>
          <footer class="strategy-card-hint">
            <template v-if="item.latest.type === 'info'"
              >配置预设，暂无组合回测和买卖标记</template
            >
            <button
              v-else
              type="button"
              class="strategy-open"
              :aria-pressed="selected?.name === item.name"
              @click="emit('select', item.name)"
            >
              {{
                selected?.name === item.name
                  ? "上方图表显示中"
                  : "在上方图表显示买卖点 ↑"
              }}
            </button>
          </footer>
        </section>
      </div>
      <p class="strategy-note">
        回测口径：按收盘价成交，每笔买卖收
        {{ feeText }} 手续费，不计滑点；资金类策略以 1
        万元起始，空仓现金按美债13周收益率计息；海外指数换算为美元比较。年化收益为资金加权（XIRR），持有不足
        3
        个月不计算；夏普比率以同期美债13周收益率为无风险利率。参数未经优化，历史结果不代表未来。
        价值、质量等基本面因子，以及事件驱动、套利、做市与高频策略需要财报、事件或盘口数据，当前数据源无法回测。
      </p>
    </template>
  </div>
</template>
