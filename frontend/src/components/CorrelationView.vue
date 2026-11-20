<script setup>
import { computed, markRaw, onBeforeUnmount, onMounted, ref } from "vue";
import {
  AlertCircle,
  LoaderCircle,
  RefreshCw,
  ScatterChart,
} from "lucide-vue-next";
import { fetchCorrelationHistory } from "../api/stockService";
import {
  BTC_SYMBOL,
  CORRELATION_BASES,
  CORRELATION_PERIODS,
  CRYPTO_CORRELATION_ASSETS,
  GOLD_SYMBOL,
  createCorrelationAnalysis,
  correlationStrength,
  rankCorrelations,
} from "../correlations";

const LOADED_ASSETS = [...CORRELATION_BASES, ...CRYPTO_CORRELATION_ASSETS];

const months = ref(12);
const baselineSymbol = ref(GOLD_SYMBOL);
const baseline = computed(() =>
  CORRELATION_BASES.find((asset) => asset.symbol === baselineSymbol.value),
);
const history = ref({});
const errors = ref({});
const loading = ref(true);
const asOf = ref(new Date());
const updated = ref("");
let requestId = 0;

const analysis = computed(() =>
  createCorrelationAnalysis(history.value, asOf.value),
);
const pairwise = computed(() =>
  analysis.value.matrix(months.value, errors.value),
);
const selectedPeriod = computed(
  () =>
    CORRELATION_PERIODS.find((period) => period.months === months.value)?.label,
);
const matrix = computed(() =>
  CORRELATION_BASES.filter(
    (asset) => asset.symbol !== baselineSymbol.value,
  ).map((asset) => ({
    ...asset,
    error:
      errors.value[baselineSymbol.value] || errors.value[asset.symbol] || "",
    windows: CORRELATION_PERIODS.map((period) => ({
      months: period.months,
      periodLabel: period.label,
      ...analysis.value.compare(
        baselineSymbol.value,
        asset.symbol,
        period.months,
      ),
    })),
  })),
);
const rankedMatrix = computed(() =>
  rankCorrelations(matrix.value, months.value),
);
const cryptoMatrix = computed(() =>
  baselineSymbol.value !== BTC_SYMBOL
    ? []
    : rankCorrelations(
        CRYPTO_CORRELATION_ASSETS.map((asset) => ({
          ...asset,
          error: errors.value[BTC_SYMBOL] || errors.value[asset.symbol] || "",
          windows: CORRELATION_PERIODS.map((period) => ({
            months: period.months,
            periodLabel: period.label,
            ...analysis.value.compare(BTC_SYMBOL, asset.symbol, period.months),
          })),
        })),
        months.value,
      ),
);
const plotItems = (assets) =>
  assets.map((asset) => {
    const window = asset.windows.find(
      (window) => window.months === months.value,
    );
    return {
      ...asset,
      ...window,
      extent: window.points.reduce(
        (extent, point) => Math.max(extent, Math.abs(point.y) * 1.12),
        asset.measure === "yield-change" ? 1 : 0.005,
      ),
    };
  });
const plotGroup = (key, items) => ({
  key,
  items,
  xExtent: items.reduce(
    (extent, asset) =>
      asset.points.reduce(
        (maximum, point) => Math.max(maximum, Math.abs(point.x) * 1.12),
        extent,
      ),
    baseline.value.measure === "yield-change" ? 1 : 0.005,
  ),
});
// 加密货币组先渲染其相关系数表，再渲染散点图，整体位于页面最下方
const plotGroups = computed(() => {
  const groups = [plotGroup("assets", plotItems(rankedMatrix.value))];
  if (cryptoMatrix.value.length)
    groups.push(plotGroup("crypto", plotItems(cryptoMatrix.value)));
  return groups;
});
const yExtent = (asset) => asset.extent;
const ticks = [-1, -0.5, 0, 0.5, 1];
const xOf = (value, extent) => 57 + (value / extent + 1) * 173;
const yOf = (value, asset) => 16 + (1 - value / yExtent(asset)) * 92;
const fixed = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(3)}` : "--";
const percent = (value) => `${(value * 100).toFixed(2)}%`;
const yLabel = (asset) =>
  asset.measure === "yield-change" ? "收益率日变动" : "日收益率";
const yFormat = (value, asset) =>
  asset.measure === "yield-change" ? `${value.toFixed(1)} bp` : percent(value);
const cellStyle = (value) =>
  Number.isFinite(value)
    ? {
        backgroundColor: `rgb(var(--correlation-${value < 0 ? "cool" : "warm"}) / ${Math.abs(value) * 0.48})`,
      }
    : {};
const tooltip = (asset, window) =>
  asset.error ||
  (window.coefficient === null
    ? window.reason
    : `Pearson ${fixed(window.coefficient)} · ${correlationStrength(window.coefficient)} · ${window.count} 个样本 · ${window.start} 至 ${window.end}`);

async function load() {
  const current = ++requestId;
  loading.value = true;
  errors.value = {};
  history.value = {};
  asOf.value = new Date();
  try {
    const response = await fetchCorrelationHistory();
    if (current !== requestId) return;
    const nextHistory = {};
    const nextErrors = {};
    for (const asset of LOADED_ASSETS) {
      const rows = response.history?.[asset.symbol];
      if (
        Array.isArray(rows) &&
        rows.some(
          (row) =>
            Number.isFinite(row.close) &&
            (asset.measure === "yield-change" || row.close > 0),
        )
      )
        nextHistory[asset.symbol] = rows;
      else
        nextErrors[asset.symbol] =
          response.errors?.[asset.symbol] || "暂无可用日线数据";
    }
    history.value = markRaw(nextHistory);
    errors.value = nextErrors;
    asOf.value = new Date(response.timestamp || Date.now());
    updated.value = asOf.value.toLocaleTimeString("zh-CN", { hour12: false });
  } catch (failure) {
    if (current !== requestId) return;
    errors.value = Object.fromEntries(
      LOADED_ASSETS.map((asset) => [asset.symbol, failure.message]),
    );
  } finally {
    if (current === requestId) loading.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  requestId++;
});
</script>

<template>
  <section
    class="correlation-page"
    aria-labelledby="correlation-heading"
    :aria-busy="loading"
  >
    <header class="correlation-header">
      <div class="correlation-heading">
        <ScatterChart :size="20" />
        <div>
          <h1 id="correlation-heading">{{ baseline.label }}相关系数</h1>
          <p>{{ baseline.short }} · Pearson r · 美元计价</p>
        </div>
      </div>
      <div class="correlation-actions">
        <span v-if="updated && !loading">更新于 {{ updated }}</span>
        <button
          class="icon-button"
          :disabled="loading"
          title="刷新相关系数数据"
          aria-label="刷新相关系数数据"
          @click="load"
        >
          <RefreshCw :size="17" :class="{ spinning: loading }" />
        </button>
      </div>
    </header>

    <div
      class="correlation-baselines"
      role="group"
      aria-label="相关系数基准资产"
    >
      <button
        v-for="asset in CORRELATION_BASES"
        :key="asset.symbol"
        :class="{ 'active-baseline': baselineSymbol === asset.symbol }"
        :aria-pressed="baselineSymbol === asset.symbol"
        @click="baselineSymbol = asset.symbol"
      >
        <span class="asset-dot" :style="{ background: asset.color }"></span
        >{{ asset.label }}
      </button>
    </div>

    <div class="correlation-controls">
      <div
        class="correlation-periods"
        role="group"
        aria-label="相关系数时间范围"
      >
        <button
          v-for="period in CORRELATION_PERIODS"
          :key="period.months"
          :class="{ selected: months === period.months }"
          :aria-pressed="months === period.months"
          @click="months = period.months"
        >
          {{ period.label }}
        </button>
      </div>
      <span class="correlation-legend"
        ><i class="negative-dot"></i>负相关 <span>0</span> 正相关<i
          class="positive-dot"
        ></i
      ></span>
    </div>

    <div class="correlation-strength-guide" aria-label="Pearson 正相关强度划分">
      <span><b>弱正相关</b><small>0 &lt; r &lt; 0.3</small></span>
      <span><b>中等正相关</b><small>0.3 ≤ r &lt; 0.7</small></span>
      <span><b>强正相关</b><small>0.7 ≤ r &lt; 1</small></span>
      <span><b>完全正相关</b><small>r = 1</small></span>
    </div>

    <div v-if="errors[baselineSymbol]" class="correlation-alert" role="alert">
      <AlertCircle :size="16" />{{ baseline.label }}数据获取失败：{{
        errors[baselineSymbol]
      }}
      <button class="tool-button" @click="load">
        <RefreshCw :size="14" />重试
      </button>
    </div>

    <h2 class="correlation-section-heading">
      资产相关矩阵<span>{{ selectedPeriod }}</span>
    </h2>
    <div class="correlation-matrix-scroll">
      <table class="correlation-matrix pairwise-matrix">
        <caption class="sr-only">
          {{
            CORRELATION_BASES.length
          }}类资产在{{
            selectedPeriod
          }}的两两相关系数
        </caption>
        <thead>
          <tr>
            <th scope="col">资产 / 资产</th>
            <th
              v-for="asset in CORRELATION_BASES"
              :key="asset.symbol"
              scope="col"
            >
              <button
                :aria-label="`以${asset.label}为基准`"
                @click="baselineSymbol = asset.symbol"
              >
                {{ asset.label }}
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in pairwise"
            :key="row.symbol"
            :class="{ 'active-baseline': baselineSymbol === row.symbol }"
          >
            <th scope="row">
              <button
                :aria-label="`以${row.label}为基准`"
                @click="baselineSymbol = row.symbol"
              >
                <span
                  class="asset-dot"
                  :style="{ background: row.color }"
                ></span
                >{{ row.label }}<small>{{ row.short }}</small>
              </button>
            </th>
            <td v-for="cell in row.cells" :key="cell.symbol">
              <button
                :style="
                  loading || cell.error ? {} : cellStyle(cell.coefficient)
                "
                :title="tooltip(cell, cell)"
                :aria-label="`${row.label}与${cell.label}，${loading ? '加载中' : tooltip(cell, cell)}`"
                @click="baselineSymbol = row.symbol"
              >
                <span v-if="loading" class="correlation-placeholder"></span>
                <span v-else-if="cell.error" class="unavailable">不可用</span>
                <span v-else>{{ fixed(cell.coefficient) }}</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <h2 class="correlation-section-heading">
      与{{ baseline.label }}的相关系数<span>按{{ selectedPeriod }}降序</span>
    </h2>
    <div class="correlation-matrix-scroll">
      <table class="correlation-matrix period-matrix">
        <caption class="sr-only">
          {{
            baseline.label
          }}与各资产在{{
            CORRELATION_PERIODS.length
          }}个时间范围的相关系数
        </caption>
        <thead>
          <tr>
            <th scope="col">
              资产 / {{ baseline.label }} {{ baseline.short }}
            </th>
            <th
              v-for="period in CORRELATION_PERIODS"
              :key="period.months"
              scope="col"
              :class="{ 'active-period': months === period.months }"
            >
              {{ period.label }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="asset in rankedMatrix" :key="asset.symbol">
            <th scope="row">
              <span
                class="asset-dot"
                :style="{ background: asset.color }"
              ></span
              >{{ asset.label }}<small>{{ asset.short }}</small>
            </th>
            <td
              v-for="window in asset.windows"
              :key="window.months"
              :class="{ 'active-period': months === window.months }"
            >
              <button
                :style="
                  loading || asset.error ? {} : cellStyle(window.coefficient)
                "
                :title="tooltip(asset, window)"
                :aria-label="`${asset.label}，${window.periodLabel}，${loading ? '加载中' : tooltip(asset, window)}`"
                @click="months = window.months"
              >
                <span v-if="loading" class="correlation-placeholder"></span>
                <span v-else-if="asset.error" class="unavailable">不可用</span>
                <span v-else>{{ fixed(window.coefficient) }}</span>
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="loading" class="correlation-loading" role="status">
      <LoaderCircle :size="17" class="spinning" />正在获取{{
        LOADED_ASSETS.length
      }}个标的的历史日线
    </div>

    <template v-for="group in plotGroups" :key="group.key">
      <template v-if="group.key === 'crypto'">
        <h2 class="correlation-section-heading">
          比特币与主流加密货币的相关系数<span
            >按{{ selectedPeriod }}降序 · 上市不足所选区间时按已有数据计算</span
          >
        </h2>
        <div class="correlation-matrix-scroll">
          <table class="correlation-matrix period-matrix">
            <caption class="sr-only">
              比特币与ETH、SOL、HYPE、PEPE、DOGE在{{
                CORRELATION_PERIODS.length
              }}个时间范围的相关系数
            </caption>
            <thead>
              <tr>
                <th scope="col">资产 / 比特币 BTC</th>
                <th
                  v-for="period in CORRELATION_PERIODS"
                  :key="period.months"
                  scope="col"
                  :class="{ 'active-period': months === period.months }"
                >
                  {{ period.label }}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="asset in cryptoMatrix" :key="asset.symbol">
                <th scope="row">
                  <span
                    class="asset-dot"
                    :style="{ background: asset.color }"
                  ></span
                  >{{ asset.label }}<small>{{ asset.short }}</small>
                </th>
                <td
                  v-for="window in asset.windows"
                  :key="window.months"
                  :class="{ 'active-period': months === window.months }"
                >
                  <button
                    :style="
                      loading || asset.error ? {} : cellStyle(window.coefficient)
                    "
                    :title="tooltip(asset, window)"
                    :aria-label="`${asset.label}，${window.periodLabel}，${loading ? '加载中' : tooltip(asset, window)}`"
                    @click="months = window.months"
                  >
                    <span v-if="loading" class="correlation-placeholder"></span>
                    <span v-else-if="asset.error" class="unavailable"
                      >不可用</span
                    >
                    <span v-else>{{ fixed(window.coefficient) }}</span>
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>
      <div class="correlation-plots">
        <article
          v-for="(asset, index) in group.items"
          :key="asset.symbol"
          class="correlation-plot"
        >
          <header class="plot-heading">
            <div>
              <h2>
                <span
                  class="asset-dot"
                  :style="{ background: asset.color }"
                ></span
                >{{ asset.label }}
              </h2>
              <span
                >{{ asset.symbol
                }}<template v-if="asset.measure === 'yield-change'">
                  · 13周（约3个月）美债收益率</template
                ></span
              >
            </div>
            <div class="plot-coefficient">
              <small>Pearson r</small
              ><strong>{{
                loading || asset.error ? "--" : fixed(asset.coefficient)
              }}</strong>
              <span
                class="correlation-strength"
                :class="{
                  positive: !loading && !asset.error && asset.coefficient > 0,
                  negative: !loading && !asset.error && asset.coefficient < 0,
                }"
                >{{
                  loading || asset.error
                    ? ""
                    : correlationStrength(asset.coefficient)
                }}</span
              >
            </div>
          </header>
          <div class="scatter-frame">
            <svg
              viewBox="0 0 440 250"
              role="img"
              :aria-label="`${baseline.label}${yLabel(baseline)}与${asset.label}${yLabel(asset)}散点图`"
            >
              <title>
                {{ baseline.label }} {{ baseline.short }} 与{{ asset.label }}：{{
                  loading ? "加载中" : tooltip(asset, asset)
                }}
              </title>
              <defs>
                <clipPath :id="`correlation-clip-${group.key}-${index}`">
                  <rect x="57" y="16" width="346" height="184" />
                </clipPath>
              </defs>
              <g v-for="tick in ticks" :key="tick" class="scatter-grid">
                <line
                  :x1="xOf(tick * group.xExtent, group.xExtent)"
                  y1="16"
                  :x2="xOf(tick * group.xExtent, group.xExtent)"
                  y2="200"
                  :class="{ 'zero-line': tick === 0 }"
                />
                <line
                  x1="57"
                  :y1="yOf(tick * yExtent(asset), asset)"
                  x2="403"
                  :y2="yOf(tick * yExtent(asset), asset)"
                  :class="{ 'zero-line': tick === 0 }"
                />
                <text
                  v-if="tick === 0"
                  :x="xOf(tick * group.xExtent, group.xExtent)"
                  y="216"
                  text-anchor="middle"
                >
                  {{ yFormat(tick * group.xExtent, baseline) }}
                </text>
                <text
                  v-if="tick === 0"
                  x="49"
                  :y="yOf(tick * yExtent(asset), asset) + 3"
                  text-anchor="end"
                >
                  {{ yFormat(tick * yExtent(asset), asset) }}
                </text>
              </g>
              <text x="57" y="10" class="axis-label">
                {{ asset.short }} {{ yLabel(asset) }}
              </text>
              <text x="230" y="240" text-anchor="middle" class="axis-label">
                {{ baseline.label }} {{ baseline.short }} {{ yLabel(baseline) }}
              </text>
              <g
                v-if="!loading && !asset.error"
                :clip-path="`url(#correlation-clip-${group.key}-${index})`"
              >
                <circle
                  v-for="point in asset.points"
                  :key="point.date"
                  :cx="xOf(point.x, group.xExtent)"
                  :cy="yOf(point.y, asset)"
                  r="2.5"
                  :fill="asset.color"
                  class="scatter-point"
                >
                  <title>
                    {{ point.previous }} → {{ point.date }}&#10;{{
                      baseline.label
                    }}
                    {{ yFormat(point.x, baseline) }}&#10;{{ asset.label }}
                    {{ yFormat(point.y, asset) }}
                  </title>
                </circle>
                <line
                  v-if="asset.regression"
                  :x1="xOf(-group.xExtent, group.xExtent)"
                  :y1="
                    yOf(asset.regression.b - asset.regression.m * group.xExtent, asset)
                  "
                  :x2="xOf(group.xExtent, group.xExtent)"
                  :y2="
                    yOf(asset.regression.b + asset.regression.m * group.xExtent, asset)
                  "
                  :stroke="asset.color"
                  class="regression-line"
                />
              </g>
            </svg>
            <div
              v-if="loading || asset.error || asset.coefficient === null"
              class="scatter-message"
              :role="asset.error ? 'alert' : 'status'"
            >
              <LoaderCircle v-if="loading" :size="20" class="spinning" />
              <template v-else
                ><AlertCircle v-if="asset.error" :size="18" /><span>{{
                  asset.error || asset.reason
                }}</span></template
              >
            </div>
          </div>
          <footer class="plot-footer">
            <span
              >{{
                loading || asset.error ? "--" : asset.count
              }}
              个共同交易日样本</span
            ><span v-if="!loading && !asset.error && asset.start"
              >{{ asset.start }} 至 {{ asset.end }}</span
            >
          </footer>
        </article>
      </div>
    </template>
    <footer class="correlation-source">
      数据源 Yahoo Finance · 黄金与价格资产：日收益率 ·
      美债：^IRX，13周（约3个月）收益率日变动（bp） · 美元：DXY 指数 ·
      布伦特：BRN1! 使用 BZ=F 作为参考，交易所及连续合约换月口径可能不同
    </footer>
  </section>
</template>

<style scoped>
.correlation-strength-guide {
  display: flex;
  align-items: center;
  gap: 28px;
  padding: 0 0 16px;
  color: var(--muted);
  font-size: 10px;
}
.correlation-strength-guide > span {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
}
.correlation-strength-guide b {
  color: var(--text);
  font-weight: 400;
}
.correlation-strength-guide small {
  font:
    10px "IBM Plex Mono",
    monospace;
}
.plot-coefficient .correlation-strength {
  display: block;
  min-height: 16px;
  margin-top: 4px;
  color: var(--muted);
  font:
    11px "IBM Plex Sans",
    "Noto Sans SC",
    sans-serif;
  white-space: nowrap;
}
.plot-coefficient .correlation-strength.positive {
  color: var(--green);
}
.plot-coefficient .correlation-strength.negative {
  color: var(--red);
}
.correlation-page {
  --correlation-cool: 59 130 246;
  --correlation-warm: 234 125 45;
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 22px 26px 18px;
  scrollbar-width: thin;
  scrollbar-color: var(--border) transparent;
}
.correlation-header,
.correlation-heading,
.correlation-actions,
.correlation-controls,
.correlation-legend,
.plot-heading,
.plot-footer {
  display: flex;
  align-items: center;
}
.correlation-header {
  justify-content: space-between;
  gap: 16px;
}
.correlation-heading {
  gap: 12px;
}
.correlation-heading > svg {
  color: var(--chart-gold);
  flex-shrink: 0;
}
.correlation-heading h1 {
  font-size: 19px;
  font-weight: 600;
}
.correlation-heading p {
  margin-top: 5px;
  font-size: 11px;
  color: var(--muted);
}
.correlation-actions {
  gap: 10px;
  color: var(--muted);
  font-size: 10px;
}
.correlation-baselines {
  display: flex;
  gap: 20px;
  overflow-x: auto;
  margin-top: 20px;
  border-bottom: 1px solid var(--border);
  scrollbar-width: thin;
}
.correlation-baselines button {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
  white-space: nowrap;
  padding: 11px 2px;
  color: var(--muted);
  border-bottom: 2px solid transparent;
}
.correlation-baselines button.active-baseline {
  color: var(--text);
  border-bottom-color: var(--accent);
}
.correlation-baselines button:hover {
  color: var(--text);
}
.correlation-section-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 20px 0 10px !important;
  font-size: 12px;
  font-weight: 500;
}
.correlation-section-heading span {
  color: var(--muted);
  font-size: 10px;
  font-weight: 400;
}
.pairwise-matrix thead th button {
  padding: 8px 4px;
  white-space: nowrap;
  font-size: 11px;
  color: inherit;
}
.pairwise-matrix tbody th > button {
  padding: 0;
  text-align: left;
  color: inherit;
}
.pairwise-matrix tr.active-baseline th > button {
  color: var(--accent);
}
.correlation-controls {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
  padding: 20px 0 16px;
}
.correlation-periods {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.correlation-periods button {
  min-width: 48px;
  height: 30px;
  border-radius: 4px;
  padding: 0 10px;
  color: var(--muted);
}
.correlation-periods button:hover {
  background: var(--hover);
}
.correlation-legend {
  gap: 8px;
  color: var(--muted);
  font-size: 10px;
}
.correlation-legend > span {
  margin: 0 10px;
}
.correlation-legend i,
.asset-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 2px;
  flex-shrink: 0;
}
.negative-dot {
  background: rgb(var(--correlation-cool));
}
.positive-dot {
  background: rgb(var(--correlation-warm));
}
.correlation-alert {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 0;
  color: var(--red);
}
.correlation-alert button {
  margin-left: auto;
}
.correlation-matrix-scroll {
  overflow-x: auto;
  border-top: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
}
.correlation-matrix {
  border-collapse: separate;
  border-spacing: 0 4px;
  width: 100%;
  min-width: 660px;
  font-size: 11px;
}
.correlation-matrix th {
  font-weight: 400;
}
.correlation-matrix thead th {
  height: 30px;
  color: var(--muted);
}
.correlation-matrix th:first-child {
  width: 200px;
  padding: 0 12px;
  text-align: left;
}
.correlation-matrix tbody th {
  white-space: nowrap;
}
.correlation-matrix .asset-dot {
  margin-right: 8px;
}
.correlation-matrix small {
  display: block;
  padding: 3px 0 0 15px;
  color: var(--muted);
  font:
    9px "IBM Plex Mono",
    monospace;
}
.correlation-matrix td {
  padding: 0 3px;
  text-align: center;
}
.correlation-matrix td button {
  display: grid;
  place-items: center;
  width: 100%;
  height: 40px;
  min-width: 56px;
  padding: 0 5px;
  border-radius: 3px;
  font:
    500 12px "IBM Plex Mono",
    monospace;
}
.correlation-matrix td button:hover {
  outline: 1px solid var(--accent);
  outline-offset: -1px;
}
.correlation-matrix thead .active-period {
  color: var(--accent);
}
.correlation-matrix td.active-period {
  box-shadow: inset 0 -2px var(--accent);
}
.unavailable {
  color: var(--muted);
  font:
    10px "Noto Sans SC",
    sans-serif;
}
.correlation-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
  color: var(--muted);
  font-size: 11px;
}
.correlation-plots {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  margin-top: 22px;
  gap: 22px;
}
.correlation-plot {
  min-width: 0;
  padding-top: 14px;
  border-top: 1px solid var(--border);
}
.plot-heading {
  justify-content: space-between;
  gap: 8px;
}
.plot-heading h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 500;
}
.plot-heading div > span {
  display: block;
  margin-top: 5px;
  color: var(--muted);
  font:
    9px "IBM Plex Mono",
    "Noto Sans SC",
    monospace;
}
.plot-coefficient {
  text-align: right;
  flex-shrink: 0;
}
.plot-coefficient small {
  color: var(--muted);
  font:
    9px "IBM Plex Mono",
    monospace;
}
.plot-coefficient strong {
  display: block;
  min-width: 78px;
  margin-top: 3px;
  font:
    500 21px "IBM Plex Mono",
    monospace;
}
.scatter-frame {
  position: relative;
  aspect-ratio: 440 / 250;
  margin-top: 16px;
}
.scatter-frame svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
}
.scatter-grid line {
  stroke: var(--border);
  stroke-width: 0.7;
}
.scatter-grid .zero-line {
  stroke: var(--muted);
  stroke-opacity: 0.65;
  stroke-dasharray: 3 3;
}
.scatter-grid text {
  fill: var(--muted);
  font:
    9px "IBM Plex Mono",
    monospace;
}
.axis-label {
  fill: var(--muted);
  font:
    10px "IBM Plex Sans",
    "Noto Sans SC",
    sans-serif;
}
.scatter-point {
  fill-opacity: 0.5;
}
.scatter-point:hover {
  fill-opacity: 1;
  stroke: var(--text);
  stroke-width: 1;
}
.regression-line {
  stroke-width: 1.8;
  stroke-dasharray: 5 4;
  pointer-events: none;
}
.scatter-message {
  position: absolute;
  inset: 20% 12%;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  color: var(--muted);
  text-align: center;
  overflow-wrap: anywhere;
  background: var(--bg);
}
.plot-footer {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 5px;
  min-height: 26px;
  color: var(--muted);
  font-size: 9px;
}
.correlation-source {
  margin-top: 24px;
  padding-top: 12px;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 10px;
  line-height: 1.8;
}
.correlation-placeholder {
  display: block;
  height: 9px;
  width: 36px;
  border-radius: 2px;
  background: var(--border);
  animation: correlation-pulse 1.2s ease-in-out infinite alternate;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
.spinning {
  animation: correlation-spin 1s linear infinite;
}
@keyframes correlation-spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes correlation-pulse {
  to {
    opacity: 0.35;
  }
}
@media (max-width: 1200px) {
  .correlation-plots {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 700px) {
  .correlation-page {
    padding: 16px 12px;
  }
  .correlation-plots {
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
  }
  .correlation-actions > span {
    display: none;
  }
  .correlation-heading h1 {
    font-size: 17px;
  }
  .correlation-heading p {
    font-size: 10px;
  }
  .correlation-controls {
    gap: 12px;
  }
  .correlation-periods {
    width: 100%;
    gap: 2px;
  }
  .correlation-periods button {
    min-width: 0;
    flex: 1;
    padding: 0 4px;
    font-size: 11px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinning,
  .correlation-placeholder {
    animation: none;
  }
}
</style>
