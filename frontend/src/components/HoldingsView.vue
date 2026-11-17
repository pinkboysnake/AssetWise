<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { X } from "lucide-vue-next";
import HoldingsPie from "./HoldingsPie.vue";
import {
  fetchHoldings,
  fetchStockData,
  saveHoldings,
} from "../api/stockService";
import { number, price, signed, signedPct, ticker } from "../format";
import { SYMBOL_NAMES, isValidSymbol } from "../symbols";

defineProps({ theme: { type: String, default: "dark" } });
const emit = defineEmits(["notify"]);

const DEFAULT_ASSETS = [
  { symbol: "BTC-USD", name: "比特币", color: "#f7931a", unit: "BTC" },
  { symbol: "^NDX", name: "纳斯达克100", color: "#5288ff", unit: "份" },
  { symbol: "GLD", name: "黄金", color: "#ffd700", unit: "份" },
  { symbol: "SOL-USD", name: "Solana", color: "#9945ff", unit: "SOL" },
  { symbol: "ETH-USD", name: "以太坊", color: "#627eea", unit: "ETH" },
  { symbol: "HYPE32196-USD", name: "Hyperliquid", color: "#50d2c1", unit: "HYPE" },
  { symbol: "DOGE-USD", name: "狗狗币", color: "#c2a633", unit: "DOGE" },
  { symbol: "PEPE24478-USD", name: "Pepe", color: "#4ec94e", unit: "PEPE" },
  { symbol: "USDT-USD", name: "泰达币", color: "#26a17b", unit: "USDT" },
  // 稳定币：取不到行情时按 1 美元计
  {
    symbol: "RWUSD",
    quote: "RWUSD-USD",
    name: "RWUSD",
    color: "#4dd0e1",
    unit: "RWUSD",
    stable: true,
  },
];
const PALETTE = [
  "#ef5350",
  "#ab47bc",
  "#29b6f6",
  "#66bb6a",
  "#ffa726",
  "#8d6e63",
  "#78909c",
  "#ec407a",
];
const QUOTE_CACHE_KEY = "assetwise.holdings.quotes";
const REFRESH_MS = 30000;
const FX = "CNY=X";

const quantities = ref({});
const additions = ref({});
const currencies = ref({});
const quotes = ref(readJson(QUOTE_CACHE_KEY));
const staleCodes = ref([]);
const amountDrafts = ref({});
const newSymbol = ref("");
const newCurrency = ref("USD");
const adding = ref(false);
let synced = false;
let snapshot = "";
let saveTimer;
let pollTimer;
let disposed = false;

function readJson(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") || {};
  } catch {
    return {};
  }
}

const isDefault = (symbol) =>
  DEFAULT_ASSETS.some((asset) => asset.symbol === symbol);
const quoteCode = (asset) => asset.quote || asset.symbol;
const assets = computed(() => {
  const custom = [
    ...new Set([
      ...Object.keys(currencies.value),
      ...Object.keys(quantities.value),
      ...Object.keys(additions.value),
    ]),
  ].filter((symbol) => !isDefault(symbol));
  return [
    ...DEFAULT_ASSETS,
    ...custom.map((symbol, index) => ({
      symbol,
      name: SYMBOL_NAMES[symbol] || symbol,
      color: PALETTE[index % PALETTE.length],
      unit: symbol.endsWith("-USD") ? symbol.slice(0, -4) : "份",
      currency: currencies.value[symbol] || "USD",
      custom: true,
    })),
  ];
});
const nameOf = (code) =>
  code === FX
    ? "美元兑人民币汇率"
    : assets.value.find((asset) => quoteCode(asset) === code)?.name || code;

function payload() {
  return JSON.stringify({
    quantities: quantities.value,
    additions: additions.value,
    currencies: currencies.value,
  });
}
async function saveNow() {
  clearTimeout(saveTimer);
  const body = payload();
  if (!synced || body === snapshot) return;
  try {
    await saveHoldings(JSON.parse(body));
    snapshot = body;
  } catch (error) {
    console.error("Error saving holdings:", error);
    emit("notify", "持仓数据保存失败，请稍后重试");
  }
}
function scheduleSave() {
  if (!synced) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 600);
}
watch([quantities, additions, currencies], scheduleSave, { deep: true });

function migrateLegacyHoldings() {
  const legacyQuantities = readJson("assetwise.holdings.qty");
  const legacyAdditions = readJson("assetwise.holdings.add");
  const serverEmpty =
    !Object.keys(quantities.value).length &&
    !Object.keys(additions.value).length;
  if (serverEmpty) {
    const hasData =
      Object.values(legacyQuantities).some((value) => Number(value) > 0) ||
      Object.values(legacyAdditions).some((value) => Number(value) > 0);
    if (hasData) {
      quantities.value = legacyQuantities;
      additions.value = legacyAdditions;
      emit("notify", "已将本地持仓数据迁移到服务器");
    }
  }
  localStorage.removeItem("assetwise.holdings.qty");
  localStorage.removeItem("assetwise.holdings.add");
}
function migrateLegacyAmounts() {
  const legacy = readJson("assetwise.holdings");
  if (!Object.keys(legacy).length) return;
  localStorage.removeItem("assetwise.holdings");
  if (Object.keys(quantities.value).length) return;
  const converted = {};
  for (const [symbol, amount] of Object.entries(legacy)) {
    const close = quotes.value[symbol]?.close;
    if (close && Number(amount) > 0)
      converted[symbol] = Math.round((Number(amount) / close) * 1e6) / 1e6;
  }
  if (Object.keys(converted).length) {
    quantities.value = converted;
    emit("notify", "已将本地持仓数据迁移到服务器");
  }
}

async function loadHoldings() {
  try {
    const response = await fetchHoldings();
    if (disposed) return;
    const data = response.data || {};
    quantities.value = data.quantities || {};
    additions.value = data.additions || {};
    currencies.value = data.currencies || {};
    migrateLegacyHoldings();
    if (Object.keys(quotes.value).length) migrateLegacyAmounts();
  } catch (error) {
    console.error("Error loading holdings:", error);
    emit("notify", "持仓数据加载失败，请检查后端服务");
  } finally {
    synced = true;
    snapshot = payload();
  }
}

const isHourly = (code) => code.endsWith("-USD") || code.endsWith("=X");
function previousClose(rows) {
  if (rows.length <= 1) return rows.at(-1).close;
  const last = rows.at(-1);
  if (last.ts === undefined) return rows.at(-2).close;
  const target = last.ts - 86400;
  let prev = rows[0];
  for (const row of rows) if (row.ts <= target) prev = row;
  return prev.close;
}
// 小时线失败时退回日线（后端日线可回退数据库存量），都失败返回 null
async function fetchQuote(code) {
  for (const interval of isHourly(code) ? ["1h", "1d"] : ["1d"]) {
    try {
      const response = await fetchStockData(code, "5d", interval);
      const rows = response.data?.data || [];
      if (rows.length)
        return {
          close: rows.at(-1).close,
          prev: previousClose(rows),
          at: Date.now(),
        };
    } catch {
      // 继续尝试下一种周期
    }
  }
  return null;
}
async function loadPrices() {
  const codes = [FX, ...new Set(assets.value.map(quoteCode))];
  const results = await Promise.all(codes.map(fetchQuote));
  if (disposed) return;
  const next = { ...quotes.value };
  const stale = [];
  codes.forEach((code, index) => {
    if (results[index]) next[code] = results[index];
    else stale.push(code);
  });
  quotes.value = next;
  staleCodes.value = stale;
  localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify(next));
  amountDrafts.value = {};
  if (synced) migrateLegacyAmounts();
}
const timeText = (at) =>
  new Date(at).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const staleText = computed(() =>
  staleCodes.value
    .map((code) => {
      const cached = quotes.value[code];
      return cached?.at
        ? `${nameOf(code)}（沿用 ${timeText(cached.at)} 的价格）`
        : `${nameOf(code)}（无缓存）`;
    })
    .join("、"),
);

const items = computed(() => {
  const fx = quotes.value[FX];
  return assets.value.map((asset) => {
    const quote =
      quotes.value[quoteCode(asset)] ||
      (asset.stable ? { close: 1, prev: 1 } : null);
    const cny = asset.currency === "CNY";
    const rate = cny ? 1 : fx?.close || 0;
    const prevRate = cny ? 1 : fx?.prev || rate;
    const quantity = Number(quantities.value[asset.symbol]) || 0;
    const unitPrice = quote && rate ? quote.close * rate : 0;
    const prevPrice =
      quote && prevRate ? (quote.prev ?? quote.close) * prevRate : unitPrice;
    const amount = unitPrice ? quantity * unitPrice : 0;
    const prevAmount = prevPrice ? quantity * prevPrice : 0;
    const dayPnl = prevAmount ? amount - prevAmount : 0;
    return {
      ...asset,
      amount,
      quantity,
      price: unitPrice,
      prevPrice,
      dayPnl,
      dayPct: prevAmount ? (dayPnl / prevAmount) * 100 : 0,
      value: amount,
    };
  });
});
const priceCny = (symbol) =>
  items.value.find((item) => item.symbol === symbol)?.price || 0;
const normalizeQuantity = (quantity) =>
  Math.round((quantity + Number.EPSILON) * 1e6) / 1e6;
function setQuantity(symbol, value) {
  delete amountDrafts.value[symbol];
  const quantity = Number(value);
  quantities.value[symbol] =
    Number.isFinite(quantity) && quantity > 0 ? quantity : null;
}
function setAmount(symbol, value) {
  amountDrafts.value[symbol] = value;
  const unitPrice = priceCny(symbol);
  const amount = Number(value);
  quantities.value[symbol] =
    unitPrice && Number.isFinite(amount) && amount > 0
      ? normalizeQuantity(amount / unitPrice)
      : null;
}
function applyAddition(symbol) {
  const addition = Number(additions.value[symbol]);
  const unitPrice = priceCny(symbol);
  if (!unitPrice || !Number.isFinite(addition) || addition <= 0) return;
  const current = Number(quantities.value[symbol]) || 0;
  delete amountDrafts.value[symbol];
  quantities.value[symbol] = current + addition / unitPrice;
  additions.value[symbol] = null;
}

async function addAsset() {
  const symbol = newSymbol.value.trim().toUpperCase();
  if (!isValidSymbol(symbol)) {
    emit("notify", "代码格式不正确，请输入 Yahoo 代码，如 AAPL、600519.SS");
    return;
  }
  if (assets.value.some((asset) => asset.symbol === symbol)) {
    emit("notify", "该资产已在列表中");
    return;
  }
  adding.value = true;
  const quote = await fetchQuote(symbol);
  adding.value = false;
  if (disposed) return;
  if (!quote) {
    emit("notify", `获取 ${symbol} 行情失败，请检查代码`);
    return;
  }
  quotes.value = { ...quotes.value, [symbol]: quote };
  currencies.value = { ...currencies.value, [symbol]: newCurrency.value };
  newSymbol.value = "";
}
function removeAsset(symbol) {
  const { [symbol]: _currency, ...rest } = currencies.value;
  currencies.value = rest;
  delete quantities.value[symbol];
  delete additions.value[symbol];
}

const total = computed(() =>
  items.value.reduce((sum, item) => sum + item.value, 0),
);
const pieItems = computed(() =>
  items.value.map((item) => ({
    ...item,
    percent: total.value ? (item.value / total.value) * 100 : 0,
  })),
);
const addTotal = computed(() =>
  assets.value.reduce(
    (sum, asset) => sum + (Number(additions.value[asset.symbol]) || 0),
    0,
  ),
);
const activeCount = computed(
  () => pieItems.value.filter((item) => item.value > 0).length,
);
const topAsset = computed(
  () =>
    [...pieItems.value]
      .filter((item) => item.value > 0)
      .sort((left, right) => right.value - left.value)[0] || null,
);
const dayPnl = computed(() =>
  items.value.reduce((sum, item) => sum + (item.dayPnl || 0), 0),
);
const prevTotal = computed(() =>
  items.value.reduce(
    (sum, item) => sum + (item.prevPrice ? item.quantity * item.prevPrice : 0),
    0,
  ),
);
const dayPct = computed(() =>
  prevTotal.value ? (dayPnl.value / prevTotal.value) * 100 : 0,
);
const hasDayChange = computed(() => prevTotal.value > 0);
const dayClass = computed(() =>
  dayPnl.value > 0 ? "positive" : dayPnl.value < 0 ? "negative" : "",
);

onMounted(() => {
  loadHoldings();
  loadPrices();
  pollTimer = setInterval(() => {
    if (!document.hidden) loadPrices();
  }, REFRESH_MS);
});
onUnmounted(() => {
  disposed = true;
  clearInterval(pollTimer);
  saveNow();
});
</script>

<template>
  <div class="holdings-view">
    <div class="holdings-heading">
      <h2>持仓分析</h2>
      <span
        >输入各资产持仓数量或金额（人民币）· 按最新价与 USD/CNY 汇率双向换算 ·
        饼图展示金额占比 · 仅用于研究，非投资建议</span
      >
    </div>
    <p v-if="staleText" class="holdings-warning" role="status">
      行情获取失败：{{ staleText }}
    </p>
    <div class="holdings-layout">
      <section class="holdings-pie-card">
        <HoldingsPie :items="pieItems" :total="total" :theme="theme" />
        <div class="holdings-pie-summary">
          <span>持有 {{ activeCount }} 个资产</span
          ><template v-if="topAsset"
            ><span>最大持仓 {{ topAsset.name }}</span
            ><span class="positive"
              >{{ topAsset.percent.toFixed(1) }}%</span
            ></template
          ><template v-if="hasDayChange"
            ><span>今日盈亏</span
            ><span :class="dayClass"
              >{{ signed(dayPnl) }} 元 ({{ signedPct(dayPct) }})</span
            ></template
          >
        </div>
      </section>
      <section class="holdings-editor">
        <div class="holdings-editor-head">
          <span>资产</span><span>持仓数量</span><span>最新价（人民币）</span
          ><span>今日涨跌</span><span>持仓金额（人民币）</span
          ><span>加仓金额（人民币）</span><span>占比</span>
        </div>
        <div
          v-for="item in pieItems"
          :key="item.symbol"
          class="holdings-editor-row"
        >
          <span class="asset-cell"
            ><i :style="{ background: item.color }"></i><b>{{ item.name }}</b
            ><small
              >{{ ticker(item.symbol)
              }}{{ item.currency === "CNY" ? " · 人民币" : "" }}</small
            ><button
              v-if="item.custom"
              class="asset-remove"
              :disabled="item.quantity > 0"
              :title="item.quantity > 0 ? '清空持仓数量后可移除' : '移除该资产'"
              :aria-label="`移除 ${item.name}`"
              @click="removeAsset(item.symbol)"
            >
              <X :size="12" /></button
          ></span>
          <label class="qty-cell"
            ><input
              type="number"
              min="0"
              step="any"
              :value="quantities[item.symbol]"
              @input="setQuantity(item.symbol, $event.target.value)"
              :aria-label="`${item.name} 持仓数量`"
              placeholder="0"
            /><span>{{ item.unit }}</span></label
          >
          <span class="price-cell">{{
            item.price ? price(item.price) : "—"
          }}</span>
          <span
            class="day-cell"
            :class="
              item.dayPnl > 0 ? 'positive' : item.dayPnl < 0 ? 'negative' : ''
            "
          >
            <template v-if="item.prevPrice">
              <b>{{ signedPct(item.dayPct) }}</b
              ><small>{{ signed(item.dayPnl) }} 元</small>
            </template>
            <template v-else>—</template>
          </span>
          <label class="qty-cell"
            ><input
              type="number"
              min="0"
              step="any"
              :value="
                amountDrafts[item.symbol] ??
                (item.amount ? item.amount.toFixed(2) : '')
              "
              :disabled="!item.price"
              @input="setAmount(item.symbol, $event.target.value)"
              :aria-label="`${item.name} 持仓金额`"
              placeholder="0"
            /><span>元（人民币）</span></label
          >
          <label class="qty-cell"
            ><input
              type="number"
              min="0"
              step="any"
              v-model.number="additions[item.symbol]"
              :disabled="!item.price"
              @keydown.enter.prevent="applyAddition(item.symbol)"
              :aria-label="`${item.name} 加仓金额`"
              placeholder="0"
            /><span>元（人民币）</span></label
          >
          <span class="pct-cell">{{ item.percent.toFixed(1) }}%</span>
        </div>
        <form class="holdings-add" @submit.prevent="addAsset">
          <input
            v-model="newSymbol"
            type="text"
            maxlength="16"
            placeholder="添加资产：输入 Yahoo 代码，如 AAPL、600519.SS"
            aria-label="新资产代码"
          />
          <select v-model="newCurrency" aria-label="计价币种">
            <option value="USD">美元计价</option>
            <option value="CNY">人民币计价</option>
          </select>
          <button type="submit" :disabled="adding || !newSymbol.trim()">
            {{ adding ? "校验中…" : "添加" }}
          </button>
        </form>
        <div class="holdings-editor-total">
          <span>合计持仓金额</span
          ><strong>{{ number(total) }} 元（人民币）</strong>
        </div>
        <div class="holdings-editor-total add-total">
          <span>合计加仓金额</span
          ><strong>{{ number(addTotal) }} 元（人民币）</strong>
        </div>
        <div class="holdings-editor-total day-total">
          <span>今日持仓盈亏</span
          ><strong v-if="hasDayChange" :class="dayClass"
            >{{ signed(dayPnl) }} 元 ({{ signedPct(dayPct) }})</strong
          ><strong v-else>—</strong>
        </div>
        <p class="holdings-editor-note">
          数量与金额均可输入、按最新价与汇率双向换算 · 加仓金额输入后按 Enter
          加入持仓，其余不计入占比 ·
          今日涨跌按最新价与上一交易日收盘价计算（加密货币与汇率按 24
          小时前价格，含汇率变动）· 数据自动保存到服务器（换设备可见） · 价格与
          USD/CNY 汇率来自 Yahoo Finance，每 30
          秒自动更新，获取失败时沿用上次成功的价格
        </p>
      </section>
    </div>
  </div>
</template>
