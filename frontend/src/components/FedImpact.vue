<script setup>
import { computed, onMounted, ref, shallowRef } from "vue";
import { fetchCorrelationHistory } from "../api/stockService";
import { decisionReturns, decisionTrend, eventAssetCorrelations, impactWindows, policyCorrelations, rateDecisions } from "../fedImpact";
import FedReturnChart from "./FedReturnChart.vue";
import FedTrendChart from "./FedTrendChart.vue";

const assets = [
  { symbol: "^NDX", name: "纳斯达克100", short: "NAS100", hike: "折现率上升，远期利润的现值下降，成长股估值更容易承压。", cut: "折现率下降有利于成长股估值；若盈利预期大幅下修，指数仍可能下跌。" },
  { symbol: "^GSPC", name: "标普500", short: "S&P 500", hike: "融资成本上升可能压低企业利润；若需求仍强，盈利增长可抵消部分压力。", cut: "借贷成本下降有利于投资与消费，但衰退型降息未必能抵消盈利下滑。" },
  { symbol: "GLD", name: "黄金", short: "GLD · 美元计价 ETF", hike: "若实际利率上升，持有无息黄金的机会成本增加；避险买盘可能抵消这一影响。", cut: "若实际利率随之下降，黄金的机会成本降低；若通胀预期降得更快，则未必受益。" },
  { symbol: "DX-Y.NYB", name: "美元指数", short: "DXY", hike: "相对其他经济体的利差扩大，通常支撑美元；若加息早已被定价，美元也可能回落。", cut: "利差收窄通常削弱美元吸引力；若其他央行降息更多，或避险需求上升，美元仍可能走强。" },
];
const selected = ref(rateDecisions[0]);
const history = shallowRef({});
const errors = ref({});
const loading = ref(false);
const failure = ref("");
const symbols = assets.map(a => a.symbol);
const trend = computed(() => decisionTrend(history.value, symbols, selected.value.date));
const correlationPanels = computed(() => [
  {
    title: "历次决议：调息幅度与资产涨跌",
    note: `截至 ${selected.value.date} 收盘，每次决议为一个样本。加息为正基点、降息为负基点；各窗口只计入截至当日已有完整收益的决议。`,
    headers: impactWindows.map(w => w.label),
    matrix: policyCorrelations(history.value, symbols, selected.value.date),
  },
  {
    title: "本次决议：四类资产之间的联动",
    note: `${selected.value.date} 决议前 5 至后 20 个交易日，每个交易日为一个样本。仅比较两项资产在相同起止日的单日收盘收益，不使用累计涨跌。`,
    headers: assets.map(a => a.name),
    matrix: eventAssetCorrelations(trend.value, symbols),
  },
]);
const rows = computed(() => assets.map(asset => ({
  ...asset, error: errors.value[asset.symbol],
  values: decisionReturns(history.value[asset.symbol] ?? [], selected.value.date),
})));
async function load() {
  loading.value = true;
  failure.value = "";
  try {
    const data = await fetchCorrelationHistory();
    history.value = data.history;
    errors.value = data.errors;
  } catch (error) {
    failure.value = error.message || "行情加载失败";
  } finally {
    loading.value = false;
  }
}
onMounted(load);
</script>

<template>
  <main class="fed-impact">
    <h1>美联储利率决议复盘</h1>
    <p>比较四类资产在同一次加息或降息前后的表现。决议日指美东时间的公告日，不是利率生效日。</p>
    <section>
      <h2>历史涨跌对比</h2>
      <div class="controls">
        <label>选择决议
          <select v-model="selected">
            <option v-for="item in rateDecisions" :key="item.date" :value="item">
              {{ item.date }} · {{ item.bp > 0 ? "加息" : "降息" }} {{ Math.abs(item.bp) }} 基点
            </option>
          </select>
        </label>
        <span>调整后目标区间 <strong>{{ selected.range }}%</strong></span>
        <a :href="`https://www.federalreserve.gov/newsevents/pressreleases/monetary${selected.date.replaceAll('-', '')}a.htm`" target="_blank" rel="noopener noreferrer">查看美联储声明 ↗</a>
        <button class="tool-button" :disabled="loading" @click="load">刷新行情</button>
      </div>
      <p v-if="loading" role="status">正在加载历史行情…</p>
      <p v-else-if="failure" role="alert">无法加载历史行情：{{ failure }}</p>
      <template v-else>
        <FedReturnChart :rows="rows" />
        <FedTrendChart :days="trend" :assets="assets" />
      </template>
      <p>数据：Yahoo Finance 日线。按各资产可用交易日的收盘价计算；前 5 日截至决议前一交易日，当日与前收盘比较，后 5 / 20 日从决议日收盘起算。缺少决议日或窗口端点时显示「—」。黄金以 GLD 跟踪，不是现货报价。</p>
    </section>
    <section v-if="!loading && !failure">
      <h2>相关系数分析</h2>
      <p>皮尔逊相关系数 r 介于 −1 和 +1 之间：正值表示同向，负值表示反向，接近 0 表示线性关系弱。n 为有效样本数；小样本容易受单次事件影响，相关不等于因果。</p>
      <div class="heat-key" aria-label="两张热力图共用的色阶">
        <span>−1 负相关</span><span>0</span><span>+1 正相关</span>
      </div>
      <p>蓝色表示负相关，橙色表示正相关；颜色越深，线性关系越强。斜纹表示无法计算。</p>
      <div v-for="panel in correlationPanels" :key="panel.title" class="correlations">
        <h3>{{ panel.title }}</h3>
        <p>{{ panel.note }}</p>
        <table :aria-label="panel.title">
          <thead><tr><th scope="col">资产</th><th v-for="header in panel.headers" :key="header" scope="col">{{ header }}</th></tr></thead>
          <tbody><tr v-for="(row, i) in panel.matrix" :key="symbols[i]">
            <th scope="row">{{ assets[i].name }}</th>
            <td v-for="(cell, j) in row" :key="panel.headers[j]"
              :class="{ unavailable: cell.coefficient === null }"
              :style="cell.coefficient === null ? null : {
                '--heat-color': cell.coefficient < 0 ? 'var(--heat-neg)' : 'var(--heat-pos)',
                '--heat-weight': `${100 * Math.abs(cell.coefficient)}%`,
              }">
              <strong>{{ cell.coefficient === null ? "—" : `${cell.coefficient > 0 ? '+' : ''}${cell.coefficient.toFixed(2)}` }}</strong>
              <small>n={{ cell.count }} {{ cell.reason }}</small>
            </td>
          </tr></tbody>
        </table>
      </div>
    </section>
    <section>
      <h2>{{ selected.bp > 0 ? "加息" : "降息" }}如何传导到市场？</h2>
      <dl><template v-for="a in assets" :key="a.symbol"><dt>{{ a.name }}</dt><dd>{{ selected.bp > 0 ? a.hike : a.cut }}</dd></template></dl>
      <p>市场交易的是决议与预期之间的差异。指引、通胀数据和同期事件也会影响价格，窗口涨跌不能单独归因于利率决议。</p>
    </section>
    <p>事件表为静态整理：2022 年 3 月至 2026 年 9 月的利率调整，不含利率不变的会议。1 基点 = 0.01 个百分点。</p>
  </main>
</template>

<style scoped>
.fed-impact { flex: 1; min-height: 0; overflow: auto; padding: 20px clamp(14px, 3vw, 46px); }
h1 { margin: 0; font-size: 20px; }
h2 { margin: 0 0 14px; font-size: 16px; }
p, dd { line-height: 1.7; }
p, small { color: var(--muted); }
section { margin: 16px 0; padding: 16px; border: 1px solid var(--border); background: var(--surface); border-radius: 6px; }
.controls { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
select { padding: 5px; background: var(--surface); color: var(--text); border: 1px solid var(--border); }
a { color: var(--accent); }
.heat-key, .correlations {
  --heat-neg: color-mix(in srgb, #488dd7 52%, var(--surface));
  --heat-pos: color-mix(in srgb, #d38b39 52%, var(--surface));
}
.heat-key { display: flex; justify-content: space-between; max-width: 320px; padding-top: 14px; background: linear-gradient(90deg, var(--heat-neg), var(--surface), var(--heat-pos)) top / 100% 10px no-repeat; }
.correlations { overflow-x: auto; }
.correlations table { width: 100%; min-width: 480px; max-width: 880px; table-layout: fixed; border-spacing: 3px; }
.correlations th, .correlations td { text-align: center; padding: 8px 4px; font-variant-numeric: tabular-nums; }
.correlations td { height: 58px; border-radius: 4px; border: 1px solid var(--border); background: color-mix(in srgb, var(--heat-color) var(--heat-weight), var(--surface)); }
.correlations td.unavailable { background: repeating-linear-gradient(135deg, transparent 0 6px, color-mix(in srgb, var(--border) 45%, transparent) 6px 8px); }
.correlations strong { font-size: 15px; }
.correlations small { display: block; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 8px 14px; }
dt { font-weight: 600; } dd { margin: 0; }
</style>
