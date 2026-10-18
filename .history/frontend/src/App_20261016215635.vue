<script setup>
import { onMounted, onUnmounted, ref } from "vue";
import { LoaderCircle, RefreshCw } from "lucide-vue-next";
import CandleChart from "./components/CandleChart.vue";
import { fetchStockData } from "./api/stockService";

const bars = ref([]);
const loading = ref(true);
const error = ref("");
let disposed = false;

async function load() {
  loading.value = true;
  error.value = "";
  try {
    const response = await fetchStockData("^NDX", "1y");
    if (disposed) return;
    const unique = new Map();
    for (const row of response.data?.data || []) {
      if (
        /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
        [row.open, row.high, row.low, row.close].every(Number.isFinite)
      ) {
        unique.set(row.date, {
          ...row,
          volume: Number.isFinite(row.volume) ? row.volume : 0,
        });
      }
    }
    const data = [...unique.values()].sort((left, right) =>
      left.date.localeCompare(right.date),
    );
    if (!data.length) throw new Error("NAS100 暂无可用行情");
    bars.value = data;
  } catch (failure) {
    if (!disposed)
      error.value = failure instanceof Error ? failure.message : "行情加载失败";
  } finally {
    if (!disposed) loading.value = false;
  }
}

onMounted(load);
onUnmounted(() => {
  disposed = true;
});
</script>

<template>
  <main class="nas100-chart" aria-label="NAS100 蜡烛图">
    <CandleChart
      :bars="bars"
      theme="light"
      show-average
      :average-periods="[20, 60, 120]"
      aria-label="NAS100 日线蜡烛图"
    />
    <h1>NAS100 <span>1D</span></h1>
    <div
      v-if="loading || error"
      class="chart-state"
      :role="error ? 'alert' : 'status'"
    >
      <template v-if="loading">
        <LoaderCircle :size="22" class="loading-icon" aria-hidden="true" />
        <span>正在加载 NAS100</span>
      </template>
      <template v-else>
        <span>{{ error }}</span>
        <button type="button" @click="load">
          <RefreshCw :size="16" aria-hidden="true" />重新加载
        </button>
      </template>
    </div>
  </main>
</template>

<style>
@import url("https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&display=swap");

* {
  box-sizing: border-box;
}
html,
body,
#app {
  margin: 0;
  width: 100%;
  height: 100%;
}
body {
  background: #ffffff;
}
.nas100-chart {
  position: relative;
  width: 100%;
  height: 100dvh;
  overflow: hidden;
  background: #ffffff;
  color: #242832;
  font-family: "IBM Plex Mono", Consolas, monospace;
  letter-spacing: 0;
}
.nas100-chart h1 {
  position: absolute;
  top: 18px;
  left: 20px;
  z-index: 1;
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  line-height: 24px;
  pointer-events: none;
}
.nas100-chart h1 span {
  margin-left: 10px;
  color: #6b7280;
  font-size: 11px;
  font-weight: 400;
}
.chart-state {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 24px;
  background: #ffffff;
  color: #6b7280;
  text-align: center;
  font-size: 13px;
  overflow-wrap: anywhere;
}
.chart-state button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid #e3e5e9;
  border-radius: 4px;
  background: transparent;
  color: #242832;
  font: inherit;
  cursor: pointer;
}
.chart-state button:hover {
  background: #edf0f5;
}
.chart-state button:focus-visible {
  outline: 2px solid #2962ff;
  outline-offset: 3px;
}
.loading-icon {
  animation: spin 1.2s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .loading-icon {
    animation: none;
  }
}
</style>
