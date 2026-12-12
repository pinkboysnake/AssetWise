<script setup>
import { computed, onMounted, ref, watch } from "vue";
import {
  AlertCircle,
  ArrowDownUp,
  CheckCircle2,
  Coins,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  Wallet,
} from "lucide-vue-next";
import {
  adjustPaperCash,
  fetchPaperAccount,
  placePaperOrder,
  resetPaperAccount,
} from "../api/paperService";
import { fetchStockQuotes } from "../api/stockService";
import { number, price, signed, signedPct, ticker } from "../format";
import { SYMBOL_NAMES, isValidSymbol } from "../symbols";

const YIELD_INDICES = new Set(["^IRX", "^FVX", "^TNX", "^TYX"]);

const props = defineProps({
  watchlist: { type: Array, default: () => [] },
  allSymbols: { type: Array, default: () => [] },
  activeSymbol: { type: String, default: "^NDX" },
});
const emit = defineEmits(["open-chart"]);

const loading = ref(true);
const quotesLoading = ref(false);
const submitting = ref(false);
const error = ref("");
const notice = ref("");

const account = ref({
  initial_cash: 100000,
  cash: 100000,
  commission_rate: 0.001,
});
const positions = ref([]);
const orders = ref([]);
const realizedPnlTotal = ref(0);
const quotes = ref({});

const initialSym =
  props.activeSymbol && !YIELD_INDICES.has(props.activeSymbol)
    ? props.activeSymbol
    : "^NDX";
const orderSymbol = ref(initialSym);
const customSymbolInput = ref(initialSym);
const symbolDropdownOpen = ref(false);
const symbolHighlightIndex = ref(0);
const orderSide = ref("BUY");
const priceMode = ref("market");
const customPrice = ref("");
const quantityInput = ref("");
const noteInput = ref("");

const showResetPanel = ref(false);
const resetCashInput = ref("100000");
const resetFeeInput = ref("0.1");
const showCashPanel = ref(false);
const cashDeltaInput = ref("10000");

const tradableWatchlist = computed(() =>
  props.watchlist.filter((sym) => !YIELD_INDICES.has(sym)).slice(0, 14),
);

const candidateSymbols = computed(() => {
  const seen = new Set();
  const list = [];
  for (const sym of [
    ...props.watchlist,
    ...props.allSymbols,
    ...positions.value.map((p) => p.symbol),
    ...Object.keys(SYMBOL_NAMES),
  ]) {
    if (!sym || YIELD_INDICES.has(sym) || seen.has(sym)) continue;
    seen.add(sym);
    list.push(sym);
  }
  return list;
});

function matchSymbolScore(query, sym) {
  if (!query) return 1;
  const code = sym.toUpperCase();
  const short = ticker(sym).toUpperCase();
  const name = (SYMBOL_NAMES[sym] || "").toUpperCase();
  if (code === query || short === query) return 100;
  if (code.startsWith(query) || short.startsWith(query)) return 80;
  if (code.includes(query) || short.includes(query)) return 60;
  if (name.includes(query)) return 50;
  // 顺序模糊匹配（如 "btu" -> "BTC-USD"）
  const target = `${short} ${code} ${name}`;
  let qi = 0;
  for (let i = 0; i < target.length && qi < query.length; i++) {
    if (target[i] === query[qi]) qi++;
  }
  return qi === query.length ? 20 : 0;
}

const symbolSuggestions = computed(() => {
  const query = customSymbolInput.value.trim().toUpperCase();
  const scored = [];
  for (const sym of candidateSymbols.value) {
    const score = matchSymbolScore(query, sym);
    if (score > 0) {
      scored.push({
        symbol: sym,
        ticker: ticker(sym),
        name: SYMBOL_NAMES[sym] || "",
        score,
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker));
  return scored.slice(0, 12);
});

function handleSymbolInput() {
  symbolDropdownOpen.value = true;
  symbolHighlightIndex.value = 0;
}

function handleSymbolBlur() {
  setTimeout(() => {
    symbolDropdownOpen.value = false;
  }, 120);
}

function handleSymbolKeydown(event) {
  const list = symbolSuggestions.value;
  if (event.key === "ArrowDown") {
    if (!symbolDropdownOpen.value) symbolDropdownOpen.value = true;
    if (list.length) {
      event.preventDefault();
      symbolHighlightIndex.value =
        (symbolHighlightIndex.value + 1) % list.length;
    }
  } else if (event.key === "ArrowUp") {
    if (symbolDropdownOpen.value && list.length) {
      event.preventDefault();
      symbolHighlightIndex.value =
        (symbolHighlightIndex.value - 1 + list.length) % list.length;
    }
  } else if (event.key === "Escape") {
    symbolDropdownOpen.value = false;
  } else if (event.key === "Enter") {
    event.preventDefault();
    const picked =
      symbolDropdownOpen.value && list[symbolHighlightIndex.value]
        ? list[symbolHighlightIndex.value].symbol
        : customSymbolInput.value;
    selectSymbol(picked);
  }
}

const currentQuote = computed(() => quotes.value[orderSymbol.value] || null);
const currentPosition = computed(
  () =>
    positions.value.find((pos) => pos.symbol === orderSymbol.value) || null,
);

const effectivePrice = computed(() => {
  if (priceMode.value === "custom") {
    const val = Number(customPrice.value);
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  const q = currentQuote.value?.close;
  return Number.isFinite(q) && q > 0 ? q : null;
});

const parsedQuantity = computed(() => {
  const val = Number(quantityInput.value);
  return Number.isFinite(val) && val > 0 ? val : 0;
});

const estimatedAmount = computed(() =>
  effectivePrice.value && parsedQuantity.value > 0
    ? effectivePrice.value * parsedQuantity.value
    : 0,
);

const estimatedFee = computed(
  () => estimatedAmount.value * (account.value.commission_rate || 0),
);

const enrichedPositions = computed(() =>
  positions.value.map((pos) => {
    const q = quotes.value[pos.symbol];
    const markPrice = Number.isFinite(q?.close) ? q.close : pos.avg_cost;
    const marketValue = pos.quantity * markPrice;
    const costBasis = pos.quantity * pos.avg_cost;
    const unrealizedPnl = marketValue - costBasis;
    const unrealizedPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;
    return {
      ...pos,
      name: SYMBOL_NAMES[pos.symbol] || pos.symbol,
      markPrice,
      hasLiveQuote: Number.isFinite(q?.close),
      dayPercent: q?.percent ?? null,
      marketValue,
      costBasis,
      unrealizedPnl,
      unrealizedPct,
    };
  }),
);

const totalMarketValue = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.marketValue, 0),
);
const totalEquity = computed(() => account.value.cash + totalMarketValue.value);
const totalUnrealizedPnl = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.unrealizedPnl, 0),
);
const totalCostBasis = computed(() =>
  enrichedPositions.value.reduce((sum, p) => sum + p.costBasis, 0),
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

function applyState(data) {
  if (data.account) account.value = data.account;
  if (Array.isArray(data.positions)) positions.value = data.positions;
  if (Array.isArray(data.orders)) orders.value = data.orders;
  if (typeof data.realized_pnl_total === "number") {
    realizedPnlTotal.value = data.realized_pnl_total;
  }
}

async function refreshQuotes(extraSymbols = []) {
  const symbols = Array.from(
    new Set([
      orderSymbol.value,
      ...positions.value.map((p) => p.symbol),
      ...extraSymbols,
    ]),
  ).filter((s) => s && !YIELD_INDICES.has(s));

  if (!symbols.length) return;
  quotesLoading.value = true;
  try {
    const res = await fetchStockQuotes(symbols, "5d");
    if (res?.quotes) {
      quotes.value = { ...quotes.value, ...res.quotes };
    }
  } catch (err) {
    // 行情拉取失败时保留已有报价，不阻断页面使用
    console.warn("刷新模拟盘行情失败:", err);
  } finally {
    quotesLoading.value = false;
  }
}

async function loadAccount() {
  loading.value = true;
  error.value = "";
  try {
    const data = await fetchPaperAccount();
    applyState(data);
    await refreshQuotes();
  } catch (err) {
    error.value = err.message || "加载模拟盘账户失败";
  } finally {
    loading.value = false;
  }
}

function selectSymbol(sym) {
  const clean = sym.trim().toUpperCase();
  if (!clean || !isValidSymbol(clean)) {
    error.value = "请输入有效的标的代码（如 AAPL、^NDX、BTC-USD）";
    return;
  }
  if (YIELD_INDICES.has(clean)) {
    error.value = "美债收益率指数不是可交易标的";
    return;
  }
  error.value = "";
  orderSymbol.value = clean;
  customSymbolInput.value = clean;
  symbolDropdownOpen.value = false;
  if (!quotes.value[clean]) {
    refreshQuotes([clean]);
  }
}

function applyRatio(ratio) {
  if (orderSide.value === "BUY") {
    const px = effectivePrice.value;
    if (!px || px <= 0) {
      error.value = "请先等待获取有效报价或输入成交价格";
      return;
    }
    const maxQty =
      account.value.cash / (px * (1 + (account.value.commission_rate || 0)));
    const qty = Math.floor(maxQty * ratio * 10000) / 10000;
    quantityInput.value = qty > 0 ? String(qty) : "";
  } else {
    const pos = currentPosition.value;
    if (!pos || pos.quantity <= 0) {
      error.value = "当前标的无可用持仓";
      return;
    }
    const qty =
      ratio === 1
        ? pos.quantity
        : Math.floor(pos.quantity * ratio * 10000) / 10000;
    quantityInput.value = qty > 0 ? String(qty) : "";
  }
}

function prefillFromPosition(pos, side) {
  selectSymbol(pos.symbol);
  orderSide.value = side;
  if (side === "SELL") {
    quantityInput.value = String(pos.quantity);
  } else {
    quantityInput.value = "";
  }
}

async function submitOrder() {
  error.value = "";
  notice.value = "";
  const sym = orderSymbol.value.trim().toUpperCase();
  if (!isValidSymbol(sym) || YIELD_INDICES.has(sym)) {
    error.value = "请选择有效的可交易标的";
    return;
  }
  if (parsedQuantity.value <= 0) {
    error.value = "请输入大于 0 的交易数量";
    return;
  }
  if (priceMode.value === "custom" && !effectivePrice.value) {
    error.value = "请输入大于 0 的自定义成交价格";
    return;
  }
  submitting.value = true;
  try {
    const payload = {
      symbol: sym,
      side: orderSide.value,
      quantity: parsedQuantity.value,
      note: noteInput.value.trim() || null,
    };
    if (priceMode.value === "custom") {
      payload.price = effectivePrice.value;
    } else if (effectivePrice.value) {
      payload.price = effectivePrice.value;
    }
    const res = await placePaperOrder(payload);
    applyState(res);
    notice.value = res.message || "下单成功";
    quantityInput.value = "";
    noteInput.value = "";
    await refreshQuotes([sym]);
  } catch (err) {
    error.value = err.message || "下单失败";
  } finally {
    submitting.value = false;
  }
}

async function handleCashAdjust() {
  error.value = "";
  notice.value = "";
  const delta = Number(cashDeltaInput.value);
  if (!Number.isFinite(delta) || delta === 0) {
    error.value = "请输入非 0 的资金调整金额";
    return;
  }
  submitting.value = true;
  try {
    const res = await adjustPaperCash(delta);
    applyState(res);
    notice.value = res.message || "资金已调整";
    showCashPanel.value = false;
  } catch (err) {
    error.value = err.message || "资金调整失败";
  } finally {
    submitting.value = false;
  }
}

async function handleReset() {
  error.value = "";
  notice.value = "";
  const cash = Number(resetCashInput.value);
  const feePct = Number(resetFeeInput.value);
  if (!Number.isFinite(cash) || cash < 100 || cash > 100000000) {
    error.value = "初始资金需在 100 ~ 100,000,000 之间";
    return;
  }
  if (!Number.isFinite(feePct) || feePct < 0 || feePct > 5) {
    error.value = "手续费率需在 0% ~ 5% 之间";
    return;
  }
  submitting.value = true;
  try {
    const res = await resetPaperAccount({
      initial_cash: cash,
      commission_rate: feePct / 100,
    });
    applyState(res);
    notice.value = "模拟盘账户已重置";
    showResetPanel.value = false;
  } catch (err) {
    error.value = err.message || "重置失败";
  } finally {
    submitting.value = false;
  }
}

function formatQty(val) {
  if (!Number.isFinite(val)) return "—";
  if (Number.isInteger(val)) return val.toLocaleString("en-US");
  return Number(val.toFixed(6)).toString();
}

watch(
  () => props.activeSymbol,
  (val) => {
    if (val && !YIELD_INDICES.has(val) && !positions.value.length) {
      selectSymbol(val);
    }
  },
);

onMounted(() => {
  loadAccount();
});
</script>

<template>
  <section class="paper-page">
    <header class="paper-header">
      <div class="paper-title-group">
        <Wallet :size="20" class="paper-title-icon" />
        <div>
          <h2>模拟盘交易</h2>
          <p class="paper-subtitle">
            按登录用户独立持久化 · 手续费率
            {{ ((account.commission_rate || 0) * 100).toFixed(2) }}% ·
            支持股票、指数与加密货币
          </p>
        </div>
      </div>
      <div class="paper-actions">
        <button
          class="paper-btn"
          :disabled="quotesLoading"
          @click="refreshQuotes()"
        >
          <RefreshCw :size="14" :class="{ spin: quotesLoading }" />
          刷新行情
        </button>
        <button
          class="paper-btn"
          @click="
            showCashPanel = !showCashPanel;
            showResetPanel = false;
          "
        >
          <Coins :size="14" />
          资金调整
        </button>
        <button
          class="paper-btn danger"
          @click="
            showResetPanel = !showResetPanel;
            showCashPanel = false;
          "
        >
          <RotateCcw :size="14" />
          重置账户
        </button>
      </div>
    </header>

    <div v-if="showCashPanel" class="paper-modal-bar">
      <span class="modal-title">调整模拟资金（正数追加，负数转出）</span>
      <input
        v-model="cashDeltaInput"
        type="number"
        step="1000"
        class="paper-input compact"
      />
      <button class="chip-btn" @click="cashDeltaInput = '10000'">+10,000</button>
      <button class="chip-btn" @click="cashDeltaInput = '50000'">+50,000</button>
      <button class="chip-btn" @click="cashDeltaInput = '-10000'">-10,000</button>
      <button
        class="paper-btn primary"
        :disabled="submitting"
        @click="handleCashAdjust"
      >
        确认调整
      </button>
      <button class="paper-btn" @click="showCashPanel = false">取消</button>
    </div>

    <div v-if="showResetPanel" class="paper-modal-bar warn">
      <span class="modal-title">重置将清空全部持仓与成交记录</span>
      <label class="inline-field">
        <span>初始资金</span>
        <input
          v-model="resetCashInput"
          type="number"
          min="100"
          step="1000"
          class="paper-input compact"
        />
      </label>
      <label class="inline-field">
        <span>手续费率 (%)</span>
        <input
          v-model="resetFeeInput"
          type="number"
          min="0"
          max="5"
          step="0.01"
          class="paper-input narrow"
        />
      </label>
      <button
        class="paper-btn danger-fill"
        :disabled="submitting"
        @click="handleReset"
      >
        确认重置
      </button>
      <button class="paper-btn" @click="showResetPanel = false">取消</button>
    </div>

    <div v-if="error" class="paper-alert error">
      <AlertCircle :size="15" />
      <span>{{ error }}</span>
    </div>
    <div v-if="notice" class="paper-alert success">
      <CheckCircle2 :size="15" />
      <span>{{ notice }}</span>
    </div>

    <div class="paper-kpis">
      <div class="kpi-card">
        <span class="kpi-label">总资产 (Equity)</span>
        <strong class="kpi-value">{{ number(totalEquity) }}</strong>
        <span class="kpi-sub">初始本金 {{ number(account.initial_cash) }}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">可用现金</span>
        <strong class="kpi-value">{{ number(account.cash) }}</strong>
        <span class="kpi-sub">
          现金占比
          {{
            totalEquity > 0 ? number((account.cash / totalEquity) * 100, 1) : "0.0"
          }}%
        </span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">持仓市值</span>
        <strong class="kpi-value">{{ number(totalMarketValue) }}</strong>
        <span class="kpi-sub">{{ enrichedPositions.length }} 个持仓标的</span>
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
          {{ signedPct(totalUnrealizedPct) }}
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
          {{ signedPct(totalReturnPct) }}
        </span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">已实现盈亏</span>
        <strong
          class="kpi-value"
          :class="realizedPnlTotal >= 0 ? 'positive' : 'negative'"
        >
          {{ signed(realizedPnlTotal) }}
        </strong>
        <span class="kpi-sub">共 {{ orders.length }} 笔成交</span>
      </div>
    </div>

    <div v-if="loading" class="paper-loading">
      <LoaderCircle :size="20" class="spin" /> 正在加载模拟盘账户…
    </div>

    <div v-else class="paper-grid">
      <aside class="paper-ticket">
        <div class="panel-head">
          <h3>委托下单</h3>
          <button
            class="link-btn"
            title="在行情图表查看该标的"
            @click="emit('open-chart', orderSymbol)"
          >
            <TrendingUp :size="13" /> 查看K线
          </button>
        </div>

        <div class="symbol-search-row">
          <div class="symbol-suggest-wrap">
            <input
              v-model="customSymbolInput"
              type="text"
              autocomplete="off"
              placeholder="输入代码如 AAPL / BTC-USD"
              class="paper-input"
              @focus="handleSymbolInput"
              @input="handleSymbolInput"
              @blur="handleSymbolBlur"
              @keydown="handleSymbolKeydown"
            />
            <div
              v-if="symbolDropdownOpen && symbolSuggestions.length"
              class="symbol-dropdown"
              role="listbox"
            >
              <button
                v-for="(item, idx) in symbolSuggestions"
                :key="item.symbol"
                type="button"
                role="option"
                :aria-selected="idx === symbolHighlightIndex"
                class="symbol-option"
                :class="{
                  active: idx === symbolHighlightIndex,
                  current: item.symbol === orderSymbol,
                }"
                @mouseenter="symbolHighlightIndex = idx"
                @mousedown.prevent="selectSymbol(item.symbol)"
              >
                <span class="opt-code">
                  <strong>{{ item.ticker }}</strong>
                  <small v-if="item.ticker !== item.symbol">{{
                    item.symbol
                  }}</small>
                </span>
                <span class="opt-name">{{ item.name || item.symbol }}</span>
              </button>
            </div>
          </div>
          <button
            class="paper-btn"
            @click="selectSymbol(customSymbolInput)"
          >
            切换
          </button>
        </div>

        <div v-if="tradableWatchlist.length" class="quick-symbols">
          <button
            v-for="sym in tradableWatchlist"
            :key="sym"
            class="sym-chip"
            :class="{ active: orderSymbol === sym }"
            @click="selectSymbol(sym)"
          >
            {{ ticker(sym) }}
          </button>
        </div>

        <div class="quote-box">
          <div>
            <div class="quote-symbol">
              <strong>{{ ticker(orderSymbol) }}</strong>
              <span class="quote-name">{{
                SYMBOL_NAMES[orderSymbol] || orderSymbol
              }}</span>
            </div>
            <div v-if="currentPosition" class="quote-pos">
              当前持仓: {{ formatQty(currentPosition.quantity) }} · 均价
              {{ price(currentPosition.avg_cost) }}
            </div>
          </div>
          <div class="quote-price-col">
            <strong class="quote-price">{{
              currentQuote ? price(currentQuote.close) : "—"
            }}</strong>
            <span
              v-if="currentQuote && currentQuote.percent != null"
              :class="currentQuote.percent >= 0 ? 'positive' : 'negative'"
            >
              {{ signedPct(currentQuote.percent) }}
            </span>
          </div>
        </div>

        <div class="side-tabs">
          <button
            class="side-tab buy"
            :class="{ active: orderSide === 'BUY' }"
            @click="orderSide = 'BUY'"
          >
            买入 BUY
          </button>
          <button
            class="side-tab sell"
            :class="{ active: orderSide === 'SELL' }"
            @click="orderSide = 'SELL'"
          >
            卖出 SELL
          </button>
        </div>

        <div class="form-group">
          <div class="form-label-row">
            <span>成交价格</span>
            <div class="mode-switch">
              <button
                class="mini-tab"
                :class="{ active: priceMode === 'market' }"
                @click="priceMode = 'market'"
              >
                最新报价
              </button>
              <button
                class="mini-tab"
                :class="{ active: priceMode === 'custom' }"
                @click="
                  priceMode = 'custom';
                  if (!customPrice && currentQuote?.close)
                    customPrice = String(currentQuote.close);
                "
              >
                自定义
              </button>
            </div>
          </div>
          <input
            v-if="priceMode === 'custom'"
            v-model="customPrice"
            type="number"
            min="0"
            step="any"
            placeholder="输入成交单价"
            class="paper-input"
          />
          <div v-else class="readonly-price">
            {{
              currentQuote
                ? `${price(currentQuote.close)}（最新收盘/报价）`
                : "下单时自动获取最新行情"
            }}
          </div>
        </div>

        <div class="form-group">
          <div class="form-label-row">
            <span>交易数量</span>
            <span class="hint-text">
              {{
                orderSide === "BUY"
                  ? `可用 ${number(account.cash)}`
                  : `可卖 ${formatQty(currentPosition?.quantity || 0)}`
              }}
            </span>
          </div>
          <input
            v-model="quantityInput"
            type="number"
            min="0"
            step="any"
            placeholder="输入股数或币数"
            class="paper-input"
          />
          <div class="ratio-row">
            <button class="chip-btn" @click="applyRatio(0.25)">25%</button>
            <button class="chip-btn" @click="applyRatio(0.5)">50%</button>
            <button class="chip-btn" @click="applyRatio(0.75)">75%</button>
            <button class="chip-btn" @click="applyRatio(1)">全部</button>
          </div>
        </div>

        <div class="form-group">
          <span class="form-label">交易备注（可选）</span>
          <input
            v-model="noteInput"
            type="text"
            maxlength="255"
            placeholder="例如：均线突破加仓"
            class="paper-input"
          />
        </div>

        <div class="order-summary">
          <div>
            <span>预估成交额</span>
            <strong>{{ number(estimatedAmount) }}</strong>
          </div>
          <div>
            <span>预估手续费</span>
            <strong>{{ number(estimatedFee) }}</strong>
          </div>
          <div>
            <span>{{ orderSide === "BUY" ? "预计总支出" : "预计净到账" }}</span>
            <strong>
              {{
                number(
                  orderSide === "BUY"
                    ? estimatedAmount + estimatedFee
                    : Math.max(0, estimatedAmount - estimatedFee),
                )
              }}
            </strong>
          </div>
        </div>

        <button
          class="submit-order-btn"
          :class="orderSide === 'BUY' ? 'buy' : 'sell'"
          :disabled="submitting"
          @click="submitOrder"
        >
          <LoaderCircle v-if="submitting" :size="15" class="spin" />
          {{
            orderSide === "BUY"
              ? `确认买入 ${ticker(orderSymbol)}`
              : `确认卖出 ${ticker(orderSymbol)}`
          }}
        </button>
      </aside>

      <div class="paper-tables">
        <div class="paper-card">
          <div class="panel-head">
            <h3>当前持仓 ({{ enrichedPositions.length }})</h3>
            <span class="panel-meta"
              >总市值 {{ number(totalMarketValue) }}</span
            >
          </div>
          <div v-if="!enrichedPositions.length" class="empty-state">
            暂无持仓，请在左侧选择标的下单建仓。
          </div>
          <div v-else class="table-wrap">
            <table class="paper-table">
              <thead>
                <tr>
                  <th>标的</th>
                  <th class="num">数量</th>
                  <th class="num">持仓均价</th>
                  <th class="num">最新现价</th>
                  <th class="num">持仓市值</th>
                  <th class="num">浮动盈亏</th>
                  <th class="num">仓位</th>
                  <th class="act">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="pos in enrichedPositions" :key="pos.symbol">
                  <td>
                    <button
                      class="symbol-link"
                      @click="selectSymbol(pos.symbol)"
                    >
                      <strong>{{ ticker(pos.symbol) }}</strong>
                      <span>{{ pos.name }}</span>
                    </button>
                  </td>
                  <td class="num">{{ formatQty(pos.quantity) }}</td>
                  <td class="num">{{ price(pos.avg_cost) }}</td>
                  <td class="num">
                    {{ price(pos.markPrice) }}
                    <small v-if="!pos.hasLiveQuote" class="muted-tag">成本</small>
                  </td>
                  <td class="num">{{ number(pos.marketValue) }}</td>
                  <td
                    class="num"
                    :class="pos.unrealizedPnl >= 0 ? 'positive' : 'negative'"
                  >
                    <div>{{ signed(pos.unrealizedPnl) }}</div>
                    <small>{{ signedPct(pos.unrealizedPct) }}</small>
                  </td>
                  <td class="num">
                    {{
                      totalEquity > 0
                        ? number((pos.marketValue / totalEquity) * 100, 1)
                        : "0.0"
                    }}%
                  </td>
                  <td class="act">
                    <button
                      class="mini-act"
                      @click="prefillFromPosition(pos, 'BUY')"
                    >
                      加仓
                    </button>
                    <button
                      class="mini-act sell"
                      @click="prefillFromPosition(pos, 'SELL')"
                    >
                      平仓
                    </button>
                    <button
                      class="mini-act"
                      @click="emit('open-chart', pos.symbol)"
                    >
                      K线
                    </button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="paper-card">
          <div class="panel-head">
            <h3>成交记录 ({{ orders.length }})</h3>
            <span class="panel-meta">最近 200 笔</span>
          </div>
          <div v-if="!orders.length" class="empty-state">
            暂无成交记录。
          </div>
          <div v-else class="table-wrap">
            <table class="paper-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>方向</th>
                  <th>标的</th>
                  <th class="num">数量</th>
                  <th class="num">成交价</th>
                  <th class="num">成交额</th>
                  <th class="num">手续费</th>
                  <th class="num">已实现盈亏</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="ord in orders" :key="ord.id">
                  <td class="mono-dim">{{ ord.created_at }}</td>
                  <td>
                    <span
                      class="side-badge"
                      :class="ord.side === 'BUY' ? 'buy' : 'sell'"
                    >
                      {{ ord.side === "BUY" ? "买入" : "卖出" }}
                    </span>
                  </td>
                  <td>
                    <button
                      class="symbol-link"
                      @click="selectSymbol(ord.symbol)"
                    >
                      <strong>{{ ticker(ord.symbol) }}</strong>
                    </button>
                  </td>
                  <td class="num">{{ formatQty(ord.quantity) }}</td>
                  <td class="num">{{ price(ord.price) }}</td>
                  <td class="num">{{ number(ord.amount) }}</td>
                  <td class="num">{{ number(ord.fee) }}</td>
                  <td
                    class="num"
                    :class="
                      ord.realized_pnl == null
                        ? ''
                        : ord.realized_pnl >= 0
                          ? 'positive'
                          : 'negative'
                    "
                  >
                    {{ ord.realized_pnl == null ? "—" : signed(ord.realized_pnl) }}
                  </td>
                  <td class="note-cell">{{ ord.note || "—" }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.paper-page {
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

.paper-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.paper-title-group {
  display: flex;
  align-items: center;
  gap: 10px;
}

.paper-title-icon {
  color: var(--accent);
}

.paper-title-group h2 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}

.paper-subtitle {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.paper-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.paper-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 11px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
}
.paper-btn:hover:not(:disabled) {
  border-color: var(--accent);
}
.paper-btn:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.paper-btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.paper-btn.danger {
  color: var(--red);
}
.paper-btn.danger-fill {
  background: var(--red);
  border-color: var(--red);
  color: #fff;
}

.paper-modal-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--surface);
  border: 1px solid var(--border);
  font-size: 12px;
}
.paper-modal-bar.warn {
  border-color: color-mix(in srgb, var(--red) 45%, var(--border));
}
.modal-title {
  font-weight: 600;
  margin-right: 4px;
}
.inline-field {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--muted);
}

.paper-alert {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 6px;
  font-size: 12px;
}
.paper-alert.error {
  background: color-mix(in srgb, var(--red) 14%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--red) 40%, var(--border));
  color: var(--red);
}
.paper-alert.success {
  background: color-mix(in srgb, var(--green) 14%, var(--surface));
  border: 1px solid color-mix(in srgb, var(--green) 40%, var(--border));
  color: var(--green);
}

.paper-kpis {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(165px, 1fr));
  gap: 10px;
}

.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 11px 14px;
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

.paper-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 48px;
  color: var(--muted);
  font-size: 13px;
}

.paper-grid {
  display: grid;
  grid-template-columns: 340px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

@media (max-width: 1020px) {
  .paper-grid {
    grid-template-columns: 1fr;
  }
}

.paper-ticket,
.paper-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.paper-tables {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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

.link-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
  padding: 0;
}
.link-btn:hover {
  text-decoration: underline;
}

.symbol-search-row {
  display: flex;
  gap: 6px;
}

.symbol-suggest-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.symbol-dropdown {
  position: absolute;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  max-height: 240px;
  overflow-y: auto;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
  z-index: 30;
  padding: 4px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.symbol-option {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--text);
  padding: 6px 8px;
  border-radius: 4px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  font-size: 12px;
}

.symbol-option.active,
.symbol-option:hover {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.symbol-option.current .opt-code strong {
  color: var(--accent);
}

.opt-code {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  font-family: var(--mono, monospace);
}

.opt-code small {
  font-size: 10px;
  color: var(--muted);
}

.opt-name {
  font-size: 11px;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.paper-input {
  width: 100%;
  height: 32px;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-size: 13px;
  box-sizing: border-box;
}
.paper-input:focus {
  outline: none;
  border-color: var(--accent);
}
.paper-input.compact {
  width: 130px;
  height: 28px;
}
.paper-input.narrow {
  width: 84px;
  height: 28px;
}

.quick-symbols {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.sym-chip {
  padding: 3px 8px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}
.sym-chip.active,
.sym-chip:hover {
  color: var(--text);
  border-color: var(--accent);
}
.sym-chip.active {
  background: color-mix(in srgb, var(--accent) 16%, transparent);
}

.quote-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border);
}
.quote-symbol {
  display: flex;
  align-items: baseline;
  gap: 6px;
}
.quote-name {
  font-size: 11px;
  color: var(--muted);
}
.quote-pos {
  margin-top: 3px;
  font-size: 11px;
  color: var(--muted);
  font-family: var(--mono, monospace);
}
.quote-price-col {
  text-align: right;
  display: flex;
  flex-direction: column;
  font-family: var(--mono, monospace);
}
.quote-price {
  font-size: 15px;
}

.side-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}
.side-tab {
  height: 34px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.side-tab.buy.active {
  background: color-mix(in srgb, var(--green) 18%, var(--surface));
  border-color: var(--green);
  color: var(--green);
}
.side-tab.sell.active {
  background: color-mix(in srgb, var(--red) 18%, var(--surface));
  border-color: var(--red);
  color: var(--red);
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--muted);
}
.form-label {
  font-size: 12px;
  color: var(--muted);
}
.hint-text {
  font-family: var(--mono, monospace);
  font-size: 11px;
}

.mode-switch {
  display: flex;
  gap: 4px;
}
.mini-tab {
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}
.mini-tab.active {
  color: var(--text);
  border-color: var(--accent);
}

.readonly-price {
  height: 32px;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg);
  font-size: 12px;
  color: var(--muted);
  font-family: var(--mono, monospace);
}

.ratio-row {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
}
.chip-btn {
  height: 26px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}
.chip-btn:hover {
  color: var(--text);
  border-color: var(--accent);
}

.order-summary {
  padding: 10px 12px;
  border-radius: 6px;
  background: var(--bg);
  border: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 12px;
}
.order-summary > div {
  display: flex;
  justify-content: space-between;
  color: var(--muted);
}
.order-summary strong {
  color: var(--text);
  font-family: var(--mono, monospace);
}

.submit-order-btn {
  height: 36px;
  border-radius: 6px;
  border: none;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
.submit-order-btn.buy {
  background: var(--green);
}
.submit-order-btn.sell {
  background: var(--red);
}
.submit-order-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.empty-state {
  padding: 24px;
  text-align: center;
  color: var(--muted);
  font-size: 12px;
}

.table-wrap {
  overflow-x: auto;
}
.paper-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.paper-table th,
.paper-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
  white-space: nowrap;
}
.paper-table th {
  color: var(--muted);
  font-weight: 500;
  font-size: 11px;
}
.paper-table th.num,
.paper-table td.num {
  text-align: right;
  font-family: var(--mono, monospace);
}
.paper-table th.act,
.paper-table td.act {
  text-align: right;
}

.symbol-link {
  border: none;
  background: transparent;
  color: var(--text);
  cursor: pointer;
  padding: 0;
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
}
.symbol-link:hover strong {
  color: var(--accent);
}
.symbol-link span {
  font-size: 11px;
  color: var(--muted);
}

.muted-tag {
  margin-left: 4px;
  font-size: 10px;
  color: var(--muted);
}

.mini-act {
  margin-left: 4px;
  padding: 2px 7px;
  border-radius: 4px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-size: 11px;
  cursor: pointer;
}
.mini-act:hover {
  border-color: var(--accent);
}
.mini-act.sell:hover {
  border-color: var(--red);
  color: var(--red);
}

.side-badge {
  display: inline-block;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  font-weight: 600;
}
.side-badge.buy {
  background: color-mix(in srgb, var(--green) 16%, var(--surface));
  color: var(--green);
}
.side-badge.sell {
  background: color-mix(in srgb, var(--red) 16%, var(--surface));
  color: var(--red);
}

.mono-dim {
  font-family: var(--mono, monospace);
  color: var(--muted);
  font-size: 11px;
}
.note-cell {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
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
