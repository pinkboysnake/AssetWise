<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { fetchStockQuotes } from "../api/stockService";

// Yahoo 的 XXX=X 报价即 1 美元可兑换的 XXX，人民币价格由 CNY=X 交叉换算
const CURRENCIES = [
  { code: "USD", name: "美元", symbol: null, unit: 1 },
  { code: "EUR", name: "欧元", symbol: "EUR=X", unit: 1 },
  { code: "HKD", name: "港币", symbol: "HKD=X", unit: 1 },
  { code: "JPY", name: "日元", symbol: "JPY=X", unit: 100 },
  { code: "KRW", name: "韩元", symbol: "KRW=X", unit: 100 },
  { code: "TWD", name: "新台币", symbol: "TWD=X", unit: 1 },
  { code: "AUD", name: "澳元", symbol: "AUD=X", unit: 1 },
  { code: "SGD", name: "新加坡元", symbol: "SGD=X", unit: 1 },
];
const CNY = "CNY=X";
const SYMBOLS = [CNY, ...CURRENCIES.map((item) => item.symbol).filter(Boolean)];
const REFRESH_MS = 30000;

// Windows 不渲染国旗 emoji，用内联的简化 SVG（viewBox 30×20，常量字符串）
const dots = (count, cx, cy, radius, size, fill, offset = 0) =>
  Array.from({ length: count }, (_, i) => {
    const angle = offset + (i * 2 * Math.PI) / count;
    return `<circle cx="${(cx + radius * Math.sin(angle)).toFixed(2)}" cy="${(cy - radius * Math.cos(angle)).toFixed(2)}" r="${size}" fill="${fill}"/>`;
  }).join("");
const trigram = (x, y, angle) =>
  `<g transform="translate(${x} ${y}) rotate(${angle})" fill="#000">${[
    -1.4, -0.2, 1,
  ]
    .map((at) => `<rect x="-2" y="${at}" width="4" height="0.7"/>`)
    .join("")}</g>`;
const FLAGS = {
  USD:
    '<rect width="30" height="20" fill="#fff"/>' +
    Array.from(
      { length: 7 },
      (_, i) =>
        `<rect y="${((i * 40) / 13).toFixed(3)}" width="30" height="${(20 / 13).toFixed(3)}" fill="#b22234"/>`,
    ).join("") +
    '<rect width="12" height="10.77" fill="#3c3b6e"/>',
  EUR:
    '<rect width="30" height="20" fill="#039"/>' +
    dots(12, 15, 10, 6, 0.8, "#fc0"),
  JPY: '<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/>',
  HKD:
    '<rect width="30" height="20" fill="#de2910"/>' +
    dots(5, 15, 10, 3, 2.4, "#fff") +
    dots(5, 15, 10, 2.4, 0.35, "#de2910", Math.PI / 5),
  TWD:
    '<rect width="30" height="20" fill="#fe3b4b"/>' +
    '<rect width="15" height="10" fill="#3b4cc0"/>' +
    Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      const d = 0.22;
      const tipX = (7.5 + 3.85 * Math.sin(a)).toFixed(2);
      const tipY = (5 - 3.85 * Math.cos(a)).toFixed(2);
      const lX = (7.5 + 2.35 * Math.sin(a - d)).toFixed(2);
      const lY = (5 - 2.35 * Math.cos(a - d)).toFixed(2);
      const rX = (7.5 + 2.35 * Math.sin(a + d)).toFixed(2);
      const rY = (5 - 2.35 * Math.cos(a + d)).toFixed(2);
      return `<polygon points="${tipX},${tipY} ${lX},${lY} ${rX},${rY}" fill="#fff"/>`;
    }).join("") +
    '<circle cx="7.5" cy="5" r="2.0" fill="#fff"/>',
  KRW:
    '<rect width="30" height="20" fill="#fff"/>' +
    '<path d="M10 10a5 5 0 0 1 10 0z" fill="#cd2e3a"/><path d="M10 10a5 5 0 0 0 10 0z" fill="#0047a0"/>' +
    '<circle cx="12.5" cy="10" r="2.5" fill="#cd2e3a"/><circle cx="17.5" cy="10" r="2.5" fill="#0047a0"/>' +
    trigram(5.5, 4, -56.3) +
    trigram(24.5, 4, 56.3) +
    trigram(5.5, 16, 56.3) +
    trigram(24.5, 16, -56.3),
  AUD:
    '<rect width="30" height="20" fill="#012169"/>' +
    '<path d="M0 0L15 10M15 0L0 10" stroke="#fff" stroke-width="2"/>' +
    '<path d="M0 0L15 10M15 0L0 10" stroke="#c8102e" stroke-width="0.7"/>' +
    '<path d="M7.5 0V10M0 5H15" stroke="#fff" stroke-width="3"/>' +
    '<path d="M7.5 0V10M0 5H15" stroke="#c8102e" stroke-width="1.8"/>' +
    '<circle cx="7.5" cy="15" r="1.6" fill="#fff"/>' +
    '<circle cx="22.5" cy="16.5" r="1" fill="#fff"/><circle cx="22.5" cy="4" r="1" fill="#fff"/>' +
    '<circle cx="19.5" cy="8.5" r="1" fill="#fff"/><circle cx="26" cy="7.5" r="1" fill="#fff"/>' +
    '<circle cx="24" cy="11" r="0.5" fill="#fff"/>',
  SGD:
    '<rect width="30" height="20" fill="#fff"/><rect width="30" height="10" fill="#ef3340"/>' +
    '<circle cx="6" cy="5" r="3.2" fill="#fff"/><circle cx="7.3" cy="5" r="3" fill="#ef3340"/>' +
    dots(5, 9.4, 5, 1.6, 0.5, "#fff"),
};

const STORE_KEY = "assetwise.fxQuotes";
function readStored() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY)) || {};
  } catch {
    return {};
  }
}

const quotes = ref(readStored());
const loading = ref(false);
const error = ref("");
const updatedAt = ref("");
let timer;

const fixed = (value, places = 4) =>
  Number.isFinite(value) ? value.toFixed(places) : "—";

// 返回 1 美元对应的最新价与前收；USD 自身恒为 1
function usdPair(symbol) {
  if (!symbol) return { close: 1, prev: 1 };
  const quote = quotes.value[symbol];
  if (!quote) return null;
  const prev = Number.isFinite(quote.change) ? quote.close - quote.change : NaN;
  return { close: quote.close, prev, date: quote.date };
}

const rates = computed(() => {
  const cny = usdPair(CNY);
  return CURRENCIES.map((item) => {
    const pair = usdPair(item.symbol);
    if (!cny || !pair) return { ...item };
    const value = (cny.close / pair.close) * item.unit;
    const prev = (cny.prev / pair.prev) * item.unit;
    const change = Number.isFinite(prev) ? value - prev : NaN;
    return {
      ...item,
      value,
      change,
      percent: Number.isFinite(change) && prev ? (change / prev) * 100 : NaN,
      date: String(cny.date || "").slice(0, 10),
    };
  });
});

async function load() {
  if (loading.value) return;
  loading.value = true;
  try {
    const result = await fetchStockQuotes(SYMBOLS);
    // 单个币种取数失败时保留其上次的值
    quotes.value = { ...quotes.value, ...(result.quotes || {}) };
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(quotes.value));
    } catch {}
    updatedAt.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    error.value = "";
  } catch (failure) {
    error.value = failure.message;
  } finally {
    loading.value = false;
  }
}

function poll() {
  if (!document.hidden) load();
}
onMounted(() => {
  load();
  timer = setInterval(poll, REFRESH_MS);
  document.addEventListener("visibilitychange", poll);
});
onBeforeUnmount(() => {
  clearInterval(timer);
  document.removeEventListener("visibilitychange", poll);
});
</script>

<template>
  <section class="fx-view">
    <div class="fx-heading">
      <h2>汇率</h2>
      <span>
        1 单位外币可兑换的人民币（日元、韩元按 100） · 来源 Yahoo Finance · 每
        30 秒刷新
        <template v-if="updatedAt"> · 更新于 {{ updatedAt }}</template>
      </span>
      <button class="fx-button" :disabled="loading" @click="load">
        {{ loading ? "刷新中…" : "刷新" }}
      </button>
    </div>

    <p v-if="error" class="fx-message" role="alert">
      {{ error
      }}<template v-if="Object.keys(quotes).length">（显示上次数据）</template>
    </p>

    <div class="fx-cards">
      <div v-for="item in rates" :key="item.code" class="fx-card">
        <span class="fx-title">
          <svg
            v-if="FLAGS[item.code]"
            class="fx-flag"
            viewBox="0 0 30 20"
            aria-hidden="true"
            v-html="FLAGS[item.code]"
          ></svg>
          <i v-else class="fx-flag fx-flag-text" aria-hidden="true">{{
            item.code.slice(0, 2)
          }}</i>
          {{ item.code }} / CNY · {{ item.name }}
        </span>
        <strong>
          {{ item.unit }} {{ item.name }} = {{ fixed(item.value) }}
          <small>人民币</small>
        </strong>
        <small :class="item.change > 0 ? 'up' : item.change < 0 ? 'down' : ''">
          <template v-if="Number.isFinite(item.percent)">
            {{ item.change > 0 ? "+" : "" }}{{ fixed(item.change) }} ({{
              item.percent > 0 ? "+" : ""
            }}{{ item.percent.toFixed(2) }}%)
          </template>
          <template v-else>—</template>
        </small>
        <small>
          1 人民币 = {{ fixed((1 / item.value) * item.unit) }} {{ item.name }}
          <template v-if="item.date"> · {{ item.date }}</template>
        </small>
      </div>
    </div>
  </section>
</template>

<style scoped>
.fx-view {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 24px 28px;
  background: var(--bg);
  color: var(--text);
}
.fx-heading {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}
.fx-heading h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.fx-heading > span {
  color: var(--muted);
  font-size: 11px;
}
.fx-button {
  margin-left: auto;
  padding: 5px 12px;
  font-size: 11px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.fx-button:hover:not(:disabled) {
  color: var(--accent);
  border-color: var(--accent);
}
.fx-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.fx-message {
  margin: 0 0 10px;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--red);
  background: var(--surface);
  border: 1px solid var(--red);
  border-radius: 4px;
}
.fx-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
  gap: 12px;
}
.fx-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
}
.fx-card > span {
  color: var(--muted);
  font-size: 11px;
}
.fx-title {
  display: flex;
  align-items: center;
  gap: 8px;
}
.fx-flag {
  flex: none;
  width: 30px;
  height: 20px;
  border-radius: 2px;
  box-shadow: 0 0 0 1px var(--border);
}
.fx-flag-text {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
  font-style: normal;
  font-weight: 600;
  background: var(--bg);
}
.fx-card strong {
  font-size: 20px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.fx-card strong small {
  font-size: 12px;
  font-weight: 400;
  color: var(--muted);
}
.fx-card > small {
  font-size: 11px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.fx-card small.up {
  color: var(--green);
}
.fx-card small.down {
  color: var(--red);
}
</style>
