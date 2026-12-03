<script setup>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
} from "lightweight-charts";
import { fetchFedRates, fetchStockData } from "../api/stockService";
import {
  FED_ASSETS,
  FED_PERIODS,
  buildFedDualSeries,
  formatTargetRange,
} from "../fedImpact";
import { number, percentText, price } from "../format";
import { DEFAULT_THEME, themePalette } from "../theme";

const props = defineProps({
  theme: { type: String, default: DEFAULT_THEME },
});

const root = ref(null);
const chartEl = ref(null);
const selectedSymbol = ref(FED_ASSETS[0].symbol);
const selectedPeriodKey = ref("5y");
const priceCache = shallowRef({});
const fedRates = shallowRef({ series: [], current: null });
const loading = ref(true);
const error = ref("");
const hoverDate = ref(null);

let chart = null;
let priceLine = null;
let rateLine = null;
let disposed = false;
let loadToken = 0;

const currentAsset = computed(
  () =>
    FED_ASSETS.find((item) => item.symbol === selectedSymbol.value) ||
    FED_ASSETS[0],
);

const currentPeriod = computed(
  () =>
    FED_PERIODS.find((item) => item.key === selectedPeriodKey.value) ||
    FED_PERIODS.find((item) => item.key === "5y") ||
    FED_PERIODS[0],
);

const dual = computed(() =>
  buildFedDualSeries(
    priceCache.value[selectedSymbol.value] || [],
    fedRates.value.series || [],
    currentPeriod.value,
  ),
);

const currentRateInfo = computed(
  () => fedRates.value.current || dual.value.summary?.currentRate || null,
);

const activePoint = computed(() =>
  hoverDate.value ? dual.value.pointMap.get(hoverDate.value) || null : null,
);

const activeRateDisplay = computed(() => {
  if (activePoint.value && Number.isFinite(activePoint.value.rate)) {
    return formatTargetRange({
      value: activePoint.value.rate,
      lower: activePoint.value.lower,
      upper: activePoint.value.upper,
    });
  }
  return formatTargetRange(currentRateInfo.value);
});

const fixedRate = (val) =>
  Number.isFinite(val) ? `${val.toFixed(2)}%` : "—";

const signedBp = (bp) =>
  Number.isFinite(bp) ? `${bp > 0 ? "+" : ""}${bp} bp` : "—";

function themeColors() {
  const palette = themePalette(props.theme);
  const style = root.value ? getComputedStyle(root.value) : null;
  const get = (name, fallback) =>
    style?.getPropertyValue(name).trim() || fallback;
  return {
    text: get("--muted", palette.muted || "#9aa4b2"),
    grid: get("--chart-grid", "#2a3140"),
    price: palette["chart-blue"] || "#598aff",
    rate: palette["chart-gold"] || "#d39b3b",
  };
}

function renderChart(fit = true) {
  if (!chartEl.value || !dual.value.priceData.length) return;
  const colors = themeColors();

  if (!chart) {
    chart = createChart(chartEl.value, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: colors.text,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      crosshair: { mode: CrosshairMode.Normal },
      leftPriceScale: {
        visible: true,
        borderColor: colors.grid,
        scaleMargins: { top: 0.1, bottom: 0.08 },
      },
      rightPriceScale: {
        visible: true,
        borderColor: colors.grid,
        scaleMargins: { top: 0.1, bottom: 0.08 },
      },
      timeScale: {
        borderColor: colors.grid,
        rightOffset: 3,
      },
    });

    priceLine = chart.addSeries(LineSeries, {
      priceScaleId: "left",
      color: colors.price,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (value) => number(value, 2),
      },
    });

    rateLine = chart.addSeries(LineSeries, {
      priceScaleId: "right",
      color: colors.rate,
      lineWidth: 2,
      lineType: LineType.WithSteps,
      lineStyle: LineStyle.Solid,
      priceLineVisible: true,
      lastValueVisible: true,
      priceFormat: {
        type: "custom",
        minMove: 0.01,
        formatter: (value) => `${value.toFixed(2)}%`,
      },
    });

    chart.subscribeCrosshairMove((param) => {
      hoverDate.value = typeof param.time === "string" ? param.time : null;
    });
  } else {
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: colors.text,
      },
      grid: {
        vertLines: { color: colors.grid },
        horzLines: { color: colors.grid },
      },
      leftPriceScale: { borderColor: colors.grid },
      rightPriceScale: { borderColor: colors.grid },
      timeScale: { borderColor: colors.grid },
    });
    priceLine.applyOptions({ color: colors.price });
    rateLine.applyOptions({ color: colors.rate });
  }

  priceLine.setData(dual.value.priceData);
  rateLine.setData(dual.value.rateData);
  if (fit) {
    chart.timeScale().fitContent();
  }
}

async function fetchSymbolHistory(symbol, force = false) {
  if (!force && priceCache.value[symbol]?.length) {
    return priceCache.value[symbol];
  }
  const response = await fetchStockData(symbol, "20y", "1d", {
    forceRefresh: force,
  });
  const rows = response.data?.data || [];
  priceCache.value = { ...priceCache.value, [symbol]: rows };
  return rows;
}

async function load(force = false) {
  const token = ++loadToken;
  loading.value = true;
  error.value = "";
  try {
    const [rateResult] = await Promise.all([
      force || !fedRates.value.series.length
        ? fetchFedRates({ forceRefresh: force })
        : Promise.resolve(fedRates.value),
      fetchSymbolHistory(selectedSymbol.value, force),
    ]);
    if (disposed || token !== loadToken) return;
    fedRates.value = {
      series: rateResult.series || [],
      current: rateResult.current || null,
    };
    loading.value = false;
    await nextTick();
    renderChart(true);
  } catch (failure) {
    if (disposed || token !== loadToken) return;
    error.value = failure.message || "加载数据失败";
    loading.value = false;
  }
}

async function selectAsset(symbol) {
  if (selectedSymbol.value === symbol) return;
  selectedSymbol.value = symbol;
  hoverDate.value = null;
  if (priceCache.value[symbol]?.length) {
    error.value = "";
    await nextTick();
    renderChart(true);
    return;
  }
  const token = ++loadToken;
  loading.value = true;
  error.value = "";
  try {
    await fetchSymbolHistory(symbol, false);
    if (disposed || token !== loadToken) return;
    loading.value = false;
    await nextTick();
    renderChart(true);
  } catch (failure) {
    if (disposed || token !== loadToken) return;
    error.value = failure.message || "行情加载失败";
    loading.value = false;
  }
}

watch(selectedPeriodKey, () => {
  hoverDate.value = null;
  nextTick(() => renderChart(true));
});

watch(
  () => props.theme,
  () => nextTick(() => renderChart(false)),
);

onMounted(() => load(false));

onBeforeUnmount(() => {
  disposed = true;
  chart?.remove();
  chart = null;
});
</script>

<template>
  <section ref="root" class="fed-view">
    <div class="fed-heading">
      <div class="fed-title-group">
        <h2>美联储利率</h2>
        <span>
          横轴：时间 · 左轴：{{ currentAsset.name }}价格（Yahoo Finance） · 右轴：美联储目标利率（FRED）
        </span>
      </div>

      <div class="fed-actions">
        <div class="fed-segmented" role="group" aria-label="选择标的">
          <button
            v-for="asset in FED_ASSETS"
            :key="asset.symbol"
            :class="{ selected: selectedSymbol === asset.symbol }"
            :aria-pressed="selectedSymbol === asset.symbol"
            @click="selectAsset(asset.symbol)"
          >
            {{ asset.name }}
          </button>
        </div>

        <div class="fed-segmented" role="group" aria-label="历史范围">
          <button
            v-for="item in FED_PERIODS"
            :key="item.key"
            :class="{ selected: selectedPeriodKey === item.key }"
            :aria-pressed="selectedPeriodKey === item.key"
            @click="selectedPeriodKey = item.key"
          >
            {{ item.label }}
          </button>
        </div>

        <button class="fed-refresh" :disabled="loading" @click="load(true)">
          {{ loading ? "加载中…" : "刷新" }}
        </button>
      </div>
    </div>

    <p v-if="error" class="fed-message" role="alert">{{ error }}</p>

    <div v-if="dual.summary" class="fed-cards">
      <div class="fed-card">
        <span class="fed-card-label">
          <i class="dot price-dot"></i>左轴 · {{ currentAsset.name }} ({{ currentAsset.short }})
        </span>
        <strong>
          {{ price(dual.summary.latestPrice) }}
          <small class="unit">{{ currentAsset.unit }}</small>
        </strong>
        <small
          :class="
            (dual.summary.priceChange ?? 0) > 0
              ? 'up'
              : (dual.summary.priceChange ?? 0) < 0
                ? 'down'
                : ''
          "
        >
          近 {{ currentPeriod.label }} {{ percentText(dual.summary.priceChange) }} · 截至 {{ dual.summary.endDate }}
        </small>
      </div>

      <div class="fed-card">
        <span class="fed-card-label">
          <i class="dot rate-dot"></i>右轴 · 目前利率（联邦基金目标利率上限）
        </span>
        <strong>{{ fixedRate(currentRateInfo?.value) }}</strong>
        <small>
          目标区间 {{ formatTargetRange(currentRateInfo) }}
          <template v-if="Number.isFinite(currentRateInfo?.effective)">
            · 有效利率 {{ fixedRate(currentRateInfo.effective) }}
          </template>
          <template v-if="Number.isFinite(dual.summary.rateChangeBp)">
            · 区间变动 {{ signedBp(dual.summary.rateChangeBp) }}
          </template>
        </small>
      </div>

      <div class="fed-card">
        <span class="fed-card-label">对比区间</span>
        <strong>{{ dual.summary.startDate }} → {{ dual.summary.endDate }}</strong>
        <small>共 {{ dual.priceData.length }} 个交易日</small>
      </div>
    </div>

    <div class="fed-chart-panel">
      <div class="fed-chart-bar">
        <span class="axis-badge left">
          <i class="dot price-dot"></i>
          ← 左轴 · {{ currentAsset.name }}价格：
          <strong>{{
            price(activePoint?.price ?? dual.summary?.latestPrice)
          }}</strong>
          {{ currentAsset.unit }}
        </span>

        <span class="hover-date">
          {{ activePoint?.date || dual.summary?.endDate || "" }}
        </span>

        <span class="axis-badge right">
          右轴 · 目前利率：
          <strong>{{ activeRateDisplay }}</strong>
          →
          <i class="dot rate-dot"></i>
        </span>
      </div>

      <div class="fed-chart-wrap">
        <div
          ref="chartEl"
          class="fed-chart"
          role="img"
          :aria-label="`${currentAsset.name}价格与美联储利率双坐标走势图`"
        ></div>
        <div v-if="loading && !dual.priceData.length" class="fed-empty">
          正在加载价格与美联储利率历史数据…
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.fed-view {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px 20px 18px;
  overflow: auto;
}
.fed-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px 16px;
}
.fed-title-group {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
}
.fed-title-group h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.fed-title-group span {
  font-size: 11px;
  color: var(--muted);
}
.fed-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.fed-segmented {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 5px;
  overflow: hidden;
  background: var(--surface);
}
.fed-segmented button {
  padding: 5px 10px;
  font-size: 11px;
  color: var(--muted);
  border-right: 1px solid var(--border);
  cursor: pointer;
}
.fed-segmented button:last-child {
  border-right: 0;
}
.fed-segmented button:hover {
  color: var(--text);
  background: var(--hover);
}
.fed-segmented button.selected {
  color: var(--accent);
  background: var(--accent-soft);
  font-weight: 500;
}
.fed-refresh {
  padding: 5px 12px;
  font-size: 11px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 5px;
  cursor: pointer;
}
.fed-refresh:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.fed-refresh:disabled {
  opacity: 0.6;
  cursor: default;
}
.fed-message {
  margin: 0;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--red);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 5px;
}
.fed-cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
}
.fed-card {
  padding: 11px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-variant-numeric: tabular-nums;
}
.fed-card-label {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--muted);
}
.fed-card strong {
  font: 600 17px "IBM Plex Mono", monospace;
}
.fed-card .unit {
  font: 400 11px "IBM Plex Sans", sans-serif;
  color: var(--muted);
  margin-left: 4px;
}
.fed-card small {
  font-size: 11px;
  color: var(--muted);
}
.fed-card small.up {
  color: var(--green);
}
.fed-card small.down {
  color: var(--red);
}
.dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.price-dot {
  background: var(--chart-blue, #598aff);
}
.rate-dot {
  background: var(--chart-gold, #d39b3b);
}
.fed-chart-panel {
  flex: 1;
  min-height: 380px;
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  overflow: hidden;
}
.fed-chart-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.axis-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.axis-badge strong {
  color: var(--text);
  font-family: "IBM Plex Mono", monospace;
}
.hover-date {
  font-family: "IBM Plex Mono", monospace;
  color: var(--muted);
}
.fed-chart-wrap {
  position: relative;
  flex: 1;
  min-height: 340px;
}
.fed-chart {
  position: absolute;
  inset: 0;
}
.fed-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  font-size: 12px;
  color: var(--muted);
}
</style>
