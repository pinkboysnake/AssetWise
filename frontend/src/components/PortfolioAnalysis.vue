<script setup>
import { computed, onMounted, ref } from "vue";
import {
  AlertCircle,
  ArrowRight,
  LoaderCircle,
  PieChart,
  RefreshCw,
  TrendingUp,
} from "lucide-vue-next";
import { fetchPaperAccount } from "../api/paperService";
import { fetchStockQuotes } from "../api/stockService";
import { number, price, signed, signedPct, ticker } from "../format";
import { SYMBOL_NAMES } from "../symbols";

const YIELD_INDICES = new Set(["^IRX", "^FVX", "^TNX", "^TYX"]);
const SLICE_COLORS = [
  "var(--accent)",
  "var(--chart-blue, #416d9a)",
  "var(--chart-gold, #977120)",
  "var(--chart-violet, #7a6593)",
  "var(--green)",
  "#d96aa0",
  "#4ea8b8",
  "#c47f47",
];
const CASH_COLOR = "var(--chart-neutral, #6f7e72)";
const DONUT_RADIUS = 58;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

const emit = defineEmits(["open-chart", "open-paper"]);

const loading = ref(true);
const quotesLoading = ref(false);
const error = ref("");
const hoveredKey = ref(null);
const sortBy = ref("marketValue");

const account = ref({
  initial_cash: 100000,
  cash: 100000,
  commission_rate: 0.001,
});
const positions = ref([]);
const orders = ref([]);
const realizedPnlTotal = ref(0);
const quotes = ref({});

function classifyAsset(symbol) {
  if (symbol.endsWith("-USD")) return "加密货币";
  if (symbol.startsWith("^")) return "市场指数";
  if (symbol === "GLD" || symbol.endsWith("=F")) return "大宗商品";
  if (symbol.endsWith("=X")) return "外汇";
  return "股票 / ETF";
}

async function refreshQuotes(list = positions.value) {
  const symbols = Array.from(
    new Set(list.map((p) => p.symbol).filter((s) => s && !YIELD_INDICES.has(s))),
  );
  if (!symbols.length) return;
  quotesLoading.value = true;
  try {
    const res = await fetchStockQuotes(symbols, "5d");
    if (res?.quotes) {
      quotes.value = { ...quotes.value, ...res.quotes };
    }
  } catch (err) {
    console.warn("刷新持仓分析行情失败:", err);
  } finally {
    quotesLoading.value = false;
  }
}

async function loadData() {
  loading.value = true;
  error.value = "";
  try {
    const data = await fetchPaperAccount();
    if (data.account) account.value = data.account;
    positions.value = Array.isArray(data.positions) ? data.positions : [];
    orders.value = Array.isArray(data.orders) ? data.orders : [];
    realizedPnlTotal.value =
      typeof data.realized_pnl_total === "number" ? data.realized_pnl_total : 0;
    await refreshQuotes(positions.value);
  } catch (err) {
    error.value = err.message || "加载持仓分析数据失败";
  } finally {
    loading.value = false;
  }
}

const orderStatsBySymbol = computed(() => {
  const map = {};
  for (const ord of orders.value) {
    const item = (map[ord.symbol] ??= {
      buyCount: 0,
      sellCount: 0,
      fees: 0,
      realizedPnl: 0,
    });
    if (ord.side === "BUY") item.buyCount += 1;
    else item.sellCount += 1;
    item.fees += Number(ord.fee || 0);
    if (ord.realized_pnl != null) {
      item.realizedPnl += Number(ord.realized_pnl);
    }
  }
  return map;
});

const enrichedPositions = computed(() =>
  positions.value.map((pos) => {
    const q = quotes.value[pos.symbol];
    const markPrice = Number.isFinite(q?.close) ? q.close : pos.avg_cost;
    const marketValue = pos.quantity * markPrice;
    const costBasis = pos.quantity * pos.avg_cost;
    const unrealizedPnl = marketValue - costBasis;
    const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
    const stats = orderStatsBySymbol.value[pos.symbol] || {
      buyCount: 0,
      sellCount: 0,
      fees: 0,
      realizedPnl: 0,
    };
    return {
      ...pos,
      ticker: ticker(pos.symbol),
      name: SYMBOL_NAMES[pos.symbol] || pos.symbol,
      category: classifyAsset(pos.symbol),
      markPrice,
      hasLiveQuote: Number.isFinite(q?.close),
      dayPercent: q?.percent ?? null,
      marketValue,
      costBasis,
      unrealizedPnl,
      unrealizedPct,
      totalPnl: unrealizedPnl + stats.realizedPnl,
      ...stats,
    };
  }),
);

const totalMarketValue = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.marketValue, 0),
);
const totalCostBasis = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.costBasis, 0),
);
const totalEquity = computed(() => account.value.cash + totalMarketValue.value);
const totalUnrealizedPnl = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.unrealizedPnl, 0),
);
const totalUnrealizedPct = computed(() =>
  totalCostBasis.value > 0
    ? (totalUnrealizedPnl.value / totalCostBasis.value) * 100
    : 0,
);
const totalReturn = computed(
  () => totalEquity.value - account.value.initial_cash,
);
const totalReturnPct = computed(() =>
  account.value.initial_cash > 0
    ? (totalReturn.value / account.value.initial_cash) * 100
    : 0,
);
const positionRatio = computed(() =>
  totalEquity.value > 0 ? (totalMarketValue.value / totalEquity.value) * 100 : 0,
);
const cashRatio = computed(() =>
  totalEquity.value > 0 ? (account.value.cash / totalEquity.value) * 100 : 100,
);

const sortedPositions = computed(() => {
  const list = [...enrichedPositions.value];
  if (sortBy.value === "unrealizedPnl") {
    list.sort((a, b) => b.unrealizedPnl - a.unrealizedPnl);
  } else if (sortBy.value === "unrealizedPct") {
    list.sort((a, b) => b.unrealizedPct - a.unrealizedPct);
  } else {
    list.sort((a, b) => b.marketValue - a.marketValue);
  }
  return list;
});

const allocationSlices = computed(() => {
  const total = totalEquity.value;
  if (total <= 0) return [];
  const raw = [
    ...enrichedPositions.value
      .slice()
      .sort((a, b) => b.marketValue - a.marketValue)
      .map((p, idx) => ({
        key: p.symbol,
        label: p.ticker,
        name: p.name,
        value: p.marketValue,
        pct: (p.marketValue / total) * 100,
        posPct:
          totalMarketValue.value > 0
            ? (p.marketValue / totalMarketValue.value) * 100
            : 0,
        color: SLICE_COLORS[idx % SLICE_COLORS.length],
        isCash: false,
      })),
  ];
  if (account.value.cash > 0) {
    raw.push({
      key: "__CASH__",
      label: "可用现金",
      name: "未投入资金",
      value: account.value.cash,
      pct: (account.value.cash / total) * 100,
      posPct: null,
      color: CASH_COLOR,
      isCash: true,
    });
  }
  let offset = 0;
  return raw.map((item) => {
    const length = (item.value / total) * DONUT_CIRCUMFERENCE;
    const slice = {
      ...item,
      length,
      offset,
    };
    offset += length;
    return slice;
  });
});

const hoveredSlice = computed(
  () =>
    allocationSlices.value.find((s) => s.key === hoveredKey.value) || null,
);

const categoryBreakdown = computed(() => {
  const total = totalEquity.value;
  if (total <= 0) return [];
  const buckets = new Map();
  for (const pos of enrichedPositions.value) {
    const cur = buckets.get(pos.category) || {
      name: pos.category,
      value: 0,
      count: 0,
      pnl: 0,
    };
    cur.value += pos.marketValue;
    cur.count += 1;
    cur.pnl += pos.unrealizedPnl;
    buckets.set(pos.category, cur);
  }
  const rows = Array.from(buckets.values()).sort((a, b) => b.value - a.value);
  if (account.value.cash > 0) {
    rows.push({
      name: "可用现金",
      value: account.value.cash,
      count: 0,
      pnl: null,
    });
  }
  return rows.map((row) => ({
    ...row,
    pct: (row.value / total) * 100,
  }));
});

const concentration = computed(() => {
  const sorted = [...enrichedPositions.value].sort(
    (a, b) => b.marketValue - a.marketValue,
  );
  const top1 = sorted[0] || null;
  const top3Value = sorted
    .slice(0, 3)
    .reduce((sum, p) => sum + p.marketValue, 0);
  const top1EquityPct =
    top1 && totalEquity.value > 0
      ? (top1.marketValue / totalEquity.value) * 100
      : 0;
  const top1PosPct =
    top1 && totalMarketValue.value > 0
      ? (top1.marketValue / totalMarketValue.value) * 100
      : 0;
  const cr3EquityPct =
    totalEquity.value > 0 ? (top3Value / totalEquity.value) * 100 : 0;

  let riskHint = "暂无持仓，当前 100% 现金观望。";
  if (sorted.length) {
    if (top1EquityPct >= 50) {
      riskHint = `第一重仓 ${top1.ticker} 占总资产 ${number(top1EquityPct, 1)}%，单一标的集中度较高，注意波动风险。`;
    } else if (cashRatio.value < 10) {
      riskHint = `当前仓位 ${number(positionRatio.value, 1)}%，现金缓冲偏低，可预留适量现金应对回撤。`;
    } else {
      riskHint = `持仓分散度良好，前三大持仓占总资产 ${number(cr3EquityPct, 1)}%，现金储备 ${number(cashRatio.value, 1)}%。`;
    }
  }
  return {
    top1,
    top1EquityPct,
    top1PosPct,
    cr3EquityPct,
    riskHint,
  };
});

const tradeSummary = computed(() => {
  const sells = orders.value.filter((o) => o.realized_pnl != null);
  const wins = sells.filter((o) => o.realized_pnl > 0);
  const losses = sells.filter((o) => o.realized_pnl < 0);
  const totalFees = orders.value.reduce((sum, o) => sum + Number(o.fee || 0), 0);
  return {
    totalOrders: orders.value.length,
    sellCount: sells.length,
    winCount: wins.length,
    lossCount: losses.length,
    winRate: sells.length ? (wins.length / sells.length) * 100 : null,
    totalFees,
  };
});

const maxAbsPnl = computed(() =>
  Math.max(
    1,
    ...enrichedPositions.value.map((p) => Math.abs(p.unrealizedPnl)),
  ),
);

function formatQty(val) {
  if (!Number.isFinite(val)) return "—";
  if (Number.isInteger(val)) return val.toLocaleString("en-US");
  return Number(val.toFixed(6)).toString();
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <section class="portfolio-page">
    <header class="portfolio-header">
      <div class="title-group">
        <PieChart :size="20" class="title-icon" />
        <div>
          <h2>模拟盘持仓分析</h2>
          <p class="subtitle">
            资产配置占比 · 类别与集中度诊断 · 个股盈亏贡献与交易胜率
          </p>
        </div>
      </div>
      <div class="header-actions">
        <button
          class="action-btn"
          :disabled="quotesLoading || loading"
          @click="refreshQuotes()"
        >
          <RefreshCw :size="14" :class="{ spin: quotesLoading }" />
          刷新行情
        </button>
        <button class="action-btn primary" @click="emit('open-paper')">
          前往模拟盘下单
          <ArrowRight :size="14" />
        </button>
      </div>
    </header>

    <div v-if="error" class="alert-error">
      <AlertCircle :size="15" />
      <span>{{ error }}</span>
    </div>

    <div v-if="loading" class="loading-box">
      <LoaderCircle :size="20" class="spin" /> 正在计算持仓分析…
    </div>

    <template v-else>
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">总资产 / 持仓市值</span>
          <strong class="kpi-value">{{ number(totalEquity) }}</strong>
          <span class="kpi-sub">
            持仓 {{ number(totalMarketValue) }} ({{ number(positionRatio, 1) }}%)
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">持仓总成本 / 现金</span>
          <strong class="kpi-value">{{ number(totalCostBasis) }}</strong>
          <span class="kpi-sub">
            可用现金 {{ number(account.cash) }} ({{ number(cashRatio, 1) }}%)
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">浮动盈亏</span>
          <strong
            class="kpi-value"
            :class="totalUnrealizedPnl >= 0 ? 'positive' : 'negative'"
          >
            {{ signed(totalUnrealizedPnl) }}
          </strong>
          <span
            class="kpi-sub"
            :class="totalUnrealizedPct >= 0 ? 'positive' : 'negative'"
          >
            持仓收益率 {{ signedPct(totalUnrealizedPct) }}
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">累计总收益</span>
          <strong
            class="kpi-value"
            :class="totalReturn >= 0 ? 'positive' : 'negative'"
          >
            {{ signed(totalReturn) }}
          </strong>
          <span
            class="kpi-sub"
            :class="totalReturnPct >= 0 ? 'positive' : 'negative'"
          >
            总收益率 {{ signedPct(totalReturnPct) }}（已实现 {{ signed(realizedPnlTotal) }}）
          </span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">卖出胜率 / 手续费</span>
          <strong class="kpi-value">
            {{
              tradeSummary.winRate == null
                ? "—"
                : `${number(tradeSummary.winRate, 1)}%`
            }}
          </strong>
          <span class="kpi-sub">
            盈 {{ tradeSummary.winCount }} / 亏 {{ tradeSummary.lossCount }} · 手续费
            {{ number(tradeSummary.totalFees) }}
          </span>
        </div>
      </div>

      <div class="analysis-row">
        <div class="panel-card">
          <div class="panel-head">
            <h3>资产配置分布</h3>
            <span class="panel-meta">
              {{ enrichedPositions.length }} 个持仓 + 现金
            </span>
          </div>
          <div v-if="!allocationSlices.length" class="empty-box">
            暂无资产数据。
          </div>
          <div v-else class="donut-layout">
            <div class="donut-wrap">
              <svg viewBox="0 0 160 160" class="donut-svg" role="img" aria-label="资产配置环形图">
                <g transform="rotate(-90 80 80)">
                  <circle
                    v-for="slice in allocationSlices"
                    :key="slice.key"
                    cx="80"
                    cy="80"
                    :r="DONUT_RADIUS"
                    fill="none"
                    :stroke="slice.color"
                    :stroke-width="hoveredKey === slice.key ? 24 : 20"
                    :stroke-dasharray="`${slice.length} ${DONUT_CIRCUMFERENCE - slice.length}`"
                    :stroke-dashoffset="-slice.offset"
                    class="donut-slice"
                    :class="{ dimmed: hoveredKey && hoveredKey !== slice.key }"
                    @mouseenter="hoveredKey = slice.key"
                    @mouseleave="hoveredKey = null"
                  />
                </g>
              </svg>
              <div class="donut-center">
                <template v-if="hoveredSlice">
                  <span class="center-label">{{ hoveredSlice.label }}</span>
                  <strong class="center-val">{{ number(hoveredSlice.pct, 1) }}%</strong>
                  <span class="center-sub">{{ number(hoveredSlice.value) }}</span>
                </template>
                <template v-else>
                  <span class="center-label">持仓占比</span>
                  <strong class="center-val">{{ number(positionRatio, 1) }}%</strong>
                  <span class="center-sub">{{ number(totalEquity) }}</span>
                </template>
              </div>
            </div>

            <div class="legend-list">
              <div
                v-for="slice in allocationSlices"
                :key="slice.key"
                class="legend-item"
                :class="{ active: hoveredKey === slice.key }"
                @mouseenter="hoveredKey = slice.key"
                @mouseleave="hoveredKey = null"
              >
                <div class="legend-left">
                  <span
                    class="legend-dot"
                    :style="{ background: slice.color }"
                  ></span>
                  <span class="legend-code">{{ slice.label }}</span>
                  <span class="legend-name">{{ slice.name }}</span>
                </div>
                <div class="legend-right">
                  <strong>{{ number(slice.pct, 1) }}%</strong>
                  <span>{{ number(slice.value) }}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="panel-card">
          <div class="panel-head">
            <h3>类别分布与集中度</h3>
            <span class="panel-meta">
              第一重仓 {{ number(concentration.top1EquityPct, 1) }}% · CR3
              {{ number(concentration.cr3EquityPct, 1) }}%
            </span>
          </div>

          <div class="category-list">
            <div
              v-for="cat in categoryBreakdown"
              :key="cat.name"
              class="category-item"
            >
              <div class="cat-top">
                <span class="cat-name">
                  {{ cat.name }}
                  <small v-if="cat.count > 0">({{ cat.count }})</small>
                </span>
                <span class="cat-nums">
                  <strong>{{ number(cat.value) }}</strong>
                  <span class="cat-pct">{{ number(cat.pct, 1) }}%</span>
                  <span
                    v-if="cat.pnl != null"
                    :class="cat.pnl >= 0 ? 'positive' : 'negative'"
                  >
                    {{ signed(cat.pnl) }}
                  </span>
                </span>
              </div>
              <div class="progress-track">
                <div
                  class="progress-fill"
                  :class="{ cash: cat.pnl == null }"
                  :style="{ width: `${Math.min(100, Math.max(2, cat.pct))}%` }"
                ></div>
              </div>
            </div>
          </div>

          <div class="diagnosis-box">
            <strong>仓位诊断：</strong>{{ concentration.riskHint }}
          </div>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <h3>持仓盈亏贡献对比</h3>
          <div class="sort-tabs">
            <button
              class="sort-tab"
              :class="{ active: sortBy === 'marketValue' }"
              @click="sortBy = 'marketValue'"
            >
              按市值
            </button>
            <button
              class="sort-tab"
              :class="{ active: sortBy === 'unrealizedPnl' }"
              @click="sortBy = 'unrealizedPnl'"
            >
              按盈亏额
            </button>
            <button
              class="sort-tab"
              :class="{ active: sortBy === 'unrealizedPct' }"
              @click="sortBy = 'unrealizedPct'"
            >
              按收益率
            </button>
          </div>
        </div>

        <div v-if="!sortedPositions.length" class="empty-box">
          当前模拟盘暂无持仓，点击右上角「前往模拟盘下单」建仓后即可查看盈亏贡献分析。
        </div>
        <div v-else class="pnl-bars">
          <div
            v-for="pos in sortedPositions"
            :key="pos.symbol"
            class="pnl-bar-row"
          >
            <button
              class="bar-symbol"
              title="在行情图表查看K线"
              @click="emit('open-chart', pos.symbol)"
            >
              <strong>{{ pos.ticker }}</strong>
              <span>{{ pos.name }}</span>
            </button>
            <div class="bar-track">
              <div
                class="bar-fill"
                :class="pos.unrealizedPnl >= 0 ? 'positive-bg' : 'negative-bg'"
                :style="{
                  width: `${Math.max(4, (Math.abs(pos.unrealizedPnl) / maxAbsPnl) * 100)}%`,
                }"
              ></div>
            </div>
            <div
              class="bar-values"
              :class="pos.unrealizedPnl >= 0 ? 'positive' : 'negative'"
            >
              <strong>{{ signed(pos.unrealizedPnl) }}</strong>
              <span>{{ signedPct(pos.unrealizedPct) }}</span>
            </div>
          </div>
        </div>
      </div>

      <div class="panel-card">
        <div class="panel-head">
          <h3>持仓明细与历史贡献</h3>
          <span class="panel-meta">点击代码可查看 K 线图</span>
        </div>
        <div v-if="!sortedPositions.length" class="empty-box">
          暂无持仓明细。
        </div>
        <div v-else class="table-wrap">
          <table class="analysis-table">
            <thead>
              <tr>
                <th>标的</th>
                <th>类别</th>
                <th class="num">持仓数量</th>
                <th class="num">持仓均价</th>
                <th class="num">最新现价</th>
                <th class="num">持仓成本</th>
                <th class="num">持仓市值</th>
                <th class="num">总资产占比</th>
                <th class="num">浮动盈亏</th>
                <th class="num">已实现盈亏</th>
                <th class="num">买/卖次数</th>
                <th class="num">累计手续费</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="pos in sortedPositions" :key="pos.symbol">
                <td>
                  <button
                    class="symbol-btn"
                    @click="emit('open-chart', pos.symbol)"
                  >
                    <TrendingUp :size="12" />
                    <strong>{{ pos.ticker }}</strong>
                    <span>{{ pos.name }}</span>
                  </button>
                </td>
                <td class="muted-cell">{{ pos.category }}</td>
                <td class="num">{{ formatQty(pos.quantity) }}</td>
                <td class="num">{{ price(pos.avg_cost) }}</td>
                <td class="num">
                  {{ price(pos.markPrice) }}
                  <small v-if="!pos.hasLiveQuote" class="cost-tag">成本</small>
                </td>
                <td class="num">{{ number(pos.costBasis) }}</td>
                <td class="num">{{ number(pos.marketValue) }}</td>
                <td class="num">
                  {{
                    totalEquity > 0
                      ? number((pos.marketValue / totalEquity) * 100, 1)
                      : "0.0"
                  }}%
                </td>
                <td
                  class="num"
                  :class="pos.unrealizedPnl >= 0 ? 'positive' : 'negative'"
                >
                  <div>{{ signed(pos.unrealizedPnl) }}</div>
                  <small>{{ signedPct(pos.unrealizedPct) }}</small>
                </td>
                <td
                  class="num"
                  :class="pos.realizedPnl >= 0 ? 'positive' : 'negative'"
                >
                  {{ signed(pos.realizedPnl) }}
                </td>
                <td class="num">
                  {{ pos.buyCount }} / {{ pos.sellCount }}
                </td>
                <td class="num">{{ number(pos.fees) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.portfolio-page {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 20px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background: var(--bg);
  color: var(--text);
}

.portfolio-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.title-icon {
  color: var(--accent);
}

.title-group h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.action-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}
.action-btn:hover:not(:disabled) {
  border-color: var(--accent);
}
.action-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.action-btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.alert-error {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 12px;
  background: color-mix(in srgb, var(--red) 14%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--red) 40%, var(--border));
  color: var(--red);
}

.loading-box,
.empty-box {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 36px 16px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
  gap: 10px;
}

.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.kpi-label {
  font-size: 11px;
  color: var(--muted);
}
.kpi-value {
  font-size: 17px;
  font-weight: 600;
  font-family: var(--mono, monospace);
}
.kpi-sub {
  font-size: 11px;
  color: var(--muted);
  font-family: var(--mono, monospace);
}

.analysis-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

@media (max-width: 980px) {
  .analysis-row {
    grid-template-columns: 1fr;
  }
}

.panel-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.panel-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.panel-meta {
  font-size: 12px;
  color: var(--muted);
  font-family: var(--mono, monospace);
}

.donut-layout {
  display: grid;
  grid-template-columns: 176px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
}

@media (max-width: 560px) {
  .donut-layout {
    grid-template-columns: 1fr;
    justify-items: center;
  }
}

.donut-wrap {
  position: relative;
  width: 160px;
  height: 160px;
}
.donut-svg {
  width: 100%;
  height: 100%;
  display: block;
}
.donut-slice {
  cursor: pointer;
  transition: stroke-width 0.15s ease, opacity 0.15s ease;
}
.donut-slice.dimmed {
  opacity: 0.35;
}
.donut-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  text-align: center;
  padding: 0 18px;
}
.center-label {
  font-size: 11px;
  color: var(--muted);
}
.center-val {
  font-size: 16px;
  font-weight: 600;
  font-family: var(--mono, monospace);
}
.center-sub {
  font-size: 10px;
  color: var(--muted);
  font-family: var(--mono, monospace);
}

.legend-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 190px;
  overflow-y: auto;
}
.legend-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
  font-size: 12px;
}
.legend-item.active,
.legend-item:hover {
  background: var(--bg);
}
.legend-left {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}
.legend-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.legend-code {
  font-weight: 600;
  font-family: var(--mono, monospace);
}
.legend-name {
  font-size: 11px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.legend-right {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-family: var(--mono, monospace);
  flex-shrink: 0;
}
.legend-right span {
  font-size: 11px;
  color: var(--muted);
}

.category-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.category-item {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
}
.cat-name small {
  color: var(--muted);
}
.cat-nums {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-family: var(--mono, monospace);
  font-size: 12px;
}
.cat-pct {
  color: var(--muted);
}
.progress-track {
  height: 7px;
  border-radius: 4px;
  background: var(--bg);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  border-radius: 4px;
  background: var(--accent);
}
.progress-fill.cash {
  background: var(--chart-neutral, #6f7e72);
}

.diagnosis-box {
  margin-top: auto;
  padding: 9px 12px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border);
  font-size: 12px;
  color: var(--muted);
  line-height: 1.5;
}
.diagnosis-box strong {
  color: var(--text);
}

.sort-tabs {
  display: flex;
  gap: 4px;
}
.sort-tab {
  padding: 3px 9px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}
.sort-tab.active,
.sort-tab:hover {
  color: var(--text);
  border-color: var(--accent);
}
.sort-tab.active {
  background: color-mix(in srgb, var(--accent) 14%, var(--bg));
}

.pnl-bars {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.pnl-bar-row {
  display: grid;
  grid-template-columns: 165px minmax(0, 1fr) 150px;
  align-items: center;
  gap: 12px;
}

@media (max-width: 680px) {
  .pnl-bar-row {
    grid-template-columns: 110px minmax(0, 1fr) 115px;
    gap: 8px;
  }
}

.bar-symbol {
  border: none;
  background: transparent;
  padding: 0;
  color: var(--text);
  cursor: pointer;
  display: flex;
  align-items: baseline;
  gap: 6px;
  text-align: left;
  min-width: 0;
}
.bar-symbol:hover strong {
  color: var(--accent);
}
.bar-symbol strong {
  font-family: var(--mono, monospace);
  font-size: 12px;
}
.bar-symbol span {
  font-size: 11px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar-track {
  height: 10px;
  border-radius: 5px;
  background: var(--bg);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  border-radius: 5px;
}
.positive-bg {
  background: var(--green);
}
.negative-bg {
  background: var(--red);
}

.bar-values {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 8px;
  font-family: var(--mono, monospace);
  font-size: 12px;
}
.bar-values span {
  font-size: 11px;
}

.table-wrap {
  overflow-x: auto;
}
.analysis-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.analysis-table th,
.analysis-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  white-space: nowrap;
}
.analysis-table th {
  color: var(--muted);
  font-weight: 500;
  font-size: 11px;
}
.analysis-table th.num,
.analysis-table td.num {
  text-align: right;
  font-family: var(--mono, monospace);
}
.muted-cell {
  color: var(--muted);
}

.symbol-btn {
  border: none;
  background: transparent;
  color: var(--text);
  padding: 0;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
}
.symbol-btn:hover strong {
  color: var(--accent);
}
.symbol-btn span {
  font-size: 11px;
  color: var(--muted);
}
.cost-tag {
  margin-left: 4px;
  font-size: 10px;
  color: var(--muted);
}

.positive {
  color: var(--green);
}
.negative {
  color: var(--red);
}

.spin {
  animation: spin 1s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
