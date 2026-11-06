<script setup>
import { computed, ref, toRaw, watch } from "vue";
import { saveStrategies } from "../api/stockService";
import {
  FEE_RATE,
  backtestable,
  buildStrategies,
  referenceSymbols,
} from "../strategies";
import { loadReferenceRows, referenceRows } from "../referenceStore";

const props = defineProps({
  symbol: { type: String, required: true },
  period: { type: String, required: true },
  label: { type: String, required: true },
  rows: { type: Array, required: true },
  strategyRows: { type: Array, required: true },
  loading: { type: Boolean, default: false },
  error: { type: String, default: "" },
  intervalName: { type: String, default: "" },
  activeName: { type: String, default: "" },
});
const emit = defineEmits(["open"]);

const WINDOW_DAYS = {
  "1mo": 31,
  "3mo": 93,
  "6mo": 186,
  "1y": 366,
  "3y": 1096,
  "5y": 1830,
  "10y": 3660,
  "20y": 7320,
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
// 按年化收益排序：定投与本金类口径统一；不足 3 个月无法年化的排在后面
const ranked = computed(() =>
  strategies.value
    .filter(
      (item) => !strategyGroup.value || item.group === strategyGroup.value,
    )
    .sort(
      (left, right) =>
        (right.annualized ?? -Infinity) - (left.annualized ?? -Infinity) ||
        (right.return ?? -Infinity) - (left.return ?? -Infinity),
    ),
);

const saveState = ref({ busy: false, text: "", error: false });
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
      <span
        ><span class="strategy-count" role="status"
          >共 {{ strategies.length }} 个策略<template v-if="strategyGroup">
            · 当前显示 {{ ranked.length }} 个</template
          ></span
        >
        · 基于 {{ rows.length }} 个交易日 · {{ intervalName }} · 按年化收益排序
        · 仅用于研究，非投资建议</span
      >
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
      <div v-if="!ranked.length" class="table-message" role="status">
        该类型暂无可用策略
      </div>
      <div class="strategy-grid">
        <section
          v-for="item in ranked"
          :key="item.name"
          class="strategy-card"
          :class="{ 'strategy-card-active': activeName === item.name }"
          role="button"
          tabindex="0"
          title="点击在行情图表查看标记位置"
          @click="emit('open', item)"
          @keydown.enter.prevent="emit('open', item)"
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
            点击查看该策略在蜡烛图上的买卖标记 →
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
