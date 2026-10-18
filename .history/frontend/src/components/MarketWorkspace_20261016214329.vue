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
  LoaderCircle,
  Maximize,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  Search,
  Star,
  Sun,
  Table2,
  TrendingUp,
  ZoomIn,
  ZoomOut,
} from "lucide-vue-next";
import CandleChart from "./CandleChart.vue";
import {
  fetchNAS100Data,
  fetchStockData,
  fetchStocksList,
  fetchSystemStatus,
} from "../api/stockService";

const names = {
  "^NDX": "纳斯达克100指数",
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
};
const symbol = ref("^NDX");
const period = ref("1y");
const interval = ref("D");
const theme = ref("dark");
const view = ref("chart");
const showVolume = ref(true);
const showAverage = ref(false);
const showCrosshair = ref(true);
const sidebar = ref(true);
const search = ref("");
const favoriteOnly = ref(false);
const favorites = ref(["^NDX", "AAPL", "MSFT", "NVDA"]);
const symbols = ref(["^NDX"]);
const rows = ref([]);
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
const now = ref(new Date());
let requestId = 0;
let disposed = false;
let clock;
let noticeTimer;
const periods = [
  { value: "1mo", label: "1个月" },
  { value: "3mo", label: "3个月" },
  { value: "6mo", label: "6个月" },
  { value: "1y", label: "1年" },
  { value: "2y", label: "2年" },
];
const title = computed(() => names[symbol.value] || symbol.value);
const ticker = (value) => (value === "^NDX" ? "NDX" : value);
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
const signed = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${number(value)}` : "—";
const latest = computed(() => rows.value.at(-1));
const quote = computed(() => quotes.value[symbol.value]);
const rising = computed(() => (quote.value?.change || 0) >= 0);
const filtered = computed(() =>
  symbols.value.filter(
    (value) =>
      (!favoriteOnly.value || favorites.value.includes(value)) &&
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

async function load() {
  const current = ++requestId;
  const selected = symbol.value;
  loading.value = true;
  error.value = "";
  hovered.value = null;
  rows.value = [];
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
    if (!data.length) throw new Error("该标的暂无可用日线数据");
    rows.value = data;
    storeQuote(selected, data);
    updatedAt.value = new Date(response.timestamp).toLocaleTimeString("zh-CN", {
      hour12: false,
    });
  } catch (failure) {
    if (current === requestId && !disposed) error.value = failure.message;
  } finally {
    if (current === requestId && !disposed) loading.value = false;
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
    const queue = response.stocks.slice(0, 8);
    async function worker() {
      while (queue.length && !disposed) {
        const value = queue.shift();
        try {
          const result = await fetchStockData(value, "5d");
          if (!disposed) storeQuote(value, result.data?.data || []);
        } catch {}
      }
    }
    await Promise.all([worker(), worker()]);
  } catch (failure) {
    listError.value = failure.message;
  }
}

function select(value) {
  symbol.value = value;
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
watch([symbol, period], load);
watch(interval, () => {
  hovered.value = null;
});
onMounted(() => {
  load();
  loadList();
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
  clock = setInterval(() => {
    now.value = new Date();
  }, 1000);
});
onUnmounted(() => {
  disposed = true;
  requestId++;
  clearInterval(clock);
  clearTimeout(noticeTimer);
});
</script>

<template>
  <div ref="workspace" class="market-workspace" :data-theme="theme">
    <header class="app-header">
      <a class="brand" href="/" aria-label="NAS100 首页"
        ><span class="brand-mark"><Activity :size="22" /></span
        ><strong>NAS<span>100</span></strong
        ><span class="brand-divider"></span
        ><span class="brand-caption">MARKET TERMINAL</span></a
      >
      <nav class="main-nav" aria-label="工作区视图">
        <button :class="{ active: view === 'chart' }" @click="view = 'chart'">
          <CandlestickChart :size="16" />行情图表
        </button>
        <button :class="{ active: view === 'data' }" @click="view = 'data'">
          <Table2 :size="16" />历史数据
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
        ><span class="avatar">N</span>
      </div>
    </header>

    <div class="chart-toolbar">
      <button class="symbol-picker" title="搜索标的" @click="focusSearch">
        <Search :size="17" /><strong>{{ ticker(symbol) }}</strong
        ><ChevronDown :size="13" />
      </button>
      <span class="toolbar-separator"></span>
      <div class="intervals" role="group" aria-label="K线周期">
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
      <span class="toolbar-separator"></span>
      <button
        class="tool-button"
        :class="{ selected: showAverage }"
        :aria-pressed="showAverage"
        title="切换20周期移动平均线"
        @click="showAverage = !showAverage"
      >
        <TrendingUp :size="17" /><span>MA 20</span>
      </button>
      <button
        class="tool-button"
        :class="{ selected: showVolume }"
        :aria-pressed="showVolume"
        title="切换成交量"
        @click="showVolume = !showVolume"
      >
        <BarChart3 :size="17" /><span>成交量</span>
      </button>
      <div class="toolbar-spacer"></div>
      <button
        class="icon-button"
        title="刷新行情"
        aria-label="刷新行情"
        :disabled="loading"
        @click="load"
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

    <div class="workspace-body" :class="{ 'sidebar-hidden': !sidebar }">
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
          :class="{ 'rail-active': showAverage }"
          title="移动平均线"
          aria-label="移动平均线"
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
        <section class="instrument-header">
          <div class="instrument-title">
            <span class="instrument-icon">{{
              ticker(symbol).slice(0, 1)
            }}</span>
            <div>
              <h1>{{ title }}<span class="exchange">NASDAQ</span></h1>
              <p>
                {{ ticker(symbol) }}<span>·</span>{{ intervalName
                }}<span>·</span
                >{{ symbol === "^NDX" ? "指数 / 点" : "股票 / USD" }}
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
            <strong>{{ number(latest?.close) }}</strong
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
                >{{ number(activeBar?.[item.key]) }}</b
              ></span
            ><span v-if="showAverage" class="average-label">MA 20</span>
          </div>
          <div class="plot-area">
            <CandleChart
              ref="chartRef"
              :bars="bars"
              :show-volume="showVolume"
              :show-average="showAverage"
              :show-crosshair="showCrosshair"
              :theme="theme"
              @hover="hovered = $event"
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
                ><button class="retry-button" @click="load">
                  重新加载
                </button></template
              >
            </div>
            <div
              v-if="bars.length && !loading"
              class="chart-watermark"
              aria-hidden="true"
            >
              {{ ticker(symbol) }}<span>NASDAQ · {{ intervalName }}</span>
            </div>
            <div v-if="showVolume && bars.length" class="volume-legend">
              成交量 <b>{{ compact(activeBar?.volume) }}</b>
            </div>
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
                  <td>{{ number(row.open) }}</td>
                  <td>{{ number(row.high) }}</td>
                  <td>{{ number(row.low) }}</td>
                  <td :class="row.close >= row.open ? 'positive' : 'negative'">
                    {{ number(row.close) }}
                  </td>
                  <td>{{ compact(row.volume) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="range-toolbar">
          <div class="range-options" role="group" aria-label="历史数据范围">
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
          <span class="chart-time"
            >{{ now.toLocaleTimeString("zh-CN", { hour12: false }) }}
            <span
              >UTC{{ -now.getTimezoneOffset() / 60 >= 0 ? "+" : ""
              }}{{ -now.getTimezoneOffset() / 60 }}</span
            ></span
          >
        </div>
        <section class="market-summary">
          <div>
            <span>最新交易日</span><strong>{{ latest?.date || "—" }}</strong>
          </div>
          <div>
            <span>当日开盘</span><strong>{{ number(latest?.open) }}</strong>
          </div>
          <div>
            <span>区间最高</span
            ><strong class="positive">{{ number(rangeHigh) }}</strong>
          </div>
          <div>
            <span>区间最低</span
            ><strong class="negative">{{ number(rangeLow) }}</strong>
          </div>
          <div>
            <span>当日成交量</span
            ><strong>{{ compact(latest?.volume) }}</strong>
          </div>
        </section>
      </main>

      <aside v-if="sidebar" class="watchlist-sidebar">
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
        <div class="watchlist-tabs">
          <button
            :class="{ active: !favoriteOnly }"
            @click="favoriteOnly = false"
          >
            全部标的 <span>{{ symbols.length }}</span></button
          ><button
            :class="{ active: favoriteOnly }"
            @click="favoriteOnly = true"
          >
            <Star :size="12" />已收藏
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
          <p v-if="!filtered.length" class="list-message">没有匹配的标的</p>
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
                ><span class="ticker-symbol">{{ ticker(value) }}</span
                ><small>{{ names[value] || "NASDAQ" }}</small></span
              ><span class="watch-price">{{
                number(quotes[value]?.close)
              }}</span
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
        <section class="instrument-details">
          <div class="details-title">
            <span class="instrument-icon small">{{
              ticker(symbol).slice(0, 1)
            }}</span
            ><strong>{{ ticker(symbol) }}</strong
            ><span>NASDAQ</span>
          </div>
          <h2>{{ title }}</h2>
          <div class="details-price" :class="rising ? 'positive' : 'negative'">
            {{ number(latest?.close)
            }}<small>{{ symbol === "^NDX" ? "点" : "USD" }}</small>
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
              <dd>{{ number(latest?.high) }}</dd>
            </div>
            <div>
              <dt>当日最低</dt>
              <dd>{{ number(latest?.low) }}</dd>
            </div>
            <div>
              <dt>数据范围</dt>
              <dd>{{ rows.length }} 个交易日</dd>
            </div>
          </dl>
        </section>
      </aside>
    </div>
    <footer class="status-bar">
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
