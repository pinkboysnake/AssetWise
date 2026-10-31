<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import {
  Activity,
  ArrowDownToLine,
  BarChart3,
  Camera,
  CandlestickChart,
  ChevronDown,
  Crosshair,
  Expand,
  Landmark,
  Layers,
  LoaderCircle,
  Maximize,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Receipt,
  RefreshCw,
  Ruler,
  Search,
  Star,
  Sun,
  Table2,
  Target,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from "lucide-vue-next";
import CandleChart from "./CandleChart.vue";
import ClockLabel from "./ClockLabel.vue";
import BillAnalysis from "./BillAnalysis.vue";
import TreasuryYields from "./TreasuryYields.vue";
import HoldingsPie from "./HoldingsPie.vue";
import {
  fetchHoldings,
  fetchNAS100Data,
  fetchStockData,
  fetchStockQuotes,
  fetchStocksList,
  fetchSystemStatus,
  saveHoldings,
  saveStrategies,
} from "../api/stockService";
import { getStoredUser, logout } from "../api/authService";
import {
  buildExtraStrategies,
  cleanRows,
  referenceSymbols,
} from "../strategies";

const names = {
  "^NDX": "纳斯达克100指数",
  "^GSPC": "标普500指数",
  "^IRX": "美债13周收益率",
  "^FVX": "美债5年收益率",
  "^TNX": "美债10年收益率",
  "^TYX": "美债30年收益率",
  "^FTSE": "英国富时100指数 (UK100)",
  "^N225": "日经225指数",
  "^KS11": "韩国KOSPI指数",
  AAPL: "苹果",
  MSFT: "微软",
  NVDA: "英伟达",
  AMZN: "亚马逊",
  TSLA: "特斯拉",
  GOOG: "谷歌",
  META: "Meta Platforms",
  AVGO: "博通",
  ASML: "阿斯麦",
  COST: "开市客",
  NFLX: "奈飞",
  AMD: "超威半导体",
  QCOM: "高通",
  CSCO: "思科",
  ADBE: "Adobe",
  PEP: "百事",
  INTC: "英特尔",
  "BTC-USD": "比特币",
  "ETH-USD": "以太坊",
  "SOL-USD": "Solana",
  "DOGE-USD": "狗狗币",
  "PEPE24478-USD": "Pepe",
  "USDT-USD": "泰达币",
  "RWUSD-USD": "RWUSD",
};
const symbol = ref("^NDX");
const period = ref("1y");
const interval = ref("D");
const theme = ref("dark");
const view = ref("chart");
const pageView = computed(
  () => view.value === "bill" || view.value === "treasury",
);
const activeStrategy = ref(null);
const measureMode = ref(false);
const measureResult = ref(null);
const showVolume = ref(true);
const showAverage = ref(true);
const showCrosshair = ref(true);
const showMacd = ref(true);
const indicatorMenu = ref(null);
const indicatorOpen = ref(false);
const sidebar = ref(true);
const search = ref("");
const savedFavorites = JSON.parse(
  localStorage.getItem("assetwise.favorites") || "null",
);
const favorites = ref(
  Array.isArray(savedFavorites) && savedFavorites.length
    ? savedFavorites
    : ["^NDX", "^GSPC", "AAPL", "MSFT", "NVDA"],
);
watch(
  favorites,
  (value) => localStorage.setItem("assetwise.favorites", JSON.stringify(value)),
  { deep: true },
);
// 一次性补入标普500，之后用户可自行移除
if (!localStorage.getItem("assetwise.favorites.gspc")) {
  localStorage.setItem("assetwise.favorites.gspc", "1");
  if (!favorites.value.includes("^GSPC")) favorites.value.push("^GSPC");
}
// 一次性补入美债收益率
if (!localStorage.getItem("assetwise.favorites.treasury")) {
  localStorage.setItem("assetwise.favorites.treasury", "1");
  for (const code of ["^IRX", "^FVX", "^TNX", "^TYX"])
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
if (!localStorage.getItem("assetwise.favorites.rwusd")) {
  localStorage.setItem("assetwise.favorites.rwusd", "1");
  if (!favorites.value.includes("RWUSD-USD")) favorites.value.push("RWUSD-USD");
}
if (!localStorage.getItem("assetwise.favorites.asia-uk")) {
  localStorage.setItem("assetwise.favorites.asia-uk", "1");
  for (const code of ["^FTSE", "^N225", "^KS11"])
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
const symbols = ref(["^NDX"]);
const rows = ref([]);
const strategyRows = ref([]);
let strategySymbol = "";
// 配对、轮动、双动量、因子策略用到的参考指数 10 年日线
const referenceRows = ref({});
const referencePending = new Set();
const holdingAssets = [
  { symbol: "BTC-USD", name: "比特币", color: "#f7931a", unit: "BTC" },
  { symbol: "^NDX", name: "纳斯达克100", color: "#5288ff", unit: "份" },
  { symbol: "GLD", name: "黄金", color: "#ffd700", unit: "份" },
  { symbol: "SOL-USD", name: "Solana", color: "#9945ff", unit: "SOL" },
  { symbol: "ETH-USD", name: "以太坊", color: "#627eea", unit: "ETH" },
  { symbol: "DOGE-USD", name: "狗狗币", color: "#c2a633", unit: "DOGE" },
  { symbol: "PEPE24478-USD", name: "Pepe", color: "#4ec94e", unit: "PEPE" },
  { symbol: "USDT-USD", name: "泰达币", color: "#26a17b", unit: "USDT" },
  { symbol: "RWUSD", name: "RWUSD", color: "#4dd0e1", unit: "RWUSD" },
];
const holdingQuantities = ref({});
const holdingAdditions = ref({});
let holdingsSynced = false;
let holdingsSnapshot = "";
let holdingsSaveTimer;
function holdingsPayload() {
  return JSON.stringify({
    quantities: holdingQuantities.value,
    additions: holdingAdditions.value,
  });
}
async function saveHoldingsNow() {
  clearTimeout(holdingsSaveTimer);
  const payload = holdingsPayload();
  if (!holdingsSynced || payload === holdingsSnapshot) return;
  try {
    await saveHoldings(JSON.parse(payload));
    holdingsSnapshot = payload;
  } catch (error) {
    console.error("Error saving holdings:", error);
    notify("持仓数据保存失败，请稍后重试");
  }
}
function scheduleHoldingsSave() {
  if (!holdingsSynced) return;
  clearTimeout(holdingsSaveTimer);
  holdingsSaveTimer = setTimeout(saveHoldingsNow, 600);
}
function readLegacy(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") || {};
  } catch {
    return {};
  }
}
function migrateLegacyHoldings() {
  const quantities = readLegacy("assetwise.holdings.qty");
  const additions = readLegacy("assetwise.holdings.add");
  const serverEmpty =
    !Object.keys(holdingQuantities.value).length &&
    !Object.keys(holdingAdditions.value).length;
  if (serverEmpty) {
    const hasData =
      Object.values(quantities).some((value) => Number(value) > 0) ||
      Object.values(additions).some((value) => Number(value) > 0);
    if (hasData) {
      holdingQuantities.value = quantities;
      holdingAdditions.value = additions;
      notify("已将本地持仓数据迁移到服务器");
    }
  }
  localStorage.removeItem("assetwise.holdings.qty");
  localStorage.removeItem("assetwise.holdings.add");
}
function migrateLegacyAmounts(prices) {
  const legacy = readLegacy("assetwise.holdings");
  if (!Object.keys(legacy).length) return;
  localStorage.removeItem("assetwise.holdings");
  if (Object.keys(holdingQuantities.value).length) return;
  const converted = {};
  for (const [symbol, amount] of Object.entries(legacy)) {
    const assetPrice = prices[symbol];
    if (assetPrice && Number(amount) > 0) {
      converted[symbol] =
        Math.round((Number(amount) / assetPrice) * 1000000) / 1000000;
    }
  }
  if (Object.keys(converted).length) {
    holdingQuantities.value = converted;
    notify("已将本地持仓数据迁移到服务器");
  }
}
async function loadHoldings() {
  let loaded = false;
  try {
    const response = await fetchHoldings();
    if (disposed) return;
    const data = response.data || {};
    if (data.quantities) holdingQuantities.value = data.quantities;
    if (data.additions) holdingAdditions.value = data.additions;
    loaded = true;
  } catch (error) {
    console.error("Error loading holdings:", error);
    notify("持仓数据加载失败，请检查后端服务");
  } finally {
    holdingsSynced = true;
    if (loaded) {
      holdingsSnapshot = holdingsPayload();
      migrateLegacyHoldings();
      if (Object.keys(holdingPrices.value).length) {
        migrateLegacyAmounts(holdingPrices.value);
      }
    } else {
      holdingsSnapshot = holdingsPayload();
    }
  }
}
watch(holdingQuantities, scheduleHoldingsSave, { deep: true });
watch(holdingAdditions, scheduleHoldingsSave, { deep: true });
const holdingAddTotal = computed(() =>
  holdingAssets.reduce(
    (sum, asset) => sum + (Number(holdingAdditions.value[asset.symbol]) || 0),
    0,
  ),
);
const holdingPrices = ref({});
const holdingPrevPrices = ref({});
const holdingFx = ref(0);
const holdingPrevFx = ref(0);
let holdingsLoaded = false;
const isHourlySymbol = (symbol) =>
  symbol.endsWith("-USD") || symbol.endsWith("=X");
function previousClose(rows) {
  if (rows.length <= 1) return rows.at(-1).close;
  const last = rows.at(-1);
  if (last.ts === undefined) return rows.at(-2).close;
  const target = last.ts - 86400;
  let prev = rows[0];
  for (const row of rows) {
    if (row.ts <= target) prev = row;
  }
  return prev.close;
}
async function loadHoldingPrices(force = false) {
  if (holdingsLoaded && !force) return;
  holdingsLoaded = true;
  const symbols = ["CNY=X", ...holdingAssets.map((asset) => asset.symbol)];
  const results = await Promise.all(
    symbols.map((symbol) =>
      fetchStockData(symbol, "5d", isHourlySymbol(symbol) ? "1h" : "1d")
        .then((response) => ({ symbol, rows: response.data?.data || [] }))
        .catch(() => ({ symbol, rows: [] })),
    ),
  );
  if (disposed) return;
  const prices = { ...holdingPrices.value };
  const prevPrices = { ...holdingPrevPrices.value };
  for (const { symbol, rows } of results) {
    if (!rows.length) continue;
    const close = rows.at(-1).close;
    const prevClose = previousClose(rows);
    if (symbol === "CNY=X") {
      holdingFx.value = close;
      holdingPrevFx.value = prevClose;
    } else {
      prices[symbol] = close;
      prevPrices[symbol] = prevClose;
    }
  }
  if (prices["RWUSD"] === undefined) prices["RWUSD"] = 1;
  if (prevPrices["RWUSD"] === undefined) prevPrices["RWUSD"] = 1;
  holdingPrices.value = prices;
  holdingPrevPrices.value = prevPrices;
  amountDrafts.value = {};
  if (holdingsSynced) migrateLegacyAmounts(prices);
}
const holdingItems = computed(() =>
  holdingAssets.map((asset) => {
    const quantity = Number(holdingQuantities.value[asset.symbol]) || 0;
    const priceUsd = holdingPrices.value[asset.symbol] || 0;
    const prevPriceUsd = holdingPrevPrices.value[asset.symbol] ?? priceUsd;
    const price = holdingFx.value ? priceUsd * holdingFx.value : 0;
    const prevPrice = holdingPrevFx.value
      ? prevPriceUsd * holdingPrevFx.value
      : price;
    const amount = price ? quantity * price : 0;
    const prevAmount = prevPrice ? quantity * prevPrice : 0;
    const dayPnl = prevAmount ? amount - prevAmount : 0;
    const dayPct = prevAmount ? (dayPnl / prevAmount) * 100 : 0;
    return {
      ...asset,
      amount,
      quantity,
      price,
      prevPrice,
      dayPnl,
      dayPct,
      value: amount,
    };
  }),
);
const amountDrafts = ref({});
const normalizeQuantity = (quantity) =>
  Math.round((quantity + Number.EPSILON) * 1000000) / 1000000;
const holdingPriceCny = (symbol) =>
  (holdingPrices.value[symbol] || 0) * (holdingFx.value || 0);
const setHoldingQuantity = (symbol, value) => {
  delete amountDrafts.value[symbol];
  const quantity = Number(value);
  holdingQuantities.value[symbol] =
    Number.isFinite(quantity) && quantity > 0 ? quantity : null;
};
const setHoldingAmount = (symbol, value) => {
  amountDrafts.value[symbol] = value;
  const price = holdingPriceCny(symbol);
  const amount = Number(value);
  holdingQuantities.value[symbol] =
    price && Number.isFinite(amount) && amount > 0
      ? normalizeQuantity(amount / price)
      : null;
};
const applyHoldingAddition = (symbol) => {
  const addition = Number(holdingAdditions.value[symbol]);
  const price = holdingPriceCny(symbol);
  if (!price || !Number.isFinite(addition) || addition <= 0) return;
  const current = Number(holdingQuantities.value[symbol]) || 0;
  delete amountDrafts.value[symbol];
  holdingQuantities.value[symbol] = current + addition / price;
  holdingAdditions.value[symbol] = null;
};
const holdingTotal = computed(() =>
  holdingItems.value.reduce((sum, item) => sum + item.value, 0),
);
const holdingPieItems = computed(() =>
  holdingItems.value.map((item) => ({
    ...item,
    percent: holdingTotal.value ? (item.value / holdingTotal.value) * 100 : 0,
  })),
);
const holdingActiveCount = computed(
  () => holdingPieItems.value.filter((item) => item.value > 0).length,
);
const holdingTopAsset = computed(
  () =>
    [...holdingPieItems.value]
      .filter((item) => item.value > 0)
      .sort((left, right) => right.value - left.value)[0] || null,
);
const holdingDayPnl = computed(() =>
  holdingItems.value.reduce((sum, item) => sum + (item.dayPnl || 0), 0),
);
const holdingPrevTotal = computed(() =>
  holdingItems.value.reduce(
    (sum, item) => sum + (item.prevPrice ? item.quantity * item.prevPrice : 0),
    0,
  ),
);
const holdingDayPct = computed(() =>
  holdingPrevTotal.value
    ? (holdingDayPnl.value / holdingPrevTotal.value) * 100
    : 0,
);
const hasHoldingDayChange = computed(() => holdingPrevTotal.value > 0);
const signedPct = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${number(value, 2)}%` : "—";
const holdingDayClass = computed(() =>
  holdingDayPnl.value > 0
    ? "positive"
    : holdingDayPnl.value < 0
      ? "negative"
      : "",
);
const quotes = ref({});
const hovered = ref(null);
const loading = ref(true);
const error = ref("");
const listError = ref("");
const connected = ref(null);
const updatedAt = ref("");
const notice = ref("");
const chartRef = ref(null);
const workspace = ref(null);
const searchInput = ref(null);
const detailsHeight = ref(
  Number(localStorage.getItem("assetwise.detailsHeight")) || 0,
);
let detailsDrag = null;
const sidebarWidth = ref(
  Number(localStorage.getItem("assetwise.sidebarWidth")) || 0,
);
let sidebarDrag = null;
function startSidebarResize(event) {
  sidebarDrag = {
    x: event.clientX,
    width: event.currentTarget.parentElement.offsetWidth,
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function moveSidebarResize(event) {
  if (!sidebarDrag) return;
  const next = sidebarDrag.width + sidebarDrag.x - event.clientX;
  if (next < 160) {
    sidebarDrag = null;
    sidebar.value = false;
    if (sidebarWidth.value)
      localStorage.setItem(
        "assetwise.sidebarWidth",
        String(sidebarWidth.value),
      );
    return;
  }
  const max = Math.max(240, Math.min(640, window.innerWidth * 0.5));
  sidebarWidth.value = Math.round(Math.min(Math.max(next, 240), max));
}
function endSidebarResize() {
  if (!sidebarDrag) return;
  sidebarDrag = null;
  localStorage.setItem("assetwise.sidebarWidth", String(sidebarWidth.value));
}
function resetSidebarResize() {
  sidebarWidth.value = 0;
  localStorage.removeItem("assetwise.sidebarWidth");
}
function startDetailsResize(event) {
  const panel = event.currentTarget.parentElement;
  detailsDrag = {
    y: event.clientY,
    height: panel.offsetHeight,
    max: panel.parentElement.offsetHeight - 220,
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function moveDetailsResize(event) {
  if (!detailsDrag) return;
  const next = detailsDrag.height + detailsDrag.y - event.clientY;
  detailsHeight.value = Math.round(
    Math.min(Math.max(next, 48), Math.max(detailsDrag.max, 48)),
  );
}
function endDetailsResize() {
  if (!detailsDrag) return;
  detailsDrag = null;
  localStorage.setItem("assetwise.detailsHeight", String(detailsHeight.value));
}
function resetDetailsResize() {
  detailsHeight.value = 0;
  localStorage.removeItem("assetwise.detailsHeight");
}
let requestId = 0;
let disposed = false;
let poll;
let holdingsPoll;
let liveRefreshing = false;
const LIVE_REFRESH_MS = 10000;
let noticeTimer;
const periods = [
  { value: "1y", label: "1年" },
  { value: "3y", label: "3年" },
  { value: "5y", label: "5年" },
  { value: "10y", label: "10年" },
];
const title = computed(() => names[symbol.value] || symbol.value);
const ticker = (value) =>
  ({ "^NDX": "NDX", "^GSPC": "SPX", "PEPE24478-USD": "PEPEUSDT" })[value] ||
  value;
const isIndex = (value) => value.startsWith("^");
const exchangeOf = (value) =>
  value.endsWith("-USD")
    ? "CRYPTO"
    : ["^IRX", "^FVX", "^TNX", "^TYX"].includes(value)
      ? "US Treasury"
      : value === "^FTSE"
        ? "LSE"
        : value === "^N225"
          ? "JPX"
          : value === "^KS11"
            ? "KRX"
            : value === "^GSPC"
              ? "S&P"
              : "NASDAQ";
const number = (value, digits = 2) =>
  Number.isFinite(value)
    ? value.toLocaleString("en-US", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      })
    : "—";
const compact = (value) =>
  Number.isFinite(value)
    ? Intl.NumberFormat("en-US", {
        notation: "compact",
        maximumFractionDigits: 2,
      }).format(value)
    : "—";
const price = (value) => {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1) return number(value, 2);
  if (value >= 0.01) return number(value, 4);
  return number(value, 8);
};
const signed = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${number(value)}` : "—";
const latest = computed(() => rows.value.at(-1));
const quote = computed(() => quotes.value[symbol.value]);
const rising = computed(() => (quote.value?.change || 0) >= 0);
const measureReturn = computed(() =>
  measureResult.value
    ? measureResult.value.to.price / measureResult.value.from.price - 1
    : null,
);
const filtered = computed(() =>
  symbols.value.filter(
    (value) =>
      (search.value.trim() || favorites.value.includes(value)) &&
      `${value} ${names[value] || ""}`
        .toLowerCase()
        .includes(search.value.toLowerCase()),
  ),
);
const bars = computed(() => {
  if (interval.value === "D") return rows.value;
  const grouped = new Map();
  for (const row of rows.value) {
    const date = new Date(`${row.date}T00:00:00Z`);
    if (interval.value === "W")
      date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    else date.setUTCDate(1);
    const key = date.toISOString().slice(0, 10);
    const previous = grouped.get(key);
    if (previous) {
      previous.high = Math.max(previous.high, row.high);
      previous.low = Math.min(previous.low, row.low);
      previous.close = row.close;
      previous.volume += row.volume;
    } else grouped.set(key, { ...row, date: key });
  }
  return [...grouped.values()];
});
const activeBar = computed(() => hovered.value || bars.value.at(-1));
const recentRows = computed(() => [...bars.value].reverse());
const rangeHigh = computed(() =>
  rows.value.length ? Math.max(...rows.value.map((row) => row.high)) : null,
);
const rangeLow = computed(() =>
  rows.value.length ? Math.min(...rows.value.map((row) => row.low)) : null,
);
const intervalName = computed(
  () => ({ D: "日线", W: "周线", M: "月线" })[interval.value],
);
const averageColors = { 20: "#e6b85c", 60: "#5288ff", 120: "#d96aa0" };
const activeIndex = computed(() =>
  bars.value.findIndex((row) => row.date === activeBar.value?.date),
);
const macd = computed(() => {
  const data = bars.value;
  if (data.length < 35) return null;
  const k12 = 2 / 13;
  const k26 = 2 / 27;
  const k9 = 2 / 10;
  let e12 = 0;
  let e26 = 0;
  let dea = 0;
  const dif = [];
  const deaLine = [];
  const hist = [];
  data.forEach((bar, index) => {
    e12 = index === 0 ? bar.close : bar.close * k12 + e12 * (1 - k12);
    e26 = index === 0 ? bar.close : bar.close * k26 + e26 * (1 - k26);
    const value = e12 - e26;
    dea = index === 0 ? value : value * k9 + dea * (1 - k9);
    dif.push(value);
    deaLine.push(dea);
    hist.push((value - dea) * 2);
  });
  return { dif, dea: deaLine, hist };
});
const activeMacd = computed(() => {
  const data = macd.value;
  const index = activeIndex.value;
  if (!data || index < 0 || index >= data.dif.length) return null;
  return {
    dif: data.dif[index],
    dea: data.dea[index],
    hist: data.hist[index],
  };
});
const movingAverages = computed(() => {
  const index = activeIndex.value;
  if (index < 0) return [];
  const closes = bars.value.map((row) => row.close);
  return [20, 60, 120].map((period) => {
    const start = index - period + 1;
    const slice = closes.slice(Math.max(0, start), index + 1);
    return {
      period,
      value:
        slice.length === period
          ? slice.reduce((sum, value) => sum + value, 0) / period
          : null,
    };
  });
});
const percentText = (value) =>
  Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`
    : "—";
const percentileLinear = (values, pct) =>
  percentileOfSorted(
    [...values].sort((left, right) => left - right),
    pct,
  );
const percentileOfSorted = (sorted, pct) => {
  const position = ((sorted.length - 1) * pct) / 100;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
};
const WINDOW_DAYS = { "1y": 366, "3y": 1096, "5y": 1830, "10y": 3660 };
const windowStartDate = () => {
  const today = new Date();
  const start = new Date(
    Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()),
  );
  start.setUTCDate(start.getUTCDate() - (WINDOW_DAYS[period.value] || 366));
  return start.toISOString().slice(0, 10);
};
const strategies = computed(() => {
  const series = strategyRows.value.length ? strategyRows.value : rows.value;
  if (series.length < 60) return [];
  const windowStart = windowStartDate();
  const windowRows = series.filter((row) => row.date >= windowStart);
  if (windowRows.length < 2) return [];
  const closes = series.map((row) => row.close);
  const prefix = new Array(closes.length + 1).fill(0);
  for (let index = 0; index < closes.length; index++)
    prefix[index + 1] = prefix[index] + closes[index];
  const lastClose = windowRows[windowRows.length - 1].close;
  const buildDca = (name, tag, maPeriod) => {
    const windows = [];
    const buys = [];
    let current = null;
    for (let index = 0; index < series.length; index++) {
      const below =
        index >= maPeriod - 1 &&
        series[index].close <
          (prefix[index + 1] - prefix[index + 1 - maPeriod]) / maPeriod;
      if (below && !current) {
        current = {
          start: series[index].date,
          end: series[index].date,
          days: 0,
          shares: 0,
        };
      } else if (below && current) {
        current.end = series[index].date;
      } else if (!below && current) {
        windows.push(current);
        current = null;
      }
      if (below && series[index].date >= windowStart) {
        current.days++;
        current.shares += 100 / series[index].close;
        buys.push({ date: series[index].date, price: series[index].close });
      }
    }
    if (current) windows.push(current);
    const invested = windows.reduce(
      (sum, window) => sum + window.days * 100,
      0,
    );
    const investedShares = windows.reduce(
      (sum, window) => sum + window.shares,
      0,
    );
    const dcaValue = investedShares * lastClose;
    const dcaReturn = invested ? dcaValue / invested - 1 : null;
    const dcaProfit = invested ? dcaValue - invested : null;
    const dcaAnchorClose = buys.length ? buys[0].price : windowRows[0].close;
    const dcaBuyHold = lastClose / dcaAnchorClose - 1;
    return {
      name,
      tag,
      return: dcaReturn,
      profit: dcaProfit,
      buys,
      latest: invested
        ? {
            type: "buy",
            text: `${windows.filter((window) => window.days > 0).length} 段定投窗口 · 共 ${invested} 元`,
          }
        : { type: "hold", text: "所选范围内无定投机会" },
      stats: [
        {
          label: "定投收益",
          value: percentText(dcaReturn),
          className: (dcaReturn || 0) >= 0 ? "positive" : "negative",
        },
        {
          label: "总收益",
          value: Number.isFinite(dcaProfit) ? `${signed(dcaProfit)} 元` : "—",
          className: (dcaProfit || 0) >= 0 ? "positive" : "negative",
        },
        {
          label: "定投起持有",
          value: percentText(dcaBuyHold),
          className: dcaBuyHold >= 0 ? "positive" : "negative",
        },
        { label: "定投天数", value: `${invested / 100} 天` },
        {
          label: "投入金额",
          value: `${invested.toLocaleString("en-US")} 元`,
        },
      ],
      rows: windows
        .filter((window) => window.days > 0)
        .slice(-6)
        .reverse()
        .map((window) => {
          const windowValue = window.shares * lastClose;
          const windowReturn = window.days
            ? windowValue / (window.days * 100) - 1
            : null;
          return {
            left:
              window.start === window.end
                ? window.start
                : `${window.start} ~ ${window.end}`,
            center: `定投${window.days}天 · ${(window.days * 100).toLocaleString("en-US")}元`,
            centerClass: "positive",
            right: percentText(windowReturn),
            rightClass: (windowReturn || 0) >= 0 ? "positive" : "negative",
          };
        }),
    };
  };
  const buildGradientDca = () => {
    const closes = series.map((row) => row.close);
    const maOf = (period, index) =>
      (prefix[index + 1] - prefix[index + 1 - period]) / period;
    let invested = 0;
    let shares = 0;
    let days = 0;
    let minAmount = Infinity;
    let maxAmount = -Infinity;
    const dayRows = [];
    for (let index = 0; index < series.length; index++) {
      const row = series[index];
      if (row.date < windowStart) continue;
      const ready = [20, 60, 120].filter((period) => index >= period - 1);
      const below = ready.filter(
        (period) => row.close < maOf(period, index),
      ).length;
      const amount = 100 + below * 25 - (ready.length - below) * 25;
      invested += amount;
      shares += amount / row.close;
      days++;
      minAmount = Math.min(minAmount, amount);
      maxAmount = Math.max(maxAmount, amount);
      dayRows.push({ date: row.date, amount, close: row.close });
    }
    const value = shares * lastClose;
    const strategyReturn = invested ? value / invested - 1 : null;
    const profit = invested ? value - invested : null;
    const buyHold = lastClose / windowRows[0].close - 1;
    return {
      name: "我的策略·均线梯度定投",
      tag: `每日100元 ± 25×低于/高于MA20·60·120 (${minAmount}~${maxAmount}元)`,
      return: strategyReturn,
      profit,
      buys: dayRows.map((row) => ({ date: row.date, price: row.close })),
      latest: days
        ? {
            type: "buy",
            text: `${days} 个交易日 · 共投入 ${invested.toLocaleString("en-US")} 元 · 日均 ${(invested / days).toFixed(0)} 元`,
          }
        : { type: "hold", text: "所选范围内数据不足" },
      stats: [
        {
          label: "定投收益",
          value: percentText(strategyReturn),
          className: (strategyReturn || 0) >= 0 ? "positive" : "negative",
        },
        {
          label: "总收益",
          value: Number.isFinite(profit) ? `${signed(profit)} 元` : "—",
          className: (profit || 0) >= 0 ? "positive" : "negative",
        },
        {
          label: "定投起持有",
          value: percentText(buyHold),
          className: buyHold >= 0 ? "positive" : "negative",
        },
        { label: "定投天数", value: `${days} 天` },
        {
          label: "投入金额",
          value: `${invested.toLocaleString("en-US")} 元`,
        },
      ],
      rows: dayRows
        .slice(-6)
        .reverse()
        .map((row) => ({
          left: row.date,
          center: `当日投 ${row.amount} 元`,
          centerClass: row.amount > 100 ? "positive" : "negative",
          right: percentText(lastClose / row.close - 1),
          rightClass: lastClose / row.close - 1 >= 0 ? "positive" : "negative",
        })),
    };
  };
  const gradient = buildGradientDca();
  const dca = buildDca(
    "我的策略·120均线定投",
    "MA120 · 跌破日定投100元 / 涨回停止",
    120,
  );
  const dca20 = buildDca(
    "我的策略·20均线定投",
    "MA20 · 跌破日定投100元 / 涨回停止",
    20,
  );
  const dca60 = buildDca(
    "我的策略·60均线定投",
    "MA60 · 跌破日定投100元 / 涨回停止",
    60,
  );
  const regularInvested = windowRows.length * 100;
  const regularShares = windowRows.reduce(
    (sum, row) => sum + 100 / row.close,
    0,
  );
  const regularValue = regularShares * lastClose;
  const regularReturn = regularValue / regularInvested - 1;
  const regularProfit = regularValue - regularInvested;
  const regularBuyHold = lastClose / windowRows[0].close - 1;
  const regular = {
    name: "普通定投·每日100元",
    tag: "每个交易日定投100元",
    return: regularReturn,
    profit: regularProfit,
    buys: windowRows.map((row) => ({ date: row.date, price: row.close })),
    latest: {
      type: "buy",
      text: `${windowRows[0].date} 起每日定投 · 共 ${regularInvested.toLocaleString("en-US")} 元`,
    },
    stats: [
      {
        label: "定投收益",
        value: percentText(regularReturn),
        className: regularReturn >= 0 ? "positive" : "negative",
      },
      {
        label: "总收益",
        value: `${signed(regularProfit)} 元`,
        className: regularProfit >= 0 ? "positive" : "negative",
      },
      {
        label: "定投起持有",
        value: percentText(regularBuyHold),
        className: regularBuyHold >= 0 ? "positive" : "negative",
      },
      { label: "定投天数", value: `${windowRows.length} 天` },
      {
        label: "投入金额",
        value: `${regularInvested.toLocaleString("en-US")} 元`,
      },
    ],
    rows: [
      {
        left: `${windowRows[0].date} ~ ${windowRows[windowRows.length - 1].date}`,
        center: "每日定投100元",
        centerClass: "positive",
        right: percentText(regularReturn),
        rightClass: regularReturn >= 0 ? "positive" : "negative",
      },
    ],
  };
  const list = [dca, dca20, dca60, gradient, regular];
  if (btcStrategy.value) list.push(btcStrategy.value);
  return [
    ...list.map((item) => ({ ...item, group: "定投类" })),
    ...buildExtraStrategies({
      series,
      windowStart,
      symbol: symbol.value,
      label: title.value,
      reference: referenceRows.value,
    }),
  ];
});
const strategyGroup = ref("");
const strategyGroupOptions = computed(() => [
  ...new Set(strategies.value.map((item) => item.group)),
]);
const rankedStrategies = computed(() =>
  strategies.value
    .filter(
      (item) => !strategyGroup.value || item.group === strategyGroup.value,
    )
    .sort(
      (left, right) => (right.return ?? -Infinity) - (left.return ?? -Infinity),
    ),
);
const referenceMissing = computed(() =>
  referenceSymbols(symbol.value).some(
    (code) => !referenceRows.value[code]?.length,
  ),
);
function loadReferenceRows() {
  for (const code of referenceSymbols(symbol.value)) {
    if (referenceRows.value[code]?.length || referencePending.has(code))
      continue;
    referencePending.add(code);
    fetchStockData(code, "10y")
      .then((response) => {
        if (disposed) return;
        referenceRows.value = {
          ...referenceRows.value,
          [code]: cleanRows(response.data?.data),
        };
      })
      .catch(() => {})
      .finally(() => referencePending.delete(code));
  }
}
watch([view, symbol], () => {
  if (view.value === "strategy") loadReferenceRows();
});

const btcStrategy = computed(() => {
  if (symbol.value !== "BTC-USD") return null;
  const series = strategyRows.value;
  if (series.length < 1200) return null;
  const windowStart = windowStartDate();
  const windowRows = series.filter((row) => row.date >= windowStart);
  if (windowRows.length < 2) return null;
  const lenBars = 1092;
  const rankBars = 1460;
  const topPct = 80;
  const sma = new Array(series.length).fill(null);
  let total = 0;
  for (let index = 0; index < series.length; index++) {
    total += series[index].close;
    if (index >= lenBars) total -= series[index - lenBars].close;
    if (index >= lenBars - 1) sma[index] = total / lenBars;
  }
  const mults = [];
  const sortedMults = [];
  const insertSorted = (value) => {
    let low = 0;
    let high = sortedMults.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sortedMults[mid] < value) low = mid + 1;
      else high = mid;
    }
    sortedMults.splice(low, 0, value);
  };
  const bands = new Array(series.length).fill(null);
  for (let index = 0; index < series.length; index++) {
    if (sma[index] === null) continue;
    const mult = series[index].close / sma[index];
    mults.push(mult);
    insertSorted(mult);
    if (mults.length > rankBars) {
      const oldest = mults.shift();
      const position = sortedMults.indexOf(oldest);
      if (position >= 0) sortedMults.splice(position, 1);
    }
    const topMult =
      sortedMults.length >= Math.round(rankBars * 0.8)
        ? percentileOfSorted(sortedMults, topPct)
        : null;
    bands[index] = {
      date: series[index].date,
      bottom: sma[index],
      top: topMult === null ? null : sma[index] * topMult,
      mult,
      zone:
        mult <= 1
          ? "bottom"
          : topMult !== null && mult >= topMult
            ? "top"
            : "middle",
    };
  }
  const buys = [];
  const sells = [];
  const windows = [];
  const transitions = [];
  let current = null;
  let active = false;
  let invested = 0;
  let shares = 0;
  for (let index = 0; index < series.length; index++) {
    const band = bands[index];
    if (!band) continue;
    // 进入底部区开始定投，进入顶部区才停止；中间区沿用之前的状态
    const wasActive = active;
    if (band.zone === "bottom") active = true;
    else if (band.zone === "top") active = false;
    if (series[index].date < windowStart) continue;
    if (active !== wasActive) {
      transitions.push({
        type: active ? "bottom" : "top",
        date: band.date,
        mult: band.mult,
      });
      if (!active) sells.push({ date: band.date, price: series[index].close });
    }
    if (active) {
      if (!current)
        current = { start: band.date, end: band.date, days: 0, shares: 0 };
      current.end = band.date;
      current.days++;
      current.shares += 100 / series[index].close;
      invested += 100;
      shares += 100 / series[index].close;
      buys.push({ date: band.date, price: series[index].close });
    } else if (current) {
      windows.push(current);
      current = null;
    }
  }
  if (current) windows.push(current);
  const lastBand = bands.filter(Boolean).at(-1);
  const lastClose = series.at(-1).close;
  const value = shares * lastClose;
  const strategyReturn = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const firstBuy = buys[0];
  const buyHold = firstBuy ? lastClose / firstBuy.price - 1 : null;
  return {
    name: "BTC·156周均线倍数定投",
    tag: "156周均线倍数≤1 日投100元 · 进入顶部区停止",
    return: strategyReturn,
    profit,
    buys,
    sells,
    bands: bands.filter(Boolean),
    latestMult: lastBand ? lastBand.mult : null,
    latestZone: lastBand ? lastBand.zone : null,
    latest: invested
      ? {
          type: "buy",
          text: `${windows.filter((window) => window.days > 0).length} 段定投窗口 · 共 ${invested} 元`,
        }
      : { type: "hold", text: "所选范围内无底部区定投机会" },
    stats: [
      {
        label: "定投收益",
        value: percentText(strategyReturn),
        className: (strategyReturn || 0) >= 0 ? "positive" : "negative",
      },
      {
        label: "总收益",
        value: Number.isFinite(profit) ? `${signed(profit)} 元` : "—",
        className: (profit || 0) >= 0 ? "positive" : "negative",
      },
      {
        label: "定投起持有",
        value: percentText(buyHold),
        className: (buyHold || 0) >= 0 ? "positive" : "negative",
      },
      { label: "定投天数", value: `${invested / 100} 天` },
      { label: "投入金额", value: `${invested.toLocaleString("en-US")} 元` },
    ],
    rows: transitions
      .slice(-6)
      .reverse()
      .map((transition) => ({
        left: transition.date,
        center:
          transition.type === "bottom"
            ? "进入底部区 · 开始定投"
            : "进入顶部区 · 停止定投",
        centerClass: transition.type === "bottom" ? "positive" : "negative",
        right: `${transition.mult.toFixed(2)} 倍`,
        rightClass: transition.type === "bottom" ? "positive" : "negative",
      })),
  };
});

function storeQuote(value, data) {
  const last = data.at(-1);
  const previous = data.at(-2);
  if (!last) return;
  quotes.value[value] = {
    ...last,
    change: previous ? last.close - previous.close : null,
    percent: previous?.close ? (last.close / previous.close - 1) * 100 : null,
  };
}

async function load(background = false) {
  // 前台加载中不启动后台刷新，否则会作废前台请求导致 loading 卡住
  if (background && loading.value) return;
  const current = ++requestId;
  const selected = symbol.value;
  if (!background) {
    loading.value = true;
    error.value = "";
    hovered.value = null;
    rows.value = [];
  }
  try {
    const response = await fetchStockData(selected, period.value);
    if (current !== requestId || disposed) return;
    const unique = new Map();
    for (const row of response.data?.data || []) {
      if (
        /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
        [row.open, row.high, row.low, row.close, row.volume].every(
          Number.isFinite,
        )
      )
        unique.set(row.date, row);
    }
    const data = [...unique.values()].sort((left, right) =>
      left.date.localeCompare(right.date),
    );
    if (!data.length) {
      if (!background) throw new Error("该标的暂无可用日线数据");
      return;
    }
    rows.value = data;
    storeQuote(selected, data);
    if (strategySymbol !== selected) {
      strategySymbol = selected;
      strategyRows.value = [];
      // BTC 顶部线需要 156 周均线 + 4 年倍数分位，10 年数据不够
      fetchStockData(selected, selected === "BTC-USD" ? "max" : "10y")
        .then((response) => {
          if (disposed || strategySymbol !== selected) return;
          const uniqueRows = new Map();
          for (const row of response.data?.data || []) {
            if (
              /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
              [row.open, row.high, row.low, row.close, row.volume].every(
                Number.isFinite,
              )
            )
              uniqueRows.set(row.date, row);
          }
          strategyRows.value = [...uniqueRows.values()].sort((left, right) =>
            left.date.localeCompare(right.date),
          );
        })
        .catch(() => {});
    }
    updatedAt.value = new Date(response.timestamp).toLocaleTimeString("zh-CN", {
      hour12: false,
    });
  } catch (failure) {
    if (current === requestId && !disposed && !background)
      error.value = failure.message;
  } finally {
    if (current === requestId && !disposed && !background)
      loading.value = false;
  }
}

async function refreshQuotes() {
  if (!symbols.value.length) return;
  try {
    const quotesResponse = await fetchStockQuotes(symbols.value);
    if (disposed) return;
    for (const [value, quote] of Object.entries(quotesResponse.quotes || {})) {
      quotes.value[value] = {
        close: quote.close,
        date: quote.date,
        change: quote.change,
        percent: quote.percent,
      };
    }
  } catch {}
}

async function loadList() {
  listError.value = "";
  try {
    const response = await fetchStocksList();
    if (disposed) return;
    symbols.value = [
      "^NDX",
      ...response.stocks.filter((value) => value !== "^NDX"),
    ];
    await refreshQuotes();
  } catch (failure) {
    listError.value = failure.message;
  }
}

function select(value) {
  symbol.value = value;
}
const strategySaveState = ref({ busy: false, text: "", error: false });
async function saveStrategiesNow() {
  const state = strategySaveState.value;
  if (state.busy || !strategies.value.length) return;
  state.busy = true;
  state.text = "";
  try {
    const response = await saveStrategies({
      symbol: symbol.value,
      period: period.value,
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
function openStrategy(item) {
  activeStrategy.value = {
    name: item.name,
    buys: item.buys.map((buy) => ({ date: buy.date, price: buy.price })),
    sells: (item.sells || []).map((sell) => ({
      date: sell.date,
      price: sell.price,
    })),
    latestMult: item.latestMult ?? null,
    latestZone: item.latestZone ?? null,
    bands: (item.bands || []).map((band) => ({
      date: band.date,
      bottom: band.bottom,
      top: band.top,
      zone: band.zone,
    })),
  };
  view.value = "chart";
}
function clearStrategyMarkers() {
  activeStrategy.value = null;
}
function toggleMeasure() {
  measureMode.value = !measureMode.value;
  if (!measureMode.value) {
    measureResult.value = null;
    chartRef.value?.clearMeasure();
  }
}
function clearMeasureResult() {
  measureResult.value = null;
  chartRef.value?.clearMeasure();
}
function toggleFavorite(value) {
  favorites.value = favorites.value.includes(value)
    ? favorites.value.filter((item) => item !== value)
    : [...favorites.value, value];
}
async function focusSearch() {
  sidebar.value = true;
  await nextTick();
  searchInput.value?.focus();
  searchInput.value?.scrollIntoView({ block: "nearest" });
}
function notify(message) {
  notice.value = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    notice.value = "";
  }, 3500);
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await workspace.value.requestFullscreen();
  } catch {
    notify("当前浏览器不支持全屏显示");
  }
}
function exportCSV() {
  const content = [
    "date,open,high,low,close,volume",
    ...bars.value.map((row) =>
      [row.date, row.open, row.high, row.low, row.close, row.volume].join(","),
    ),
  ].join("\n");
  const url = URL.createObjectURL(
    new Blob([content], { type: "text/csv;charset=utf-8;" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `${ticker(symbol.value)}-${interval.value}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
function screenshot() {
  const image = chartRef.value?.screenshot();
  if (!image) return;
  const link = document.createElement("a");
  link.href = image;
  link.download = `${ticker(symbol.value)}-${interval.value}.png`;
  link.click();
}
function marketOpen() {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date()).map((part) => [part.type, part.value]),
  );
  if (["Sat", "Sun"].includes(parts.weekday)) return false;
  const minutes = parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10);
  return minutes >= 570 && minutes <= 960;
}
watch([symbol, period], () => load());
watch(view, (value) => {
  if (value === "holdings") loadHoldingPrices(true);
});
watch(interval, () => {
  hovered.value = null;
});
function closeIndicatorMenu(event) {
  if (!indicatorMenu.value?.contains(event.target)) indicatorOpen.value = false;
}
async function refreshLive() {
  if (liveRefreshing || document.hidden) return;
  liveRefreshing = true;
  try {
    await Promise.all([
      marketOpen() || symbol.value.endsWith("-USD") ? load(true) : null,
      refreshQuotes(),
    ]);
  } finally {
    liveRefreshing = false;
  }
}
onMounted(() => {
  document.addEventListener("pointerdown", closeIndicatorMenu);
  load();
  loadList();
  loadHoldings();
  fetchSystemStatus()
    .then((response) => {
      if (!disposed) connected.value = response.status === "running";
    })
    .catch(() => {
      connected.value = false;
    });
  fetchNAS100Data()
    .then((response) => {
      if (disposed || quotes.value["^NDX"]) return;
      const data = response.data;
      if (data)
        quotes.value["^NDX"] = {
          close: data.price,
          date: data.date,
          change: null,
          percent: null,
        };
    })
    .catch(() => {});
  poll = setInterval(refreshLive, LIVE_REFRESH_MS);
  holdingsPoll = setInterval(() => {
    if (view.value === "holdings") loadHoldingPrices(true);
  }, 30000);
});
onUnmounted(() => {
  disposed = true;
  requestId++;
  document.removeEventListener("pointerdown", closeIndicatorMenu);
  clearInterval(poll);
  clearInterval(holdingsPoll);
  clearTimeout(noticeTimer);
  saveHoldingsNow();
});
</script>

<template>
  <div ref="workspace" class="market-workspace" :data-theme="theme">
    <header class="app-header">
      <a class="brand" href="/" aria-label="AssetWise 首页"
        ><span class="brand-mark"><Activity :size="22" /></span
        ><strong>Asset<span>Wise</span></strong></a
      >
      <nav class="main-nav" aria-label="工作区视图">
        <button :class="{ active: view === 'chart' }" @click="view = 'chart'">
          <CandlestickChart :size="16" />行情图表
        </button>
        <button
          :class="{ active: view === 'strategy' }"
          @click="view = 'strategy'"
        >
          <Target :size="16" />交易策略
        </button>
        <button
          :class="{ active: view === 'holdings' }"
          @click="view = 'holdings'"
        >
          <BarChart3 :size="16" />持仓分析
        </button>
        <button :class="{ active: view === 'data' }" @click="view = 'data'">
          <Table2 :size="16" />历史数据
        </button>
        <button :class="{ active: view === 'bill' }" @click="view = 'bill'">
          <Receipt :size="16" />账单分析
        </button>
        <button
          :class="{ active: view === 'treasury' }"
          @click="view = 'treasury'"
        >
          <Landmark :size="16" />美债收益率
        </button>
      </nav>
      <div class="header-right">
        <span class="connection"
          ><i :class="{ online: connected }"></i
          >{{
            connected === null
              ? "连接检查中"
              : connected
                ? "服务已连接"
                : "服务未连接"
          }}</span
        ><button
          class="icon-button"
          :title="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          :aria-label="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          @click="theme = theme === 'dark' ? 'light' : 'dark'"
        >
          <Sun v-if="theme === 'dark'" :size="18" /><Moon
            v-else
            :size="18"
          /></button
        ><button
          class="avatar"
          :title="`${getStoredUser() || 'A'}（点击退出登录）`"
          aria-label="退出登录"
          @click="logout"
        >
          {{ (getStoredUser() || "A").charAt(0).toUpperCase() }}
        </button>
      </div>
    </header>

    <div v-show="!pageView" class="chart-toolbar">
      <button class="symbol-picker" title="搜索标的" @click="focusSearch">
        <Search :size="17" /><strong>{{ ticker(symbol) }}</strong
        ><ChevronDown :size="13" />
      </button>
      <span v-if="view === 'chart'" class="toolbar-separator"></span>
      <div
        v-if="view === 'chart'"
        class="intervals"
        role="group"
        aria-label="K线周期"
      >
        <button
          v-for="item in [
            { value: 'D', label: '日' },
            { value: 'W', label: '周' },
            { value: 'M', label: '月' },
          ]"
          :key="item.value"
          :class="{ selected: interval === item.value }"
          :aria-pressed="interval === item.value"
          @click="interval = item.value"
        >
          {{ item.label }}
        </button>
      </div>
      <span v-if="view === 'chart'" class="toolbar-separator"></span>
      <div
        v-if="view === 'chart'"
        ref="indicatorMenu"
        class="indicator-menu"
        @keydown.esc="indicatorOpen = false"
      >
        <button
          class="tool-button"
          :class="{ selected: indicatorOpen }"
          aria-haspopup="true"
          :aria-expanded="indicatorOpen"
          title="选择指标"
          @click="indicatorOpen = !indicatorOpen"
        >
          <Layers :size="17" /><span>指标</span><ChevronDown :size="13" />
        </button>
        <div
          v-if="indicatorOpen"
          class="indicator-panel"
          role="group"
          aria-label="指标"
        >
          <label class="indicator-option">
            <input v-model="showAverage" type="checkbox" /><TrendingUp
              :size="15"
            />MA(20,60,120)
          </label>
          <label class="indicator-option">
            <input v-model="showVolume" type="checkbox" /><BarChart3
              :size="15"
            />成交量
          </label>
          <label class="indicator-option">
            <input v-model="showMacd" type="checkbox" /><Activity
              :size="15"
            />MACD(12,26,9)
          </label>
        </div>
      </div>
      <div class="toolbar-spacer"></div>
      <button
        class="icon-button"
        title="刷新行情"
        aria-label="刷新行情"
        :disabled="loading"
        @click="load()"
      >
        <RefreshCw :size="17" :class="{ spinning: loading }" />
      </button>
      <button
        class="icon-button"
        title="下载图表截图"
        aria-label="下载图表截图"
        :disabled="view !== 'chart' || loading || !bars.length"
        @click="screenshot"
      >
        <Camera :size="17" />
      </button>
      <button
        class="icon-button fullscreen-button"
        title="全屏"
        aria-label="全屏"
        @click="fullscreen"
      >
        <Expand :size="17" />
      </button>
      <button
        class="icon-button"
        title="切换自选列表"
        aria-label="切换自选列表"
        :aria-pressed="sidebar"
        @click="sidebar = !sidebar"
      >
        <PanelRightClose v-if="sidebar" :size="18" /><PanelRightOpen
          v-else
          :size="18"
        />
      </button>
    </div>

    <BillAnalysis v-if="view === 'bill'" />
    <TreasuryYields v-if="view === 'treasury'" />

    <div
      v-show="!pageView"
      class="workspace-body"
      :class="{ 'sidebar-hidden': !sidebar }"
      :style="sidebarWidth ? { '--sidebar-w': `${sidebarWidth}px` } : null"
    >
      <aside class="drawing-rail" aria-label="图表工具">
        <button
          class="icon-button"
          :class="{ 'rail-active': showCrosshair }"
          title="十字光标"
          aria-label="十字光标"
          :aria-pressed="showCrosshair"
          @click="showCrosshair = !showCrosshair"
        >
          <Crosshair :size="21" />
        </button>
        <span class="rail-divider"></span>
        <button
          class="icon-button"
          title="放大图表"
          aria-label="放大图表"
          :disabled="view !== 'chart'"
          @click="chartRef?.zoom(1.3)"
        >
          <ZoomIn :size="21" />
        </button>
        <button
          class="icon-button"
          title="缩小图表"
          aria-label="缩小图表"
          :disabled="view !== 'chart'"
          @click="chartRef?.zoom(0.75)"
        >
          <ZoomOut :size="21" />
        </button>
        <button
          class="icon-button"
          title="适应全部数据"
          aria-label="适应全部数据"
          :disabled="view !== 'chart'"
          @click="chartRef?.fit()"
        >
          <Maximize :size="20" />
        </button>
        <span class="rail-divider"></span>
        <button
          class="icon-button"
          :class="{ 'rail-active': measureMode }"
          title="测量收益：在图中点击两点测区间涨跌幅"
          aria-label="测量收益"
          :aria-pressed="measureMode"
          :disabled="view !== 'chart'"
          @click="toggleMeasure"
        >
          <Ruler :size="21" />
        </button>
        <button
          class="icon-button"
          :class="{ 'rail-active': showAverage }"
          title="移动平均线"
          aria-label="移动平均线"
          :aria-pressed="showAverage"
          @click="showAverage = !showAverage"
        >
          <TrendingUp :size="21" />
        </button>
        <button
          class="icon-button"
          title="导出当前K线 CSV"
          aria-label="导出当前K线 CSV"
          :disabled="!bars.length"
          @click="exportCSV"
        >
          <ArrowDownToLine :size="20" />
        </button>
        <div class="rail-bottom"><span class="rail-dot"></span></div>
      </aside>

      <main class="chart-main">
        <section
          class="instrument-header"
          v-if="view === 'chart' || view === 'data'"
        >
          <div class="instrument-title">
            <span class="instrument-icon">{{
              ticker(symbol).slice(0, 1)
            }}</span>
            <div>
              <h1>
                {{ title
                }}<span class="exchange">{{ exchangeOf(symbol) }}</span>
              </h1>
              <p>
                {{ ticker(symbol) }}<span>·</span>{{ intervalName
                }}<span>·</span
                >{{
                  isIndex(symbol)
                    ? "指数 / 点"
                    : symbol.endsWith("-USD")
                      ? "加密货币 / USD"
                      : "股票 / USD"
                }}
              </p>
            </div>
            <button
              class="icon-button instrument-star"
              title="加入或移出自选"
              aria-label="加入或移出自选"
              @click="toggleFavorite(symbol)"
            >
              <Star
                :size="17"
                :class="{ starred: favorites.includes(symbol) }"
              />
            </button>
          </div>
          <div
            class="instrument-price"
            :class="rising ? 'positive' : 'negative'"
          >
            <strong>{{ price(latest?.close) }}</strong
            ><span
              >{{ signed(quote?.change) }}
              <span v-if="Number.isFinite(quote?.percent)"
                >({{ signed(quote.percent) }}%)</span
              ></span
            >
          </div>
        </section>

        <div class="chart-surface" v-if="view === 'chart'">
          <div class="ohlc-strip">
            <span class="bar-date">{{ activeBar?.date || "—" }}</span
            ><span
              v-for="item in [
                { key: 'open', name: '开' },
                { key: 'high', name: '高' },
                { key: 'low', name: '低' },
                { key: 'close', name: '收' },
              ]"
              :key="item.key"
              >{{ item.name }}
              <b
                :class="
                  activeBar?.close >= activeBar?.open ? 'positive' : 'negative'
                "
                >{{ price(activeBar?.[item.key]) }}</b
              ></span
            ><template v-if="showAverage"
              ><span
                v-for="item in movingAverages"
                :key="item.period"
                class="average-label"
                :style="{ color: averageColors[item.period] }"
                >MA{{ item.period }} <b>{{ number(item.value) }}</b></span
              ></template
            >
          </div>
          <div class="plot-area">
            <CandleChart
              ref="chartRef"
              :bars="bars"
              :show-volume="showVolume"
              :show-average="showAverage"
              :average-periods="[20, 60, 120]"
              :show-crosshair="showCrosshair"
              :show-macd="showMacd"
              :macd="macd"
              :theme="theme"
              :buy-markers="activeStrategy?.buys || []"
              :sell-markers="activeStrategy?.sells || []"
              :zone-bands="activeStrategy?.bands || []"
              :measure-mode="measureMode"
              @hover="hovered = $event"
              @measure="measureResult = $event"
            />
            <div
              v-if="loading || error || !bars.length"
              class="chart-overlay"
              :role="error ? 'alert' : 'status'"
            >
              <template v-if="loading"
                ><LoaderCircle class="spinning" :size="25" /><span
                  >正在获取 {{ ticker(symbol) }} 行情</span
                ></template
              ><template v-else
                ><Activity :size="28" /><strong>{{
                  error || "暂无行情数据"
                }}</strong
                ><button class="retry-button" @click="load()">
                  重新加载
                </button></template
              >
            </div>
            <div
              v-if="bars.length && !loading"
              class="chart-watermark"
              aria-hidden="true"
            >
              {{ ticker(symbol)
              }}<span>{{ exchangeOf(symbol) }} · {{ intervalName }}</span>
            </div>
            <div v-if="showVolume && bars.length" class="volume-legend">
              成交量 <b>{{ compact(activeBar?.volume) }}</b>
            </div>
            <div
              v-if="showMacd && bars.length && activeMacd"
              class="macd-legend"
            >
              MACD
              <b>DIF {{ number(activeMacd.dif, 3) }}</b>
              <b>DEA {{ number(activeMacd.dea, 3) }}</b>
              <b :class="activeMacd.hist >= 0 ? 'positive' : 'negative'">
                {{ number(activeMacd.hist, 3) }}</b
              >
            </div>
            <div
              v-if="measureResult && measureReturn !== null"
              class="measure-result"
            >
              <span class="measure-label">区间收益</span>
              <b :class="measureReturn >= 0 ? 'positive' : 'negative'">{{
                percentText(measureReturn)
              }}</b>
              <span
                >{{ measureResult.from.date }} →
                {{ measureResult.to.date }}</span
              >
              <span
                >价差
                {{
                  signed(measureResult.to.price - measureResult.from.price)
                }}</span
              >
              <button
                class="strategy-markers-clear"
                aria-label="清除测量"
                title="清除测量"
                @click="clearMeasureResult"
              >
                ✕
              </button>
            </div>
            <div v-if="activeStrategy" class="strategy-markers-legend">
              <span class="marker-arrow">▲</span>
              {{ activeStrategy.name }} 买入点
              <template v-if="activeStrategy.sells.length">
                <span class="marker-arrow sell">▼</span>停止定投
              </template>
              <template v-if="activeStrategy.latestMult !== null">
                <span class="legend-sep">·</span>
                <span class="zone-dot bottom"></span>底部线
                <span class="zone-dot top"></span>顶部线
                <span
                  class="zone-status"
                  :class="`zone-${activeStrategy.latestZone}`"
                  >{{ activeStrategy.latestMult.toFixed(2) }} 倍 ·
                  {{
                    {
                      bottom: "底部区·便宜",
                      top: "顶部区·贵",
                      middle: "中间区",
                    }[activeStrategy.latestZone] || activeStrategy.latestZone
                  }}</span
                >
              </template>
              <button
                class="strategy-markers-clear"
                aria-label="清除买入点标记"
                title="清除买入点标记"
                @click="clearStrategyMarkers"
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        <div v-else-if="view === 'strategy'" class="strategy-view">
          <div class="strategy-heading">
            <h2>交易策略</h2>
            <select
              v-model="strategyGroup"
              class="strategy-filter"
              aria-label="策略类型"
            >
              <option value="">全部类型</option>
              <option
                v-for="group in strategyGroupOptions"
                :key="group"
                :value="group"
              >
                {{ group }}
              </option>
            </select>
            <span
              >基于 {{ rows.length }} 个交易日 · {{ intervalName }} ·
              仅用于研究，非投资建议</span
            >
            <span
              v-if="strategySaveState.text"
              :class="strategySaveState.error ? 'negative' : 'positive'"
              role="status"
              >{{ strategySaveState.text }}</span
            >
            <button
              class="strategy-save"
              :disabled="
                strategySaveState.busy || loading || !strategies.length
              "
              @click="saveStrategiesNow"
            >
              {{ strategySaveState.busy ? "保存中…" : "保存到数据库" }}
            </button>
          </div>
          <div v-if="loading || error" class="table-message" role="status">
            {{ loading ? "正在加载行情…" : error }}
          </div>
          <div
            v-else-if="!strategies.length"
            class="table-message"
            role="status"
          >
            数据不足，无法计算策略指标（至少需要 60 个交易日）
          </div>
          <template v-else>
            <p v-if="referenceMissing" class="strategy-note">
              参考指数数据未就绪（加载中或失败），配对、轮动、双动量与因子策略暂缺
            </p>
            <div
              v-if="!rankedStrategies.length"
              class="table-message"
              role="status"
            >
              该类型暂无可用策略
            </div>
            <div class="strategy-grid">
              <section
                v-for="item in rankedStrategies"
                :key="item.name"
                class="strategy-card"
                :class="{
                  'strategy-card-active': activeStrategy?.name === item.name,
                }"
                role="button"
                tabindex="0"
                title="点击在行情图表查看标记位置"
                @click="openStrategy(item)"
                @keydown.enter.prevent="openStrategy(item)"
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
              价值、质量等基本面因子，以及事件驱动、套利、做市与高频策略需要财报、事件或盘口数据，当前数据源无法回测。回测按收盘价成交，不计手续费与滑点，现金不计息。
            </p>
          </template>
        </div>

        <div v-else-if="view === 'holdings'" class="holdings-view">
          <div class="holdings-heading">
            <h2>持仓分析</h2>
            <span
              >输入各资产持仓数量或金额（人民币）· 按最新价与 USD/CNY
              汇率双向换算 · 饼图展示金额占比 · 仅用于研究，非投资建议</span
            >
          </div>
          <div class="holdings-layout">
            <section class="holdings-pie-card">
              <HoldingsPie
                :items="holdingPieItems"
                :total="holdingTotal"
                :theme="theme"
              />
              <div class="holdings-pie-summary">
                <span>持有 {{ holdingActiveCount }} 个资产</span
                ><template v-if="holdingTopAsset"
                  ><span>最大持仓 {{ holdingTopAsset.name }}</span
                  ><span class="positive"
                    >{{ holdingTopAsset.percent.toFixed(1) }}%</span
                  ></template
                ><template v-if="hasHoldingDayChange"
                  ><span>今日盈亏</span
                  ><span :class="holdingDayClass"
                    >{{ signed(holdingDayPnl) }} 元 ({{
                      signedPct(holdingDayPct)
                    }})</span
                  ></template
                >
              </div>
            </section>
            <section class="holdings-editor">
              <div class="holdings-editor-head">
                <span>资产</span><span>持仓数量</span
                ><span>最新价（人民币）</span><span>今日涨跌</span
                ><span>持仓金额（人民币）</span><span>加仓金额（人民币）</span
                ><span>占比</span>
              </div>
              <div
                v-for="item in holdingPieItems"
                :key="item.symbol"
                class="holdings-editor-row"
              >
                <span class="asset-cell"
                  ><i :style="{ background: item.color }"></i
                  ><b>{{ item.name }}</b
                  ><small>{{ ticker(item.symbol) }}</small></span
                >
                <label class="qty-cell"
                  ><input
                    type="number"
                    min="0"
                    step="any"
                    :value="holdingQuantities[item.symbol]"
                    @input="
                      setHoldingQuantity(item.symbol, $event.target.value)
                    "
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
                    item.dayPnl > 0
                      ? 'positive'
                      : item.dayPnl < 0
                        ? 'negative'
                        : ''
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
                    @input="setHoldingAmount(item.symbol, $event.target.value)"
                    :aria-label="`${item.name} 持仓金额`"
                    placeholder="0"
                  /><span>元（人民币）</span></label
                >
                <label class="qty-cell"
                  ><input
                    type="number"
                    min="0"
                    step="any"
                    v-model.number="holdingAdditions[item.symbol]"
                    :disabled="!item.price"
                    @keydown.enter.prevent="applyHoldingAddition(item.symbol)"
                    :aria-label="`${item.name} 加仓金额`"
                    placeholder="0"
                  /><span>元（人民币）</span></label
                >
                <span class="pct-cell">{{ item.percent.toFixed(1) }}%</span>
              </div>
              <div class="holdings-editor-total">
                <span>合计持仓金额</span
                ><strong>{{ number(holdingTotal) }} 元（人民币）</strong>
              </div>
              <div class="holdings-editor-total add-total">
                <span>合计加仓金额</span
                ><strong>{{ number(holdingAddTotal) }} 元（人民币）</strong>
              </div>
              <div class="holdings-editor-total day-total">
                <span>今日持仓盈亏</span
                ><strong v-if="hasHoldingDayChange" :class="holdingDayClass"
                  >{{ signed(holdingDayPnl) }} 元 ({{
                    signedPct(holdingDayPct)
                  }})</strong
                ><strong v-else>—</strong>
              </div>
              <p class="holdings-editor-note">
                数量与金额均可输入、按最新价与汇率双向换算 · 加仓金额输入后按
                Enter 加入持仓，其余不计入占比 ·
                今日涨跌按最新价与上一交易日收盘价计算（加密货币与汇率按 24
                小时前价格，含汇率变动）· 数据自动保存到服务器（换设备可见） ·
                价格与 USD/CNY 汇率来自 Yahoo Finance，进入本页后每 30
                秒自动更新
              </p>
            </section>
          </div>
        </div>

        <div v-else class="history-view">
          <div class="history-heading">
            <h2>{{ intervalName }}历史行情</h2>
            <button
              class="tool-button"
              :disabled="!bars.length"
              @click="exportCSV"
            >
              <ArrowDownToLine :size="16" />导出 CSV
            </button>
          </div>
          <div v-if="loading || error" class="table-message" role="status">
            {{ loading ? "正在加载行情…" : error }}
          </div>
          <div class="table-scroll" v-else>
            <table>
              <thead>
                <tr>
                  <th>日期</th>
                  <th>开盘</th>
                  <th>最高</th>
                  <th>最低</th>
                  <th>收盘</th>
                  <th>成交量</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in recentRows" :key="row.date">
                  <td>{{ row.date }}</td>
                  <td>{{ price(row.open) }}</td>
                  <td>{{ price(row.high) }}</td>
                  <td>{{ price(row.low) }}</td>
                  <td :class="row.close >= row.open ? 'positive' : 'negative'">
                    {{ price(row.close) }}
                  </td>
                  <td>{{ compact(row.volume) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="range-toolbar">
          <div
            v-if="view === 'chart' || view === 'strategy'"
            class="range-options"
            role="group"
            aria-label="历史数据范围"
          >
            <button
              v-for="item in periods"
              :key="item.value"
              :class="{ selected: period === item.value }"
              :aria-pressed="period === item.value"
              @click="period = item.value"
            >
              {{ item.label }}
            </button>
          </div>
          <ClockLabel class="range-clock" />
        </div>
        <section class="market-summary">
          <div>
            <span>最新交易日</span><strong>{{ latest?.date || "—" }}</strong>
          </div>
          <div>
            <span>当日开盘</span><strong>{{ price(latest?.open) }}</strong>
          </div>
          <div>
            <span>区间最高</span
            ><strong class="positive">{{ price(rangeHigh) }}</strong>
          </div>
          <div>
            <span>区间最低</span
            ><strong class="negative">{{ price(rangeLow) }}</strong>
          </div>
          <div>
            <span>当日成交量</span
            ><strong>{{ compact(latest?.volume) }}</strong>
          </div>
        </section>
      </main>

      <button
        v-if="!sidebar"
        class="sidebar-reveal"
        title="展开自选列表"
        aria-label="展开自选列表"
        @click="sidebar = true"
      >
        <PanelRightOpen :size="14" />
      </button>

      <aside v-if="sidebar" class="watchlist-sidebar">
        <div
          class="sidebar-resize"
          role="separator"
          aria-orientation="vertical"
          title="拖动调整宽度，拖到最右折叠，双击恢复"
          @pointerdown="startSidebarResize"
          @pointermove="moveSidebarResize"
          @pointerup="endSidebarResize"
          @pointercancel="endSidebarResize"
          @dblclick="resetSidebarResize"
        ></div>
        <div class="watchlist-heading">
          <h2>自选列表 <ChevronDown :size="13" /></h2>
          <button
            class="icon-button"
            title="搜索标的"
            aria-label="搜索标的"
            @click="focusSearch"
          >
            <Plus :size="19" />
          </button>
        </div>
        <label class="watchlist-search"
          ><Search :size="15" /><input
            ref="searchInput"
            v-model="search"
            placeholder="搜索代码或名称"
            aria-label="搜索代码或名称"
        /></label>
        <div class="watchlist-columns">
          <span>代码</span><span>最新价</span><span>涨跌幅</span>
        </div>
        <div class="watchlist-scroll">
          <p v-if="listError" class="list-message" role="alert">
            {{ listError }}<button @click="loadList">重试</button>
          </p>
          <p v-if="!filtered.length" class="list-message">
            {{
              search
                ? "没有匹配的标的"
                : "暂无自选标的，点击 + 搜索并点击星标添加"
            }}
          </p>
          <div
            v-for="value in filtered"
            :key="value"
            class="watchlist-row"
            :class="{ active: symbol === value }"
          >
            <button
              class="watchlist-select"
              :aria-label="`查看 ${ticker(value)}`"
              :aria-pressed="symbol === value"
              @click="select(value)"
            >
              <span class="ticker-cell"
                ><span class="ticker-symbol"
                  ><Star
                    :size="11"
                    class="row-star"
                    :class="{ starred: favorites.includes(value) }"
                    :aria-label="`收藏 ${ticker(value)}`"
                    @click.stop="toggleFavorite(value)"
                  />{{ ticker(value) }}</span
                ><small>{{ names[value] || "NASDAQ" }}</small></span
              ><span class="watch-price">{{ price(quotes[value]?.close) }}</span
              ><span
                class="watch-change"
                :class="
                  (quotes[value]?.percent || 0) >= 0 ? 'positive' : 'negative'
                "
                >{{
                  Number.isFinite(quotes[value]?.percent)
                    ? `${signed(quotes[value].percent)}%`
                    : "—"
                }}</span
              >
            </button>
          </div>
        </div>
        <section
          class="instrument-details"
          :class="{ resized: detailsHeight }"
          :style="detailsHeight ? { height: `${detailsHeight}px` } : null"
        >
          <div
            class="details-resize"
            role="separator"
            aria-orientation="horizontal"
            title="拖动调整高度，双击恢复"
            @pointerdown="startDetailsResize"
            @pointermove="moveDetailsResize"
            @pointerup="endDetailsResize"
            @pointercancel="endDetailsResize"
            @dblclick="resetDetailsResize"
          ></div>
          <div class="details-title">
            <span class="instrument-icon small">{{
              ticker(symbol).slice(0, 1)
            }}</span
            ><strong>{{ ticker(symbol) }}</strong
            ><span>{{ exchangeOf(symbol) }}</span>
          </div>
          <h2>{{ title }}</h2>
          <div class="details-price" :class="rising ? 'positive' : 'negative'">
            {{ price(latest?.close)
            }}<small>{{ isIndex(symbol) ? "点" : "USD" }}</small>
          </div>
          <div class="details-change" :class="rising ? 'positive' : 'negative'">
            {{ signed(quote?.change)
            }}<span v-if="Number.isFinite(quote?.percent)">
              ({{ signed(quote.percent) }}%)</span
            >
          </div>
          <div class="details-meta">
            <span><i></i>腾讯财经</span><span>日线行情 · 可能延迟</span>
          </div>
          <dl>
            <div>
              <dt>交易日期</dt>
              <dd>{{ latest?.date || "—" }}</dd>
            </div>
            <div>
              <dt>当日最高</dt>
              <dd>{{ price(latest?.high) }}</dd>
            </div>
            <div>
              <dt>当日最低</dt>
              <dd>{{ price(latest?.low) }}</dd>
            </div>
            <div>
              <dt>数据范围</dt>
              <dd>{{ rows.length }} 个交易日</dd>
            </div>
          </dl>
        </section>
      </aside>
    </div>
    <footer v-show="!pageView" class="status-bar">
      <span
        ><i :class="{ online: connected }"></i
        >{{ connected ? "后端服务已连接" : "后端未连接" }}</span
      ><span class="source-label"
        >腾讯财经 <span>·</span> {{ intervalName }}
        {{ interval !== "D" ? "（日线聚合）" : "" }}</span
      ><span class="status-right"
        >{{ updatedAt ? `获取于 ${updatedAt}` : "等待数据"
        }}<span class="status-divider">|</span>NASDAQ 100</span
      >
    </footer>
    <div v-if="notice" class="toast" role="status">{{ notice }}</div>
  </div>
</template>
