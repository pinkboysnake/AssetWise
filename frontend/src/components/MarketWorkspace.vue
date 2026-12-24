<script setup>
import {
  computed,
  markRaw,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
} from "vue";
import {
  Activity,
  ArrowDownToLine,
  Banknote,
  BarChart3,
  Camera,
  CandlestickChart,
  ChevronDown,
  Crosshair,
  Eye,
  Expand,
  Landmark,
  Layers,
  LayoutGrid,
  LoaderCircle,
  Maximize,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  PieChart,
  Plus,
  Receipt,
  RefreshCw,
  ScatterChart,
  Search,
  Star,
  Sun,
  Table2,
  Target,
  TrendingUp,
  Wallet,
  ZoomIn,
  ZoomOut,
} from "lucide-vue-next";
import CandleChart from "./CandleChart.vue";
import ProfitChart from "./ProfitChart.vue";
import PeHistoryChart from "./PeHistoryChart.vue";
import RiskPremiumPage from "./RiskPremiumPage.vue";
import FundPerformance from "./FundPerformance.vue";
import ClockLabel from "./ClockLabel.vue";
import FearGreedGauge from "./FearGreedGauge.vue";
import BillAnalysis from "./BillAnalysis.vue";
import TreasuryYields from "./TreasuryYields.vue";
import StrategyView from "./StrategyView.vue";
import CorrelationView from "./CorrelationView.vue";
import FxRates from "./FxRates.vue";
import FedImpact from "./FedImpact.vue";
import FinvizMap from "./FinvizMap.vue";
import PaperTrading from "./PaperTrading.vue";
import PortfolioAnalysis from "./PortfolioAnalysis.vue";
import {
  fetchAnnualEarnings,
  fetchBondHistory,
  fetchFearGreed,
  fetchIndexPe,
  fetchNAS100Data,
  fetchStockData,
  fetchStockQuotes,
  fetchStocksList,
  fetchSystemStatus,
  fetchValuation,
} from "../api/stockService";
import { getStoredUser, logout } from "../api/authService";
import { compact, number, percentText, price as marketPrice, signed, signedPct, ticker } from "../format";
import { DIVIDEND_INDICES, FEATURED_STOCKS, FUND_SYMBOL, METAL_FUTURES, SYMBOL_NAMES as names, isValidSymbol, matchesSymbol, tradingViewChartUrl } from "../symbols";
import { DEFAULT_THEME, THEME_OPTIONS } from "../theme";
import { marketMetrics } from "../strategies";
import { annualComparison } from "../profitIndex";
import { fundNavCandles } from "../fundNav";
import {
  INDICATOR_PARAM_BOUNDS,
  clampParam,
  computeMacd,
  isDefaultIndicatorParams,
  legendOffset,
  normalizeIndicatorParams,
} from "../chartLayout";
import { loadReferenceRows, referenceRows } from "../referenceStore";

const symbol = ref("^NDX");
const period = ref("1y");
const interval = ref("D");
const theme = defineModel("theme", { type: String, default: DEFAULT_THEME });
const themeIcons = { comfort: Eye, dark: Moon, light: Sun };
const view = ref("chart");
const navigationItems = [
  { id: "chart", label: "行情图表", icon: CandlestickChart },
  { id: "strategy", label: "交易策略", icon: Target },
  { id: "paper", label: "模拟盘", icon: Wallet },
  { id: "portfolio", label: "持仓分析", icon: PieChart },
  { id: "data", label: "历史数据", icon: Table2 },
  { id: "correlation", label: "相关系数", icon: ScatterChart },
  { id: "bill", label: "账单分析", icon: Receipt },
  { id: "treasury", label: "美债收益率", icon: Landmark },
  { id: "fx", label: "汇率", icon: Banknote },
  { id: "fed", label: "美联储利率", icon: Landmark },
  { id: "finviz", label: "板块地图", icon: LayoutGrid },
].map((item) => ({ ...item, icon: markRaw(item.icon) }));
function loadNavigationOrder() {
  const defaults = navigationItems.map((item) => item.id);
  try {
    const saved = JSON.parse(localStorage.getItem("assetwise.navigationOrder"));
    if (Array.isArray(saved))
      return [
        ...new Set([
          ...saved.filter((id) => defaults.includes(id)),
          ...defaults,
        ]),
      ];
  } catch {}
  return defaults;
}
const navigationOrder = ref(loadNavigationOrder());
const orderedNavigation = computed(() =>
  navigationOrder.value.map((id) =>
    navigationItems.find((item) => item.id === id),
  ),
);
const mainNav = ref(null);
const moreOpen = ref(false);
const visibleCount = ref(0);
const navigationGroups = computed(() => [
  orderedNavigation.value.slice(0, visibleCount.value),
  orderedNavigation.value.slice(visibleCount.value),
]);
let navObserver;
function resizeNavigation() {
  const nav = mainNav.value;
  const gap = parseFloat(getComputedStyle(nav).columnGap);
  const available = nav.clientWidth - nav.querySelector(".nav-more").offsetWidth;
  let used = 0;
  let count = 0;
  for (const item of nav.querySelectorAll("[data-view]")) {
    used += item.getBoundingClientRect().width + gap;
    if (used > available || count === navigationItems.length - 1) break;
    count++;
  }
  visibleCount.value = count;
}
watch(navigationOrder, resizeNavigation, { flush: "post" });
const draggedNavigation = ref(null);
const navigationDrop = ref(null);
const navigationDropAfter = ref(false);
function reorderNavigation(source, target, after = false) {
  if (
    source === target ||
    !navigationOrder.value.includes(source) ||
    !navigationOrder.value.includes(target)
  )
    return;
  const order = navigationOrder.value.filter((id) => id !== source);
  order.splice(order.indexOf(target) + (after ? 1 : 0), 0, source);
  navigationOrder.value = order;
  try {
    localStorage.setItem("assetwise.navigationOrder", JSON.stringify(order));
  } catch {}
}
function startNavigationDrag(event, id) {
  draggedNavigation.value = id;
  event.dataTransfer.effectAllowed = "move";
  event.dataTransfer.setData("text/plain", id);
}
function previewNavigationDrop(event, id) {
  if (!draggedNavigation.value || draggedNavigation.value === id) {
    navigationDrop.value = null;
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
  const bounds = event.currentTarget.getBoundingClientRect();
  navigationDrop.value = id;
  navigationDropAfter.value = event.clientX > bounds.left + bounds.width / 2;
}
function endNavigationDrag() {
  draggedNavigation.value = null;
  navigationDrop.value = null;
  navigationDropAfter.value = false;
}
function dropNavigation(event, id) {
  previewNavigationDrop(event, id);
  if (navigationDrop.value === id)
    reorderNavigation(draggedNavigation.value, id, navigationDropAfter.value);
  endNavigationDrag();
}
function keyNavigationMove(event, id) {
  if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
  event.preventDefault();
  const direction = event.key === "ArrowLeft" ? -1 : 1;
  const target =
    navigationOrder.value[navigationOrder.value.indexOf(id) + direction];
  if (!target) return;
  const button = event.currentTarget;
  reorderNavigation(id, target, direction > 0);
  nextTick(() => {
    if (button.isConnected === false) {
      const moved = mainNav.value.querySelector(`[data-view="${id}"]`);
      moreOpen.value = !!moved.closest(".nav-overflow");
      nextTick(() => moved.focus());
    } else button.focus();
  });
}
const pageView = computed(() =>
  [
    "profit",
    "pe",
    "premium",
    "paper",
    "portfolio",
    "bill",
    "treasury",
    "correlation",
    "fx",
    "fed",
    "finviz",
  ].includes(view.value),
);
function openPaperSymbolInChart(targetSymbol) {
  if (targetSymbol && isValidSymbol(targetSymbol)) {
    symbol.value = targetSymbol;
  }
  view.value = "chart";
}
const strategyName = ref("");
const strategyDescription = ref(null);
const historySignalsOnly = ref(false);
const historyPage = ref(0);
const historyPageSize = 10;
const historyRows = computed(() => {
  const history = strategyDescription.value?.history || [];
  return historySignalsOnly.value ? history.filter((row) => row.side) : history;
});
const historyPages = computed(() => Math.ceil(historyRows.value.length / historyPageSize));
const historySlice = computed(() => {
  const end = historyRows.value.length - historyPage.value * historyPageSize;
  return historyRows.value.slice(Math.max(0, end - historyPageSize), end);
});
watch([symbol, period, () => strategyDescription.value?.name, historySignalsOnly], () => {
  historyPage.value = 0;
});
watch(historyPages, (count) => {
  if (historyPage.value >= count) historyPage.value = 0;
});
const measureMode = ref(false);
const measureResult = ref(null);
const showVolume = ref(true);
const showAverage = ref(true);
const showCrosshair = ref(true);
const showMacd = ref(true);
const showRsi = ref(false);
const showKdj = ref(false);
const showDmi = ref(false);
const indicatorMenu = ref(null);
const indicatorOpen = ref(false);
const sidebar = ref(true);
const search = ref("");
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function readJsonStorage(key, fallback) {
  const raw = readStorage(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
const INDICATOR_PARAMS_KEY = "assetwise.indicatorParams";
const indicatorParams = ref(
  normalizeIndicatorParams(readJsonStorage(INDICATOR_PARAMS_KEY, null)),
);
const indicatorParamsAreDefault = computed(() =>
  isDefaultIndicatorParams(indicatorParams.value),
);
function saveIndicatorParams(next) {
  indicatorParams.value = next;
  if (isDefaultIndicatorParams(next)) {
    try {
      localStorage.removeItem(INDICATOR_PARAMS_KEY);
    } catch {}
  } else {
    writeStorage(INDICATOR_PARAMS_KEY, JSON.stringify(next));
  }
}
function parseInBounds(raw, [min, max]) {
  const trimmed = String(raw ?? "").trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  return num >= min && num <= max ? num : null;
}
function previewSingleParam(key, event) {
  const valid = parseInBounds(event.target.value, INDICATOR_PARAM_BOUNDS[key]);
  if (valid !== null && valid !== indicatorParams.value[key])
    saveIndicatorParams({ ...indicatorParams.value, [key]: valid });
}
function commitSingleParam(key, event) {
  const nextVal = clampParam(
    event.target.value,
    INDICATOR_PARAM_BOUNDS[key],
    indicatorParams.value[key],
  );
  saveIndicatorParams({ ...indicatorParams.value, [key]: nextVal });
  event.target.value = String(nextVal);
}
function previewArrayParam(key, idx, event) {
  const valid = parseInBounds(
    event.target.value,
    INDICATOR_PARAM_BOUNDS[key][idx],
  );
  if (valid !== null && valid !== indicatorParams.value[key][idx]) {
    const nextArr = [...indicatorParams.value[key]];
    nextArr[idx] = valid;
    saveIndicatorParams({ ...indicatorParams.value, [key]: nextArr });
  }
}
function commitArrayParam(key, idx, event) {
  const nextVal = clampParam(
    event.target.value,
    INDICATOR_PARAM_BOUNDS[key][idx],
    indicatorParams.value[key][idx],
  );
  const nextArr = [...indicatorParams.value[key]];
  nextArr[idx] = nextVal;
  saveIndicatorParams({ ...indicatorParams.value, [key]: nextArr });
  event.target.value = String(nextVal);
}
function resetIndicatorParams() {
  saveIndicatorParams(normalizeIndicatorParams());
}
const savedFavorites = readJsonStorage("assetwise.favorites", null);
const favorites = ref(
  Array.isArray(savedFavorites) && savedFavorites.length
    ? savedFavorites
    : ["^NDX", "^GSPC", "AAPL", "MSFT", "NVDA"],
);
watch(
  favorites,
  (value) => writeStorage("assetwise.favorites", JSON.stringify(value)),
  { deep: true },
);
// 一次性补入标普500，之后用户可自行移除
if (!readStorage("assetwise.favorites.gspc")) {
  writeStorage("assetwise.favorites.gspc", "1");
  if (!favorites.value.includes("^GSPC")) favorites.value.push("^GSPC");
}
// 一次性补入美债收益率
if (!readStorage("assetwise.favorites.treasury")) {
  writeStorage("assetwise.favorites.treasury", "1");
  for (const code of ["^IRX", "^FVX", "^TNX", "^TYX"])
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
if (!readStorage("assetwise.favorites.rwusd")) {
  writeStorage("assetwise.favorites.rwusd", "1");
  if (!favorites.value.includes("RWUSD-USD")) favorites.value.push("RWUSD-USD");
}
if (!readStorage("assetwise.favorites.asia-uk")) {
  writeStorage("assetwise.favorites.asia-uk", "1");
  for (const code of ["^FTSE", "^N225", "^KS11"])
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
if (!readStorage("assetwise.favorites.008163")) {
  writeStorage("assetwise.favorites.008163", "1");
  if (!favorites.value.includes(FUND_SYMBOL)) favorites.value.push(FUND_SYMBOL);
}
if (!readStorage("assetwise.favorites.dividend-indices")) {
  writeStorage("assetwise.favorites.dividend-indices", "1");
  for (const code of DIVIDEND_INDICES)
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
if (!readStorage("assetwise.favorites.featured-stocks")) {
  writeStorage("assetwise.favorites.featured-stocks", "1");
  for (const code of FEATURED_STOCKS)
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
if (!readStorage("assetwise.favorites.metal-futures")) {
  writeStorage("assetwise.favorites.metal-futures", "1");
  for (const code of METAL_FUTURES)
    if (!favorites.value.includes(code)) favorites.value.push(code);
}
const symbols = ref(["^NDX"]);
const loadedCustomSymbols = readJsonStorage("assetwise.symbols.custom", []);
const customSymbols = ref(
  Array.isArray(loadedCustomSymbols) ? loadedCustomSymbols : [],
);
watch(
  customSymbols,
  (value) => writeStorage("assetwise.symbols.custom", JSON.stringify(value)),
  { deep: true },
);
const allSymbols = computed(() => [
  ...new Set([...symbols.value, FUND_SYMBOL, ...DIVIDEND_INDICES, ...FEATURED_STOCKS, ...METAL_FUTURES, ...customSymbols.value]),
]);
const rows = ref([]);
const strategyRows = ref([]);
const chartSnapshots = new Map();
const historyRequests = new Map();
let strategySymbol = "";
const quotes = ref({});
const fearGreed = ref({ stock: null, crypto: null });
const fearGreedLoading = ref(false);
const fearGreedError = ref("");
const hovered = ref(null);
const loading = ref(true);
const error = ref("");
const listError = ref("");
const connected = ref(null);
const updatedAt = ref("");
const dataSource = ref("Yahoo Finance");
const dataWarning = ref("");
const dataMarketTime = ref("");
const sourceName = computed(
  () =>
    ({ "Database cache": "本地历史数据", "Last known good": "上次成功行情" })[
      dataSource.value
    ] || dataSource.value,
);
const notice = ref("");
const chartRef = ref(null);
const workspace = ref(null);
const searchInput = ref(null);
const detailsHeight = ref(
  Number(readStorage("assetwise.detailsHeight")) || 0,
);
let detailsDrag = null;
const summaryHeight = ref(
  Number(readStorage("assetwise.summaryHeight")) || 0,
);
let summaryDrag = null;
const strategySummaryHeight = ref(
  Number(readStorage("assetwise.strategySummaryHeight")) || 0,
);
let strategySummaryDrag = null;
function summaryResizeLimit(panel) {
  const chartHeight =
    panel.parentElement.querySelector(".chart-surface")?.offsetHeight || 0;
  return Math.max(48, panel.offsetHeight + chartHeight);
}
function startSummaryResize(event) {
  if (event.button !== 0) return;
  const panel = event.currentTarget.parentElement;
  summaryDrag = {
    y: event.clientY,
    height: panel.offsetHeight,
    max: summaryResizeLimit(panel),
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function moveSummaryResize(event) {
  if (!summaryDrag) return;
  const next = summaryDrag.height + summaryDrag.y - event.clientY;
  summaryHeight.value = Math.round(
    Math.min(Math.max(next, 48), summaryDrag.max),
  );
}
function endSummaryResize() {
  if (!summaryDrag) return;
  summaryDrag = null;
  localStorage.setItem("assetwise.summaryHeight", String(summaryHeight.value));
}
function resetSummaryResize() {
  summaryDrag = null;
  summaryHeight.value = 0;
  localStorage.removeItem("assetwise.summaryHeight");
}
function keySummaryResize(event) {
  if (event.key === "Home") {
    event.preventDefault();
    resetSummaryResize();
    return;
  }
  if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const panel = event.currentTarget.parentElement;
  const next = panel.offsetHeight + (event.key === "ArrowUp" ? 16 : -16);
  summaryHeight.value = Math.min(Math.max(next, 48), summaryResizeLimit(panel));
  localStorage.setItem("assetwise.summaryHeight", String(summaryHeight.value));
}
function strategySummaryResizeLimit(panel) {
  const strategyView = panel.parentElement.querySelector(".strategy-view");
  if (!strategyView) return Math.max(48, panel.offsetHeight);
  const style = getComputedStyle(strategyView);
  const padding =
    (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  return Math.max(
    48,
    Math.floor(panel.offsetHeight + strategyView.offsetHeight - padding),
  );
}
function startStrategySummaryResize(event) {
  if (event.button !== 0) return;
  const panel = event.currentTarget.parentElement;
  strategySummaryDrag = {
    y: event.clientY,
    height: panel.offsetHeight,
    max: strategySummaryResizeLimit(panel),
  };
  event.currentTarget.setPointerCapture(event.pointerId);
}
function moveStrategySummaryResize(event) {
  if (!strategySummaryDrag) return;
  const next = strategySummaryDrag.height + strategySummaryDrag.y - event.clientY;
  strategySummaryHeight.value = Math.round(
    Math.min(Math.max(next, 48), strategySummaryDrag.max),
  );
}
function endStrategySummaryResize() {
  if (!strategySummaryDrag) return;
  strategySummaryDrag = null;
  localStorage.setItem(
    "assetwise.strategySummaryHeight",
    String(strategySummaryHeight.value),
  );
}
function resetStrategySummaryResize() {
  strategySummaryDrag = null;
  strategySummaryHeight.value = 0;
  localStorage.removeItem("assetwise.strategySummaryHeight");
}
function keyStrategySummaryResize(event) {
  if (event.key === "Home") {
    event.preventDefault();
    resetStrategySummaryResize();
    return;
  }
  if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
  event.preventDefault();
  const panel = event.currentTarget.parentElement;
  const next = panel.offsetHeight + (event.key === "ArrowUp" ? 16 : -16);
  strategySummaryHeight.value = Math.min(
    Math.max(next, 48),
    strategySummaryResizeLimit(panel),
  );
  localStorage.setItem(
    "assetwise.strategySummaryHeight",
    String(strategySummaryHeight.value),
  );
}
const sidebarWidth = ref(
  Number(readStorage("assetwise.sidebarWidth")) || 0,
);
let sidebarDrag = null;
function sidebarResizeLimit(sidebarElement) {
  const body = sidebarElement.parentElement;
  const rail = body.querySelector(".drawing-rail")?.offsetWidth || 0;
  return Math.max(240, body.clientWidth - rail);
}
function startSidebarResize(event) {
  const sidebarElement = event.currentTarget.parentElement;
  sidebarDrag = {
    x: event.clientX,
    width: sidebarElement.offsetWidth,
    max: sidebarResizeLimit(sidebarElement),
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
  sidebarWidth.value = Math.round(
    Math.min(Math.max(next, 240), sidebarDrag.max),
  );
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
function detailsResizeLimit(panel) {
  return Math.max(
    48,
    panel.parentElement.clientHeight || panel.parentElement.offsetHeight,
  );
}
function startDetailsResize(event) {
  const panel = event.currentTarget.parentElement;
  detailsDrag = {
    y: event.clientY,
    height: panel.offsetHeight,
    max: detailsResizeLimit(panel),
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
let quotePoll;
let fearGreedPoll;
let liveRefreshing = false;
let quotesRefreshing = false;
const LIVE_REFRESH_MS = 3000;
const QUOTE_REFRESH_MS = 10000;
const FEAR_GREED_REFRESH_MS = 15 * 60 * 1000;
const MAX_CHECK_AGE_MS = 90000;
let lastVerifiedAt = 0;
let consecutiveFailures = 0;
let nextLiveRefreshAt = 0;
let noticeTimer;
const periods = [
  { value: "1mo", label: "1个月" },
  { value: "3mo", label: "3个月" },
  { value: "6mo", label: "6个月" },
  { value: "1y", label: "1年" },
  { value: "3y", label: "3年" },
  { value: "5y", label: "5年" },
  { value: "10y", label: "10年" },
  { value: "15y", label: "15年" },
  { value: "20y", label: "20年" },
  { value: "25y", label: "25年" },
  { value: "30y", label: "30年" },
];
const title = computed(() => names[symbol.value] || symbol.value);
const profitPeriods = periods.filter(item => !["6mo", "15y", "25y"].includes(item.value));
const isFund = computed(() => symbol.value === FUND_SYMBOL);
const fundMode = ref("candles");
const fundPerformanceChart = computed(
  () => isFund.value && view.value === "chart" && fundMode.value === "performance",
);
const fundCandleChart = computed(
  () => isFund.value && view.value === "chart" && !fundPerformanceChart.value,
);
const fundSummary = ref(null);
watch(symbol, () => { fundMode.value = "candles"; });
watch(fundPerformanceChart, () => {
  fundSummary.value = null;
  hovered.value = null;
  measureResult.value = null;
});
const price = (value, code = symbol.value) =>
  code === FUND_SYMBOL ? number(value, 4) : code === "SI=F" ? number(value, 3) : marketPrice(value);
const priceChange = computed(() => {
  const value = quote.value?.change;
  return (isFund.value || symbol.value === "SI=F") && Number.isFinite(value)
    ? `${value > 0 ? "+" : ""}${price(value)}`
    : signed(value);
});
const isIndex = (value) => value.startsWith("^") || DIVIDEND_INDICES.includes(value);
const isTreasury = (value) => ["^IRX", "^FVX", "^TNX", "^TYX"].includes(value);
const isMetalFuture = computed(() => METAL_FUTURES.includes(symbol.value));
const priceUnit = computed(() => isMetalFuture.value ? "美元/盎司" : symbol.value === "000660.KS" ? "KRW" : "USD");
const exchangeOf = (value) =>
  METAL_FUTURES.includes(value) ? "COMEX" :
  value === "CRCL" ? "NYSE" :
  value === "000660.KS" ? "KRX" :
  value === FUND_SYMBOL ? "场外基金" :
  DIVIDEND_INDICES.includes(value) ? (value.endsWith(".SH") ? "上证" : "中证") :
  value.endsWith("-USD")
    ? "CRYPTO"
    : isTreasury(value)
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
const latest = computed(() => rows.value.at(-1));
const showPe = ref(true);
const valuationView = computed(() => ["chart", "profit", "pe", "premium"].includes(view.value));
const peSymbol = computed(() =>
  valuationView.value && DIVIDEND_INDICES.includes(symbol.value) ? symbol.value : null,
);
const peEnabled = computed(() => Boolean(peSymbol.value && showPe.value));
const peHistory = ref({});
const peStatus = ref("");
watch(
  () => peSymbol.value ? `${peSymbol.value}:${latest.value?.date || ""}` : null,
  async (key, _, onCleanup) => {
    peHistory.value = {};
    peStatus.value = "";
    if (!key || !latest.value) return;
    let stale = false;
    onCleanup(() => { stale = true; });
    peStatus.value = "正在加载 PE…";
    try {
      const data = await fetchIndexPe(peSymbol.value);
      if (stale) return;
      peHistory.value = data;
      peStatus.value = "";
    } catch (err) {
      if (!stale) peStatus.value = err.message;
    }
  },
  { immediate: true },
);
const valuationSymbol = computed(() =>
  valuationView.value && !isFund.value && !isTreasury(symbol.value) &&
  !/(?:-USD|=[FX])$/.test(symbol.value) && !["GLD", "DX-Y.NYB"].includes(symbol.value)
    ? symbol.value : null,
);
const valuation = ref(null);
const annualEarnings = ref(null);
const profitMessage = ref("");
const earnings = computed(() => peSymbol.value
  ? { kind: "csi", values: peHistory.value, source: "中证指数历史 PE" }
  : annualEarnings.value);
const profitHistory = computed(() => annualComparison(
  earnings.value,
  strategyRows.value, new Date().getFullYear(),
));
const latestProfit = computed(() => profitHistory.value.at(-1));
const profitSource = computed(() => {
  if (isIndex(symbol.value)) {
    if (peStatus.value || profitMessage.value) return peStatus.value || profitMessage.value;
    if (!latestProfit.value) return "暂无可匹配的年末收盘点位和历史市盈率，无法估算利润指数";
    return `${earnings.value.source} · 年末点位 ÷ 同期 PE 估算，${profitHistory.value[0].year} 年 = 1`;
  }
  if (profitMessage.value) return profitMessage.value;
  if (!latestProfit.value) return "暂无可匹配的年度盈利数据";
  return `${earnings.value.source} · 财年净利润，${profitHistory.value[0].year} 年 = 1`;
});
watch(valuationSymbol, async (code, _, onCleanup) => {
  annualEarnings.value = null;
  profitMessage.value = "";
  if (!code || DIVIDEND_INDICES.includes(code)) return;
  let stale = false;
  onCleanup(() => { stale = true; });
  profitMessage.value = "正在获取年度盈利数据…";
  try {
    const result = await fetchAnnualEarnings(code);
    if (stale) return;
    annualEarnings.value = result;
    profitMessage.value = "";
  } catch (err) {
    if (!stale) profitMessage.value = err.message;
  }
}, { immediate: true });
const valuationStatus = ref("");
watch(
  [valuationSymbol, () => latest.value?.date],
  async ([code, date], _, onCleanup) => {
    valuation.value = null;
    valuationStatus.value = "";
    if (!code || !date) return;
    let stale = false;
    onCleanup(() => { stale = true; });
    valuationStatus.value = "正在加载估值…";
    try {
      const data = await fetchValuation(code);
      if (stale) return;
      valuation.value = data;
      valuationStatus.value = "";
    } catch (err) {
      if (!stale) valuationStatus.value = err.message;
    }
  },
  { immediate: true },
);
const currentPe = computed(() => peSymbol.value
  ? peHistory.value[latest.value?.date]?.pe
  : valuation.value?.pe);
const premium = computed(() => {
  const rate = valuation.value?.yield10y;
  return currentPe.value > 0 && Number.isFinite(rate) ? 100 / currentPe.value - rate : null;
});
const marketNames = { "united-states": "美国", "united-kingdom": "英国", japan: "日本", china: "中国", "south-korea": "韩国" };
const bondHistory = ref(null);
const bondStatus = ref("");
watch(() => view.value === "premium" ? valuationSymbol.value : null, async (code, _, onCleanup) => {
  bondHistory.value = null;
  if (!code) return;
  let stale = false;
  onCleanup(() => { stale = true; });
  bondStatus.value = "正在获取历史国债收益率…";
  try {
    const data = await fetchBondHistory(code);
    if (stale) return;
    bondHistory.value = data;
    bondStatus.value = "";
  } catch (err) {
    if (!stale) bondStatus.value = err.message;
  }
});
const premiumHint = computed(() => {
  if (valuationStatus.value) return valuationStatus.value;
  if (!(currentPe.value > 0)) return "缺少正市盈率，无法计算风险溢价";
  const { market, yield10y } = valuation.value || {};
  return Number.isFinite(yield10y)
    ? `1 / PE − ${marketNames[market]}10年期国债收益率 ${number(yield10y, 3)}%（Trading Economics）`
    : "暂无对应市场10年期国债收益率";
});
const quote = computed(() => quotes.value[symbol.value]);
const rising = computed(() => (quote.value?.change || 0) >= 0);
const isCryptoSymbol = computed(() => symbol.value.endsWith("-USD"));
const activeFearGreed = computed(() =>
  isCryptoSymbol.value ? fearGreed.value.crypto : fearGreed.value.stock,
);
const fearGreedTitle = computed(() =>
  isCryptoSymbol.value ? "加密恐惧和贪婪指数" : "恐惧和贪婪指数",
);
const fearGreedHint = computed(() => {
  const item = activeFearGreed.value;
  if (!item) return fearGreedError.value || "市场情绪贪婪恐慌指数（0 极度恐慌 ~ 100 极度贪婪）";
  const parts = [`${item.source}：${item.score}（${item.label}）`];
  if (Number.isFinite(item.previous_close)) {
    const diff = item.score - item.previous_close;
    parts.push(`较1天前 ${diff >= 0 ? "+" : ""}${diff.toFixed(1)}（1天前 ${item.previous_close}）`);
  }
  if (Number.isFinite(item.previous_1_week)) parts.push(`一周前 ${item.previous_1_week}`);
  if (Number.isFinite(item.previous_1_month)) parts.push(`一个月前 ${item.previous_1_month}`);
  if (Number.isFinite(item.previous_1_year)) parts.push(`一年前 ${item.previous_1_year}`);
  if (item.updated_at) {
    const parsed = new Date(item.updated_at);
    if (!Number.isNaN(parsed.getTime()))
      parts.push(`更新 ${parsed.toLocaleString("zh-CN", { hour12: false })}`);
  }
  return parts.join(" · ");
});
const measureReturn = computed(() =>
  measureResult.value
    ? measureResult.value.to.price / measureResult.value.from.price - 1
    : null,
);
const filtered = computed(() =>
  allSymbols.value.filter(
    (value) =>
      (search.value.trim() || favorites.value.includes(value)) &&
      matchesSymbol(value, search.value),
  ),
);
// 搜索框里输入了列表外的合法代码时，可直接添加
const searchCandidate = computed(() => {
  const text = search.value.trim().toUpperCase();
  return isValidSymbol(text) && !allSymbols.value.includes(text) ? text : "";
});
const addingSymbol = ref(false);
async function addSymbol() {
  const value = searchCandidate.value;
  if (!value || addingSymbol.value) return;
  addingSymbol.value = true;
  try {
    const response = await fetchStockData(value, "5d");
    if (!response.data?.data?.length) throw new Error("empty");
    if (!customSymbols.value.includes(value)) customSymbols.value.push(value);
    if (!favorites.value.includes(value)) favorites.value.push(value);
    search.value = "";
    select(value);
    refreshQuotes();
  } catch {
    notify(`未找到 ${value} 的行情，请确认 Yahoo 代码`);
  } finally {
    addingSymbol.value = false;
  }
}
const bars = computed(() => {
  const daily = fundCandleChart.value ? fundNavCandles(rows.value, strategyRows.value) : rows.value;
  if (interval.value === "D") return daily;
  const grouped = new Map();
  for (const row of daily) {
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
      previous.endDate = row.date;
      previous.volume += row.volume;
    } else grouped.set(key, { ...row, date: key, endDate: row.date });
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
const chartMetrics = computed(() =>
  marketMetrics(rows.value, symbol.value, referenceRows["^IRX"]),
);
const marketStats = computed(() => {
  const metrics = chartMetrics.value;
  const periodsPerYear = symbol.value.endsWith("-USD") ? 365 : 252;
  return [
    {
      key: "annualized",
      label: "年化收益率",
      hint: "所选区间收盘价复合年化收益，按实际天数折算；不含分红、费用，短期年化可能放大收益",
    },
    {
      key: "volatility",
      label: "年化波动率",
      hint: `日收益率的样本标准差，按每年 ${periodsPerYear} 个交易日年化`,
    },
    {
      key: "sharpe",
      label: "夏普比率",
      hint: "与策略回测同口径：XIRR年化收益减区间平均美国13周 T-Bill（^IRX）利率，再除以曲线收益率总体标准差按实际样本数和年数估计的年化波动，不使用旁列年化波动率；不足90天、收益样本少于20个或零波动时不计算；缺失利率按0%处理，部分缺失取可用历史利率均值",
    },
    {
      key: "maxDrawdown",
      label: "最大回撤",
      hint: "所选区间日收盘价从历史高点到后续低点的最大跌幅",
    },
  ].map((stat) => {
    const value = loading.value || error.value ? null : metrics[stat.key];
    const applicable = loading.value || error.value || metrics.applicable;
    const available = Number.isFinite(value);
    const display = !applicable
      ? "不适用"
      : !available
        ? number(null)
        : stat.key === "sharpe"
          ? number(value)
          : stat.key === "annualized"
            ? percentText(value)
            : `${value > 0 && stat.key === "maxDrawdown" ? "-" : ""}${number(value * 100)}%`;
    const className = !available
      ? ""
      : stat.key === "maxDrawdown"
        ? value > 0
          ? "negative"
          : ""
        : stat.key === "annualized" || stat.key === "sharpe"
          ? value >= 0
            ? "positive"
            : "negative"
          : "";
    return {
      ...stat,
      display,
      className,
      hint: applicable
        ? stat.hint
        : "美债收益率指数不是投资价格，不适用价格收益与风险指标",
    };
  });
});
const intervalName = computed(
  () => ({ D: "日线", W: "周线", M: "月线" })[interval.value],
);
const averageSlotColors = ["#e6b85c", "#5288ff", "#d96aa0"];
const activeIndex = computed(() =>
  bars.value.findIndex((row) => row.date === activeBar.value?.date),
);
const macd = computed(() => computeMacd(bars.value, indicatorParams.value.macd));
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
  const seen = new Set();
  return indicatorParams.value.ma
    .map((period, slot) => ({
      period,
      color: averageSlotColors[slot] || "#8c96a5",
    }))
    .filter(({ period }) => !seen.has(period) && seen.add(period))
    .map(({ period, color }) => {
      const start = index - period + 1;
      const slice = closes.slice(Math.max(0, start), index + 1);
      return {
        period,
        color,
        value:
          slice.length === period
            ? slice.reduce((sum, value) => sum + value, 0) / period
            : null,
      };
    });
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

function dailyRows(response) {
  const unique = new Map();
  for (const row of response.data?.data || []) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
      [row.open, row.high, row.low, row.close, row.volume].every(Number.isFinite)
    ) unique.set(row.date, row);
  }
  return [...unique.values()].sort((left, right) => left.date.localeCompare(right.date));
}

function requestHistory(code, range, force) {
  const key = `${code}:${range}`;
  if (force) return fetchStockData(code, range, "1d", { forceRefresh: true });
  if (!historyRequests.has(key)) {
    const pending = fetchStockData(code, range, "1d", { forceRefresh: false })
      .finally(() => historyRequests.delete(key));
    historyRequests.set(key, pending);
  }
  return historyRequests.get(key);
}

function saveSnapshot(key, data) {
  chartSnapshots.delete(key);
  chartSnapshots.set(key, { ...data, savedAt: Date.now() });
  if (chartSnapshots.size > 16) chartSnapshots.delete(chartSnapshots.keys().next().value);
}

function mergeRows(existing, incoming) {
  const merged = new Map(existing.map((row) => [row.date, row]));
  const firstDate = existing[0]?.date;
  for (const row of incoming) {
    if (!firstDate || row.date >= firstDate) merged.set(row.date, row);
  }
  return [...merged.values()].sort((left, right) =>
    left.date.localeCompare(right.date),
  );
}

function recordRefreshFailure(message, retryAfter = 0) {
  dataWarning.value = message || "无法确认最新行情";
  consecutiveFailures++;
  const delay = Math.max(
    Math.min(60000, LIVE_REFRESH_MS * 2 ** Math.min(consecutiveFailures, 5)),
    (Number(retryAfter) || 0) * 1000,
  );
  nextLiveRefreshAt = Date.now() + delay;
}

async function load(background = false, force = false) {
  // 前台加载中不启动后台刷新，否则会作废前台请求导致 loading 卡住
  if (background && loading.value) return;
  if (!background) loadReferenceRows(["^IRX"]);
  const current = ++requestId;
  const selected = symbol.value;
  const range = period.value;
  const key = `${selected}:${range}`;
  const preserving = background || (force && rows.value.length > 0);
  const snapshot = !preserving && !force && chartSnapshots.get(key);
  const preview = snapshot && Date.now() - snapshot.savedAt < MAX_CHECK_AGE_MS;
  if (!background) {
    loading.value = true;
    error.value = "";
    hovered.value = null;
    if (!preserving) {
      rows.value = preview ? snapshot.rows : [];
      dataMarketTime.value = preview ? snapshot.marketTime : "";
      updatedAt.value = preview ? snapshot.updatedAt : "";
      if (preview) dataSource.value = snapshot.source;
      if (strategySymbol !== selected) {
        strategySymbol = "";
        strategyRows.value = [];
      }
      dataWarning.value = "";
      lastVerifiedAt = 0;
      consecutiveFailures = 0;
      nextLiveRefreshAt = 0;
    }
  }
  try {
    const incremental = preserving && rows.value.length > 0;
    const response = await requestHistory(selected, incremental ? "5d" : range, force);
    if (current !== requestId || disposed) return;
    const data = dailyRows(response);
    if (!data.length) throw new Error("该标的暂无可用日线数据");
    const previous = rows.value.at(-1);
    const incoming = data.at(-1);
    const previousTime = Date.parse(dataMarketTime.value);
    const incomingTime = Date.parse(response.data?.market_time);
    if (
      (incremental || preview) &&
      previous &&
      (incoming.date < previous.date ||
        (incoming.date === previous.date &&
          Number.isFinite(previousTime) &&
          (!Number.isFinite(incomingTime) || incomingTime < previousTime)))
    ) {
      recordRefreshFailure(
        response.data?.warning || "收到较旧行情，已保留当前较新的报价",
        response.data?.retry_after,
      );
      return false;
    }
    if (incremental) {
      rows.value = mergeRows(rows.value, data);
    } else rows.value = data;
    storeQuote(selected, rows.value);
    error.value = "";
    connected.value = true;
    dataSource.value = response.data?.source || "Yahoo Finance";
    dataWarning.value = response.data?.warning || "";
    dataMarketTime.value = response.data?.market_time || "";
    if (strategySymbol === selected && strategyRows.value.length)
      strategyRows.value = mergeRows(strategyRows.value, data);
    if (strategySymbol !== selected) {
      strategySymbol = selected;
      strategyRows.value = [];
      const historyKey = `${selected}:warmup`;
      const cached = chartSnapshots.get(historyKey);
      if (cached && Date.now() - cached.savedAt < 300000 &&
          cached.rows.at(-1)?.date === incoming.date) {
        strategyRows.value = mergeRows(cached.rows, rows.value);
      } else if (range === "max" && !incremental) {
        strategyRows.value = rows.value;
      } else requestHistory(selected, "max", false)
        .then((response) => {
          if (disposed) return;
          const history = dailyRows(response);
          if (history.length && !response.data.is_stale && !response.data.is_fallback)
            saveSnapshot(historyKey, { rows: history });
          if (strategySymbol === selected && symbol.value === selected)
            strategyRows.value = mergeRows(history, rows.value);
        })
        .catch((err) => console.warn("加载指标历史行情失败", selected, err));
    }
    updatedAt.value = new Date(response.timestamp).toLocaleTimeString("zh-CN", {
      hour12: false,
    });
    const checkedAt = Date.parse(response.data?.checked_at);
    if (
      response.data?.is_stale ||
      response.data?.is_fallback ||
      (Number.isFinite(checkedAt) &&
        (Date.now() - checkedAt > MAX_CHECK_AGE_MS ||
          checkedAt - Date.now() > 300000))
    ) {
      recordRefreshFailure(
        response.data?.warning || "超过90秒未能核验行情，正在重新获取",
        response.data?.retry_after,
      );
      return false;
    }
    lastVerifiedAt = Number.isFinite(checkedAt) ? checkedAt : Date.now();
    saveSnapshot(key, {
      rows: rows.value, marketTime: dataMarketTime.value,
      source: dataSource.value, updatedAt: updatedAt.value,
    });
    consecutiveFailures = 0;
    nextLiveRefreshAt = 0;
    return true;
  } catch (failure) {
    if (current === requestId && !disposed) {
      if (preserving || preview) recordRefreshFailure(failure.message);
      else error.value = failure.message;
    }
    return false;
  } finally {
    if (current === requestId && !disposed && !background)
      loading.value = false;
  }
}

async function refreshQuotes() {
  const list = allSymbols.value;
  if (!list.length || quotesRefreshing || document.hidden || !navigator.onLine)
    return;
  quotesRefreshing = true;
  try {
    // 后端单次最多 50 个标的
    const batches = [];
    for (let index = 0; index < list.length; index += 50)
      batches.push(list.slice(index, index + 50));
    const responses = await Promise.all(
      batches.map((batch) => fetchStockQuotes(batch).catch(() => null)),
    );
    if (disposed) return;
    let newerChartQuote = false;
    for (const response of responses) {
      for (const [value, quote] of Object.entries(response?.quotes || {})) {
        if (!Number.isFinite(quote.close)) continue;
        if (value === symbol.value && rows.value.length) {
          if (!quote.is_stale && quote.date > rows.value.at(-1).date)
            newerChartQuote = true;
          continue;
        }
        const previous = quotes.value[value];
        if (previous?.date && (!quote.date || quote.date < previous.date))
          continue;
        if (
          quote.date === previous?.date &&
          Number.isFinite(Date.parse(previous?.market_time)) &&
          (!Number.isFinite(Date.parse(quote.market_time)) ||
            Date.parse(quote.market_time) < Date.parse(previous.market_time))
        )
          continue;
        quotes.value[value] = {
          ...quote,
          close: quote.close,
          date: quote.date,
          change: quote.change,
          percent: quote.percent,
        };
      }
    }
    if (newerChartQuote) await refreshLive(true);
  } finally {
    quotesRefreshing = false;
  }
}

async function loadFearGreed(force = false) {
  if (fearGreedLoading.value) return;
  fearGreedLoading.value = true;
  fearGreedError.value = "";
  try {
    const response = await fetchFearGreed({ forceRefresh: force });
    if (disposed) return;
    fearGreed.value = {
      stock: response.data?.stock ?? fearGreed.value.stock,
      crypto: response.data?.crypto ?? fearGreed.value.crypto,
    };
  } catch (failure) {
    if (!disposed) fearGreedError.value = failure.message || "获取贪婪恐慌指数失败";
  } finally {
    if (!disposed) fearGreedLoading.value = false;
  }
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
function toggleMeasure() {
  measureMode.value = !measureMode.value;
  if (!measureMode.value) {
    measureResult.value = null;
    chartRef.value?.clearMeasure?.();
  }
}
function clearMeasureResult() {
  measureResult.value = null;
  chartRef.value?.clearMeasure?.();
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
watch([symbol, period], () => {
  load();
});
watch(interval, () => {
  hovered.value = null;
});
function closeMenus(event) {
  if (!mainNav.value?.contains(event.target)) moreOpen.value = false;
  if (!indicatorMenu.value?.contains(event.target)) indicatorOpen.value = false;
}
async function refreshLive(force = false) {
  if (liveRefreshing || document.hidden) return;
  if (!navigator.onLine) {
    markOffline();
    return;
  }
  if (!force && Date.now() < nextLiveRefreshAt) return;
  const overdue =
    lastVerifiedAt && Date.now() - lastVerifiedAt > MAX_CHECK_AGE_MS;
  liveRefreshing = true;
  try {
    await load(true, force || consecutiveFailures > 0 || Boolean(overdue));
  } finally {
    liveRefreshing = false;
  }
}
function refreshVisible() {
  if (document.hidden) return;
  nextLiveRefreshAt = 0;
  refreshLive(true);
  refreshQuotes();
}
function markOffline() {
  dataWarning.value = "网络已断开，当前显示上次取得的行情";
}
onMounted(() => {
  navObserver = new ResizeObserver(resizeNavigation);
  navObserver.observe(mainNav.value);
  navObserver.observe(mainNav.value.querySelector(".nav-more"));
  document.addEventListener("pointerdown", closeMenus);
  document.addEventListener("focusin", closeMenus);
  document.addEventListener("visibilitychange", refreshVisible);
  window.addEventListener("online", refreshVisible);
  window.addEventListener("focus", refreshVisible);
  window.addEventListener("offline", markOffline);
  load();
  loadList();
  loadFearGreed();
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
  quotePoll = setInterval(refreshQuotes, QUOTE_REFRESH_MS);
  fearGreedPoll = setInterval(() => {
    if (!document.hidden && navigator.onLine) loadFearGreed();
  }, FEAR_GREED_REFRESH_MS);
});
onUnmounted(() => {
  disposed = true;
  requestId++;
  navObserver.disconnect();
  document.removeEventListener("pointerdown", closeMenus);
  document.removeEventListener("focusin", closeMenus);
  document.removeEventListener("visibilitychange", refreshVisible);
  window.removeEventListener("online", refreshVisible);
  window.removeEventListener("focus", refreshVisible);
  window.removeEventListener("offline", markOffline);
  clearInterval(poll);
  clearInterval(quotePoll);
  clearInterval(fearGreedPoll);
  clearTimeout(noticeTimer);
});
</script>

<template>
  <div ref="workspace" class="market-workspace" :data-theme="theme">
    <header class="app-header">
      <a class="brand" href="/" aria-label="AssetWise 首页"
        ><span class="brand-mark"><Activity :size="22" /></span
        ><strong>Asset<span>Wise</span></strong></a
      >
      <nav class="main-nav" ref="mainNav" aria-label="工作区视图"
        @keydown.esc="moreOpen = false; mainNav.querySelector('.nav-more').focus()"
      >
        <template v-for="(group, index) in navigationGroups" :key="index">
          <button
            v-if="index"
            class="nav-more"
            :class="{ active: group.some(item => item.id === view) }"
            :aria-expanded="moreOpen"
            aria-controls="nav-overflow"
            @click="moreOpen = !moreOpen"
            @dragenter="draggedNavigation && (moreOpen = true)"
          >更多 <ChevronDown :size="14" /></button>
          <div
            :id="index ? 'nav-overflow' : undefined"
            :class="index ? ['nav-overflow', { open: moreOpen }] : 'nav-primary'"
          >
            <button
              v-for="item in group"
              :key="item.id"
              :data-view="item.id"
              :class="{
                active: view === item.id,
                'nav-dragging': draggedNavigation === item.id,
                'nav-drop-before': navigationDrop === item.id && !navigationDropAfter,
                'nav-drop-after': navigationDrop === item.id && navigationDropAfter,
              }"
              :aria-current="view === item.id ? 'page' : undefined"
              :title="`${item.label}（拖动调整顺序）`"
              draggable="true"
              @click="view = item.id; moreOpen = false"
              @dragstart="startNavigationDrag($event, item.id)"
              @dragover="previewNavigationDrop($event, item.id)"
              @dragleave="navigationDrop === item.id && (navigationDrop = null)"
              @drop="dropNavigation($event, item.id)"
              @dragend="endNavigationDrag"
              @keydown="keyNavigationMove($event, item.id)"
            >
              <component :is="item.icon" :size="16" />{{ item.label }}
            </button>
          </div>
        </template>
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
        >
        <div class="theme-switch" role="group" aria-label="界面主题">
          <button
            v-for="option in THEME_OPTIONS"
            :key="option.value"
            class="icon-button"
            :class="{ selected: theme === option.value }"
            :title="`${option.label}主题`"
            :aria-label="`${option.label}主题`"
            :aria-pressed="theme === option.value"
            @click="theme = option.value"
          >
            <component :is="themeIcons[option.value]" :size="17" />
          </button>
        </div>
        <button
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
      <div v-if="isFund && view === 'chart'" class="range-options" role="group" aria-label="基金图表类型">
        <button type="button" :class="{ selected: fundCandleChart }" :aria-pressed="fundCandleChart"
          @click="fundMode = 'candles'">净值蜡烛图</button>
        <button type="button" :class="{ selected: fundPerformanceChart }" :aria-pressed="fundPerformanceChart"
          @click="fundMode = 'performance'">收益对比</button>
      </div>
      <span
        v-if="!fundPerformanceChart && (view === 'chart' || view === 'strategy')"
        class="toolbar-separator"
      ></span>
      <div
        v-if="!fundPerformanceChart && (view === 'chart' || view === 'strategy')"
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
      <a
        v-if="!isFund && !DIVIDEND_INDICES.includes(symbol) && (view === 'chart' || view === 'strategy')"
        class="tool-button"
        :href="tradingViewChartUrl(symbol, interval)"
        target="_blank"
        rel="noopener noreferrer"
        :title="`在新标签页查看 ${symbol} 的 TradingView 图表`"
      >TradingView ↗</a>
      <span
        v-if="!fundPerformanceChart && (view === 'chart' || view === 'strategy')"
        class="toolbar-separator"
      ></span>
      <div
        v-if="!fundPerformanceChart && (view === 'chart' || view === 'strategy')"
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
          <div v-if="peSymbol" class="indicator-row">
            <label class="indicator-option">
              <input v-model="showPe" type="checkbox" /><Activity :size="15" />
              PE 市盈率 · 十年分位
            </label>
          </div>
          <div class="indicator-row">
            <label class="indicator-option">
              <input v-model="showAverage" type="checkbox" /><TrendingUp
                :size="15"
              />MA({{ indicatorParams.ma.join(",") }})
            </label>
            <div class="indicator-params" aria-label="MA 参数">
              <input
                v-for="(_, idx) in indicatorParams.ma"
                :key="`ma-${idx}`"
                class="indicator-param-input"
                type="number"
                inputmode="numeric"
                :min="INDICATOR_PARAM_BOUNDS.ma[idx][0]"
                :max="INDICATOR_PARAM_BOUNDS.ma[idx][1]"
                :aria-label="`MA 周期 ${idx + 1}`"
                :title="`MA 周期 ${idx + 1} (${INDICATOR_PARAM_BOUNDS.ma[idx][0]}–${INDICATOR_PARAM_BOUNDS.ma[idx][1]})`"
                :value="indicatorParams.ma[idx]"
                @input="previewArrayParam('ma', idx, $event)"
                @change="commitArrayParam('ma', idx, $event)"
                @blur="commitArrayParam('ma', idx, $event)"
              />
            </div>
          </div>
          <div v-if="!isFund" class="indicator-row">
            <label class="indicator-option">
              <input v-model="showVolume" type="checkbox" /><BarChart3
                :size="15"
              />成交量
            </label>
          </div>
          <div class="indicator-row">
            <label class="indicator-option">
              <input v-model="showMacd" type="checkbox" /><Activity
                :size="15"
              />MACD({{ indicatorParams.macd.join(",") }})
            </label>
            <div class="indicator-params" aria-label="MACD 参数">
              <input
                v-for="(label, idx) in ['快线', '慢线', '信号']"
                :key="`macd-${idx}`"
                class="indicator-param-input"
                type="number"
                inputmode="numeric"
                :min="INDICATOR_PARAM_BOUNDS.macd[idx][0]"
                :max="INDICATOR_PARAM_BOUNDS.macd[idx][1]"
                :aria-label="`MACD ${label}周期`"
                :title="`MACD ${label}周期 (${INDICATOR_PARAM_BOUNDS.macd[idx][0]}–${INDICATOR_PARAM_BOUNDS.macd[idx][1]})`"
                :value="indicatorParams.macd[idx]"
                @input="previewArrayParam('macd', idx, $event)"
                @change="commitArrayParam('macd', idx, $event)"
                @blur="commitArrayParam('macd', idx, $event)"
              />
            </div>
          </div>
          <div class="indicator-row">
            <label class="indicator-option">
              <input v-model="showRsi" type="checkbox" /><Activity
                :size="15"
              />RSI({{ indicatorParams.rsi }}) 相对强弱指数
            </label>
            <div class="indicator-params" aria-label="RSI 参数">
              <input
                class="indicator-param-input"
                type="number"
                inputmode="numeric"
                :min="INDICATOR_PARAM_BOUNDS.rsi[0]"
                :max="INDICATOR_PARAM_BOUNDS.rsi[1]"
                aria-label="RSI 周期"
                :title="`RSI 周期 (${INDICATOR_PARAM_BOUNDS.rsi[0]}–${INDICATOR_PARAM_BOUNDS.rsi[1]})`"
                :value="indicatorParams.rsi"
                @input="previewSingleParam('rsi', $event)"
                @change="commitSingleParam('rsi', $event)"
                @blur="commitSingleParam('rsi', $event)"
              />
            </div>
          </div>
          <div class="indicator-row">
            <label class="indicator-option">
              <input v-model="showKdj" type="checkbox" /><Activity
                :size="15"
              />KDJ({{ indicatorParams.kdj.join(",") }}) 随机指标
            </label>
            <div class="indicator-params" aria-label="KDJ 参数">
              <input
                v-for="(label, idx) in ['N', 'M1', 'M2']"
                :key="`kdj-${idx}`"
                class="indicator-param-input"
                type="number"
                inputmode="numeric"
                :min="INDICATOR_PARAM_BOUNDS.kdj[idx][0]"
                :max="INDICATOR_PARAM_BOUNDS.kdj[idx][1]"
                :aria-label="`KDJ ${label} 参数`"
                :title="`KDJ ${label} (${INDICATOR_PARAM_BOUNDS.kdj[idx][0]}–${INDICATOR_PARAM_BOUNDS.kdj[idx][1]})`"
                :value="indicatorParams.kdj[idx]"
                @input="previewArrayParam('kdj', idx, $event)"
                @change="commitArrayParam('kdj', idx, $event)"
                @blur="commitArrayParam('kdj', idx, $event)"
              />
            </div>
          </div>
          <div class="indicator-row">
            <label class="indicator-option">
              <input v-model="showDmi" type="checkbox" /><Activity
                :size="15"
              />DMI({{ indicatorParams.dmi }}) 趋向指标
            </label>
            <div class="indicator-params" aria-label="DMI 参数">
              <input
                class="indicator-param-input"
                type="number"
                inputmode="numeric"
                :min="INDICATOR_PARAM_BOUNDS.dmi[0]"
                :max="INDICATOR_PARAM_BOUNDS.dmi[1]"
                aria-label="DMI 周期"
                :title="`DMI 周期 (${INDICATOR_PARAM_BOUNDS.dmi[0]}–${INDICATOR_PARAM_BOUNDS.dmi[1]})`"
                :value="indicatorParams.dmi"
                @input="previewSingleParam('dmi', $event)"
                @change="commitSingleParam('dmi', $event)"
                @blur="commitSingleParam('dmi', $event)"
              />
            </div>
          </div>
          <div class="indicator-panel-footer">
            <span>参数仅作用于图表显示</span>
            <button
              type="button"
              class="indicator-reset-button"
              :disabled="indicatorParamsAreDefault"
              @click="resetIndicatorParams"
            >
              恢复默认
            </button>
          </div>
        </div>
      </div>
      <button
        v-if="valuationSymbol"
        type="button"
        class="tool-button"
        aria-label="利润指数"
        title="打开利润指数页面"
        @click="view = 'profit'"
      >
        <Activity :size="17" /><span>利润指数</span>
      </button>
      <button
        v-if="valuationSymbol"
        type="button"
        class="tool-button"
        aria-label="市盈率"
        title="打开市盈率页面"
        @click="view = 'pe'"
      >
        <PieChart :size="17" /><span>市盈率</span>
      </button>
      <button
        v-if="valuationSymbol"
        type="button"
        class="tool-button"
        aria-label="风险溢价"
        title="打开风险溢价页面"
        @click="view = 'premium'"
      >
        <BarChart3 :size="17" /><span>风险溢价</span>
      </button>
      <div class="toolbar-spacer"></div>
      <button
        class="icon-button"
        title="刷新行情"
        aria-label="刷新行情"
        :disabled="loading"
        @click="load(false, true); loadFearGreed(true); chartRef?.refresh?.()"
      >
        <RefreshCw :size="17" :class="{ spinning: loading }" />
      </button>
      <button
        class="icon-button"
        title="下载图表截图"
        aria-label="下载图表截图"
        :disabled="fundPerformanceChart ? !fundSummary : view !== 'chart' || loading || !bars.length"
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

    <main v-if="view === 'profit'" class="profit-page" aria-label="利润指数">
      <header>
        <button type="button" class="tool-button" @click="view = 'chart'">← 返回行情</button>
        <h1>{{ title }} · 利润指数</h1>
        <span v-if="latestProfit">最新年度 {{ latestProfit.year }} · {{ profitHistory.length }} 个有效年度</span>
      </header>
      <ProfitChart
        :periods="profitPeriods"
        :rows="strategyRows.length ? strategyRows : rows"
        :is-index="isIndex(symbol)"
        :history="profitHistory"
        :profit-source="latestProfit ? profitSource : error || (loading ? '正在加载行情…' : profitSource)"
        :source="dataSource"
      />
      <section v-if="isIndex(symbol)" class="profit-method">
        <h2>{{ title }} · 利润指数计算方法</h2>
        <p><strong>年末隐含盈利 = 12 月最后交易日收盘点位 ÷ 同期市盈率（PE）</strong></p>
        <p><strong>利润指数（估算）= 当年末隐含盈利 ÷ 基期年末隐含盈利</strong></p>
        <p v-if="latestProfit">
          {{ profitHistory[0].year }} 年为基期，设为 1。切换时间范围不改变基期。数据来源：{{ earnings.source }}。
        </p>
        <p>这是由价格与市盈率推算的盈利变化，不是成分公司净利润合计。仅使用已结束年度，中证指数匹配当日 PE，美股指数匹配跟踪 ETF 的 12 月 PE。数据缺失或 PE 非正的年份留空。</p>
      </section>
    </main>
    <main v-if="view === 'pe'" class="profit-page" aria-label="市盈率">
      <header>
        <button type="button" class="tool-button" @click="view = 'chart'">← 返回行情</button>
        <h1>{{ title }} · 市盈率</h1>
      </header>
      <PeHistoryChart
        :name="title"
        :is-index="isIndex(symbol)"
        :rows="strategyRows"
        :earnings="earnings"
        :status="profitMessage || peStatus || '暂无可匹配的历史市盈率'"
      />
    </main>
    <RiskPremiumPage
      v-if="view === 'premium'"
      :name="title"
      :is-index="isIndex(symbol)"
      :rows="strategyRows"
      :earnings="earnings"
      :bonds="bondHistory"
      :bond-label="marketNames[bondHistory?.market]"
      :status="profitMessage || peStatus || bondStatus"
      @back="view = 'chart'"
    />
    <PaperTrading
      v-if="view === 'paper'"
      :watchlist="watchlist"
      :all-symbols="allSymbols"
      :active-symbol="symbol"
      @open-chart="openPaperSymbolInChart"
    />
    <PortfolioAnalysis
      v-if="view === 'portfolio'"
      @open-chart="openPaperSymbolInChart"
      @open-paper="view = 'paper'"
    />
    <BillAnalysis v-if="view === 'bill'" />
    <TreasuryYields v-if="view === 'treasury'" :theme="theme" />
    <CorrelationView v-if="view === 'correlation'" />
    <FxRates v-if="view === 'fx'" />
    <FedImpact v-if="view === 'fed'" :theme="theme" />
    <FinvizMap v-if="view === 'finviz'" />

    <div
      v-show="!pageView"
      class="workspace-body"
      :class="{ 'sidebar-hidden': !sidebar, 'sidebar-resized': sidebarWidth }"
      :style="
        sidebarWidth ? { '--sidebar-w': `minmax(0, ${sidebarWidth}px)` } : null
      "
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
          v-if="!isFund || view !== 'chart'"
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
                {{ ticker(symbol) }}<span>·</span>{{ fundPerformanceChart ? "日线" : intervalName
                }}<span>·</span
                >{{
                  fundPerformanceChart ? "累计收益率 / %（红利再投资）" : isFund ? "单位净值 / CNY（未复权）" : isTreasury(symbol)
                    ? "年化收益率 / %"
                    : isIndex(symbol)
                    ? "指数 / 点"
                    : symbol.endsWith("-USD")
                      ? "加密货币 / USD"
                      : `${isMetalFuture ? "期货" : "股票"} / ${priceUnit}`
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
            <strong>{{ price(latest?.close) }}{{ isTreasury(symbol) && latest ? "%" : "" }}</strong
            ><span
              >{{ priceChange }}
              <span v-if="Number.isFinite(quote?.percent)"
                >({{ signed(quote.percent) }}%)</span
              ></span
            >
          </div>
        </section>

        <FundPerformance
          v-if="fundPerformanceChart"
          ref="chartRef"
          :class="{ compressible: summaryHeight }"
          :theme="theme"
          :show-crosshair="showCrosshair"
          :nav-date="latest?.date"
          @summary="fundSummary = $event"
        />
        <div
          v-else-if="view === 'chart'"
          class="chart-surface"
          :class="{ compressible: summaryHeight }"
        >
          <div class="ohlc-strip">
            <span class="bar-date">{{ activeBar?.date || "—" }}</span
            ><span
              v-for="item in [
                { key: 'open', name: fundCandleChart ? '起点净值' : '开' },
                { key: 'high', name: fundCandleChart ? '净值最高' : '高' },
                { key: 'low', name: fundCandleChart ? '净值最低' : '低' },
                { key: 'close', name: fundCandleChart ? '期末净值' : '收' },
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
                :style="{ color: item.color }"
                >MA{{ item.period }} <b>{{ number(item.value, isFund ? 4 : 2) }}</b></span
              ></template
            >
          </div>
          <p v-if="fundCandleChart" class="ohlc-strip fund-nav-note">由每日公布的单位净值绘制，起点取上一公布值（如有），无盘中报价。</p>
          <div class="plot-area">
            <CandleChart
              ref="chartRef"
              :bars="bars"
              :interval="interval"
              :price-precision="isFund ? 4 : 2"
              :show-volume="!isFund && showVolume"
              :show-average="showAverage"
              :average-periods="indicatorParams.ma"
              :show-crosshair="showCrosshair"
              :show-macd="showMacd"
              :macd="macd"
              :show-pe="peEnabled"
              :pe-history="peHistory"
              :pe-status="peStatus"
              :show-rsi="showRsi"
              :show-kdj="showKdj"
              :show-dmi="showDmi"
              :rsi-period="indicatorParams.rsi"
              :kdj-params="indicatorParams.kdj"
              :dmi-period="indicatorParams.dmi"
              :rsi-rows="strategyRows"
              :theme="theme"
              :measure-mode="measureMode"
              @hover="hovered = $event"
              @measure="measureResult = $event"
            />
            <div
              v-if="error || !bars.length"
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
                ><button class="retry-button" @click="load(false, true)">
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
            <div
              v-if="!isFund && showVolume && bars.length"
              class="volume-legend"
              :style="legendOffset(18, showRsi, showKdj, showDmi, peEnabled)"
            >
              成交量 <b>{{ compact(activeBar?.volume) }}</b>
            </div>
            <div
              v-if="showMacd && bars.length && activeMacd"
              class="macd-legend"
              :style="legendOffset(2, showRsi, showKdj, showDmi, peEnabled)"
            >
              MACD({{ indicatorParams.macd.join(",") }})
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
          </div>
        </div>

        <StrategyView
          v-else-if="view === 'strategy'"
          :symbol="symbol"
          :period="period"
          :label="title"
          :rows="rows"
          :strategy-rows="strategyRows"
          :loading="loading"
          :error="error"
          :bars="bars"
          :interval="interval"
          :theme="theme"
          :show-average="showAverage"
          :show-volume="showVolume"
          :show-macd="showMacd"
          :macd="macd"
          :show-rsi="showRsi"
          :show-kdj="showKdj"
          :show-dmi="showDmi"
          :average-periods="indicatorParams.ma"
          :macd-params="indicatorParams.macd"
          :rsi-period="indicatorParams.rsi"
          :kdj-params="indicatorParams.kdj"
          :dmi-period="indicatorParams.dmi"
          :interval-name="intervalName"
          :active-name="strategyName"
          @select="strategyName = $event"
          @describe="strategyDescription = $event"
        />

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
                  <th v-if="isFund">单位净值</th>
                  <template v-else>
                    <th>开盘</th>
                    <th>最高</th>
                    <th>最低</th>
                    <th>收盘</th>
                    <th>成交量</th>
                  </template>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in recentRows" :key="row.date">
                  <td>{{ row.date }}</td>
                  <td v-if="isFund">{{ price(row.close) }}</td>
                  <template v-else>
                    <td>{{ price(row.open) }}</td>
                    <td>{{ price(row.high) }}</td>
                    <td>{{ price(row.low) }}</td>
                    <td :class="row.close >= row.open ? 'positive' : 'negative'">
                      {{ price(row.close) }}
                    </td>
                    <td>{{ compact(row.volume) }}</td>
                  </template>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="range-toolbar">
          <div
            v-if="!fundPerformanceChart && (view === 'chart' || view === 'strategy')"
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
        <div
          class="market-summary-panel"
          :class="{
            resizable: view === 'chart' || view === 'strategy',
            'strategy-summary': view === 'strategy',
            collapsed: view === 'strategy' && strategySummaryHeight === 48,
            resized:
              (view === 'chart' && summaryHeight) ||
              (view === 'strategy' && strategySummaryHeight),
          }"
          :style="
            view === 'chart' && summaryHeight
              ? { height: `${summaryHeight}px` }
              : view === 'strategy' && strategySummaryHeight
                ? { height: `${strategySummaryHeight}px` }
                : {}
          "
        >
          <div
            v-if="view === 'chart' || view === 'strategy'"
            class="details-resize summary-resize"
            role="separator"
            aria-orientation="horizontal"
            :aria-label="
              view === 'strategy'
                ? '调整行情摘要和策略说明面板高度'
                : '调整行情指标面板高度'
            "
            aria-controls="market-summary-content"
            :aria-valuenow="
              view === 'strategy'
                ? strategySummaryHeight || undefined
                : summaryHeight || undefined
            "
            :aria-valuemin="48"
            tabindex="0"
            :title="
              view === 'strategy'
                ? '上下拖动调整高度，拖到最小高度可折叠，双击恢复默认'
                : '上下拖动调整高度，双击恢复默认'
            "
            @pointerdown="
              view === 'strategy'
                ? startStrategySummaryResize($event)
                : startSummaryResize($event)
            "
            @pointermove="
              view === 'strategy'
                ? moveStrategySummaryResize($event)
                : moveSummaryResize($event)
            "
            @pointerup="
              view === 'strategy'
                ? endStrategySummaryResize()
                : endSummaryResize()
            "
            @pointercancel="
              view === 'strategy'
                ? endStrategySummaryResize()
                : endSummaryResize()
            "
            @lostpointercapture="
              view === 'strategy'
                ? endStrategySummaryResize()
                : endSummaryResize()
            "
            @dblclick="
              view === 'strategy'
                ? resetStrategySummaryResize()
                : resetSummaryResize()
            "
            @keydown="
              view === 'strategy'
                ? keyStrategySummaryResize($event)
                : keySummaryResize($event)
            "
          >
            <span
              v-if="view === 'strategy' && strategySummaryHeight === 48"
              class="summary-collapsed-label"
              >行情摘要与策略说明已收起 · 向上拖动展开</span
            >
          </div>
          <div
            v-if="view !== 'strategy' || strategySummaryHeight !== 48"
            id="market-summary-content"
            class="market-summary-content"
          >
            <section v-if="fundPerformanceChart" class="market-summary" aria-label="基金区间表现">
              <div><span>本基金最大回撤</span><strong>{{ fundSummary?.drawdown ? `${fundSummary.drawdown}%` : "—" }}</strong></div>
              <div><span>回撤时间</span><strong>{{ fundSummary?.days ? `${fundSummary.days}天` : "—" }}</strong></div>
              <div><span>净值日期</span><strong>{{ latest?.date || "—" }}</strong></div>
            </section>
            <section
              v-else-if="view === 'chart'"
              class="market-summary market-performance"
              aria-label="当前标的区间收益与风险指标"
              :aria-busy="loading"
            >
              <div
                v-for="stat in marketStats"
                :key="stat.key"
                :title="stat.hint"
              >
                <span>{{ stat.label }}</span>
                <strong :class="stat.className">{{ stat.display }}</strong>
              </div>
            </section>
            <section v-if="!fundPerformanceChart" class="market-summary">
              <div>
                <span>最新交易日</span
                ><strong>{{ latest?.date || "—" }}</strong>
              </div>
              <div v-if="!isFund">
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
              <div v-if="!isFund">
                <span>当日成交量</span
                ><strong>{{ compact(latest?.volume) }}</strong>
              </div>
              <div v-if="valuationSymbol" :title="peSymbol ? peStatus || '中证指数' : valuationStatus || 'Stock Analysis · 最新可用市盈率'">
                <span>市盈率 PE{{ valuation?.proxy ? `（${valuation.proxy} 估算）` : "" }}</span>
                <strong>{{ Number.isFinite(currentPe) ? `${number(currentPe)} 倍` : "—" }}</strong>
              </div>
              <div v-if="valuationSymbol" :title="premiumHint">
                <span>风险溢价{{ valuation?.proxy ? "（估算）" : "" }}</span>
                <strong>{{ signedPct(premium) }}</strong>
              </div>
              <div v-if="valuationSymbol" :title="profitSource">
                <span>利润指数{{ isIndex(symbol) ? "估算" : "" }}{{ latestProfit ? `（${latestProfit.year} 年）` : "" }}</span>
                <strong>{{ latestProfit ? number(latestProfit.profit, 4) : "—" }}</strong>
              </div>
            </section>
            <section
              v-if="view === 'strategy' && strategyDescription"
              class="strategy-description"
              aria-label="当前交易策略说明"
              aria-live="polite"
            >
              <h2>交易策略 · {{ strategyDescription.name }}</h2>
              <p>{{ strategyDescription.description }}</p>
              <span>点击策略卡片的“在上方图表显示买卖点”可同步切换图表和说明。</span>
              <template v-if="strategyDescription.position">
                <h3>资金与仓位 · {{ strategyDescription.position.mode }}</h3>
                <dl>
                  <div>
                    <dt>初始资金与现金</dt>
                    <dd>{{ strategyDescription.funding }}</dd>
                  </div>
                  <div>
                    <dt>每次买入 / 加仓</dt>
                    <dd>{{ strategyDescription.position.buy }}</dd>
                  </div>
                  <div>
                    <dt>每次卖出 / 减仓</dt>
                    <dd>{{ strategyDescription.position.sell }}</dd>
                  </div>
                  <div>
                    <dt>手续费与止盈止损</dt>
                    <dd>{{ strategyDescription.costs }}</dd>
                  </div>
                </dl>
              </template>
              <template v-if="strategyDescription.history?.length">
                <h3>历史模拟明细</h3>
                <p>
                  {{ ticker(symbol) }} · 按交易日收盘后估值，已扣模拟手续费。
                  {{ strategyDescription.isDca
                    ? "定投资产为当日持仓市值，含追加投入，不含已取回资金。"
                    : "初始资金 10,000 元，账户资产包含持仓和现金。" }}
                </p>
                <div class="simulation-controls">
                  <label><input v-model="historySignalsOnly" type="checkbox" /> 仅看操作日</label>
                  <span>共 {{ historyRows.length }} 条</span>
                  <template v-if="historyPages > 1">
                    <button :disabled="historyPage === historyPages - 1" @click="historyPage = historyPages - 1">最早</button>
                    <button :disabled="historyPage === historyPages - 1" @click="historyPage++">前 10 条</button>
                    <span>{{ historyPages - historyPage }} / {{ historyPages }}</span>
                    <button :disabled="!historyPage" @click="historyPage--">后 10 条</button>
                    <button :disabled="!historyPage" @click="historyPage = 0">最新</button>
                  </template>
                </div>
                <div v-if="historySlice.length" class="table-scroll simulation-table">
                  <table aria-label="策略历史模拟明细">
                    <thead>
                      <tr>
                        <th>交易日期</th>
                        <th>{{ isFund ? "单位净值" : isIndex(symbol) ? "指数价格" : "标的收盘价" }}</th>
                        <th>{{ strategyDescription.name === "MACD金叉死叉" ? "MACD信号" : "策略信号" }}</th>
                        <th>执行操作</th>
                        <th>账户资产（元）</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="row in historySlice" :key="row.date">
                        <td>{{ row.date }}</td>
                        <td>{{ price(row.close) }}</td>
                        <td :class="{ positive: row.side === 'buy', negative: row.side === 'sell' }">
                          {{ row.signal }}
                        </td>
                        <td>{{ row.action }}</td>
                        <td>{{ number(row.equity) }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <p v-else>所选区间内没有操作，取消筛选可查看每日资产。</p>
              </template>
              <h3>详细规则</h3>
              <ol>
                <li v-for="rule in strategyDescription.rules" :key="rule">
                  {{ rule }}
                </li>
              </ol>
              <h3>执行与回测口径</h3>
              <p v-for="text in strategyDescription.execution" :key="text">
                {{ text }}
              </p>
              <h3>风险与限制</h3>
              <p>{{ strategyDescription.risk }}</p>
              <details open>
                <summary>名词解释</summary>
                <dl>
                  <div v-for="item in strategyDescription.terms" :key="item.term">
                    <dt>{{ item.term }}</dt>
                    <dd>{{ item.definition }}</dd>
                  </div>
                </dl>
              </details>
            </section>
          </div>
        </div>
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
          title="拖动调整宽度，向左可拖到图表工具栏，拖到最右折叠，双击恢复"
          @pointerdown="startSidebarResize"
          @pointermove="moveSidebarResize"
          @pointerup="endSidebarResize"
          @pointercancel="endSidebarResize"
          @dblclick="resetSidebarResize"
        ></div>
        <div class="watchlist-top">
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
              placeholder="搜索代码或名称，可输入任意 Yahoo 代码"
              aria-label="搜索代码或名称"
              @keydown.enter="addSymbol"
          /></label>
          <div class="watchlist-columns">
            <span>代码</span><span>最新价</span><span>涨跌幅</span>
          </div>
          <div class="watchlist-scroll">
            <p v-if="listError" class="list-message" role="alert">
              {{ listError }}<button @click="loadList">重试</button>
            </p>
            <p v-if="!filtered.length && !searchCandidate" class="list-message">
              {{
                search
                  ? "没有匹配的标的"
                  : "暂无自选标的，点击 + 搜索并点击星标添加"
              }}
            </p>
            <button
              v-if="searchCandidate"
              class="watchlist-add"
              :disabled="addingSymbol"
              @click="addSymbol"
            >
              {{
                addingSymbol
                  ? `正在查询 ${searchCandidate}…`
                  : `添加 ${searchCandidate} 到自选`
              }}
            </button>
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
                ><span class="watch-price">{{ price(quotes[value]?.close, value) }}</span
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
            title="拖动调整高度，向上可拖到顶部，双击恢复"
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
            }}<small>{{ isFund ? "CNY" : isTreasury(symbol) ? "%" : isIndex(symbol) ? "点" : priceUnit }}</small>
          </div>
          <div class="details-change" :class="rising ? 'positive' : 'negative'">
            {{ priceChange
            }}<span v-if="Number.isFinite(quote?.percent)">
              ({{ signed(quote.percent) }}%)</span
            >
          </div>
          <div class="details-meta">
            <span><i></i>{{ sourceName }}</span
            ><span :class="{ negative: dataWarning }">{{
              dataWarning ? "行情更新异常" : "日线行情 · 可能延迟"
            }}</span>
          </div>
          <dl>
            <div>
              <dt>交易日期</dt>
              <dd>{{ latest?.date || "—" }}</dd>
            </div>
            <div v-if="!isFund">
              <dt>当日最高</dt>
              <dd>{{ price(latest?.high) }}</dd>
            </div>
            <div v-if="!isFund">
              <dt>当日最低</dt>
              <dd>{{ price(latest?.low) }}</dd>
            </div>
            <div>
              <dt>数据范围</dt>
              <dd>{{ rows.length }} 个交易日</dd>
            </div>
          </dl>
          <FearGreedGauge
            :title="fearGreedTitle"
            :data="activeFearGreed"
            :loading="fearGreedLoading"
            :hint="fearGreedHint"
          />
        </section>
      </aside>
    </div>
    <footer v-show="!pageView" class="status-bar">
      <span
        ><i :class="{ online: connected }"></i
        >{{ connected ? "后端服务已连接" : "后端未连接" }}</span
      ><span
        class="source-label"
        :class="{ negative: dataWarning }"
        :title="dataWarning"
        role="status"
        >{{ sourceName }} <span>·</span>
        {{ loading && latest ? "缓存行情 · 正在核验" : dataWarning ? "行情更新异常" : intervalName }}
        {{ interval !== "D" ? "（日线聚合）" : "" }}</span
      ><span class="status-right"
        >{{ latest ? `数据截至 ${latest.date}` : "等待数据"
        }}<template v-if="updatedAt"
          ><span class="status-divider">|</span>获取于 {{ updatedAt }}</template
        ></span
      >
    </footer>
    <div v-if="notice" class="toast" role="status">{{ notice }}</div>
  </div>
</template>
