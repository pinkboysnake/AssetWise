<script setup>
import { computed, onMounted, ref } from "vue";
import {
  deleteBill,
  exportBillsExcel,
  fetchBillDays,
  fetchBills,
  importBillsExcel,
  uploadBill,
} from "../api/stockService";

const PALETTE = [
  "#f26b6b",
  "#f5a04b",
  "#f7c548",
  "#4cc38a",
  "#4aa3ff",
  "#9b7bff",
  "#e86fbf",
  "#3fc1c9",
  "#c0ca33",
  "#a1887f",
];
// 长图版账单截图才有的收支项
const EXTRA_FIELDS = [
  ["refund", "退款"],
  ["refundIncome", "退款(收入)"],
  ["discount", "优惠"],
  ["fee", "手续费"],
  ["claimPending", "待报销"],
  ["claimRecorded", "报销(已入账)"],
  ["repayment", "还款"],
  ["collect", "收款"],
];

const bills = ref([]);
const days = ref([]);
const selected = ref("");
const loading = ref(true);
const uploading = ref(false);
const dragging = ref(false);
const error = ref("");
const warnings = ref([]);
const notice = ref("");
const fileInput = ref(null);
const excelInput = ref(null);

const money = (value) =>
  value == null
    ? "—"
    : `¥${Number(value).toLocaleString("zh-CN", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
const percent = (value) => `${(value * 100).toFixed(1)}%`;
const signedMoney = (value) =>
  `${value > 0 ? "+" : value < 0 ? "-" : ""}${money(Math.abs(value))}`;
const perUnit = (total, unit) => (unit ? total / unit : null);

const bill = computed(
  () => bills.value.find((item) => item.month === selected.value) || null,
);

async function loadBills(preferred) {
  try {
    const [result, daily] = await Promise.all([
      fetchBills(),
      fetchBillDays().catch(() => ({ data: [] })),
    ]);
    days.value = daily.data || [];
    bills.value = result.data.map((row) => ({ ...row.data, month: row.month }));
    selected.value = bills.value.some((item) => item.month === preferred)
      ? preferred
      : bills.value.some((item) => item.month === selected.value)
        ? selected.value
        : bills.value[0]?.month || "";
  } catch (err) {
    error.value = err.message;
  } finally {
    loading.value = false;
  }
}

async function handleFiles(fileList) {
  const all = [...fileList];
  const files = all.filter(
    (file) => file.type.startsWith("image/") || /\.xlsx$/i.test(file.name),
  );
  if (!files.length) {
    error.value = "请选择账单图片或 .xlsx 文件";
    return;
  }
  uploading.value = true;
  error.value = "";
  notice.value = "";
  warnings.value = [];
  const notices = [];
  const errors = [];
  let last = "";
  try {
    for (const file of files) {
      try {
        const isExcel = /\.xlsx$/i.test(file.name);
        const result = isExcel
          ? await importBillsExcel(file)
          : await uploadBill(file);
        last = isExcel ? result.months.at(-1) || last : result.data.month;
        if (isExcel || files.length > 1)
          notices.push(`${file.name}：${result.message}`);
        warnings.value.push(
          ...result.warnings.map((text) => `${file.name}：${text}`),
        );
      } catch (err) {
        errors.push(`${file.name}：${err.message}`);
      }
    }
    notice.value = notices.join("；");
    error.value = errors.join("；");
  } finally {
    uploading.value = false;
    await loadBills(last);
  }
}

async function exportExcel() {
  error.value = "";
  try {
    const blob = await exportBillsExcel();
    const link = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 10).replaceAll("-", "");
    link.href = URL.createObjectURL(blob);
    link.download = `账单记录_${stamp}.xlsx`;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (err) {
    error.value = err.message;
  }
}

function onPick(event) {
  handleFiles(event.target.files);
  event.target.value = "";
}

function onDrop(event) {
  dragging.value = false;
  handleFiles(event.dataTransfer.files);
}

async function removeCurrent() {
  if (!bill.value || !window.confirm(`删除 ${bill.value.month} 的账单？`))
    return;
  try {
    await deleteBill(bill.value.month);
    await loadBills();
  } catch (err) {
    error.value = err.message;
  }
}

onMounted(loadBills);

const categories = computed(() => {
  const current = bill.value;
  if (!current) return [];
  const listed = current.categories || [];
  const amount = listed.reduce((sum, item) => sum + item.amount, 0);
  const count = listed.reduce((sum, item) => sum + item.count, 0);
  const restAmount = Math.round((current.expense - amount) * 100) / 100;
  const restCount = current.totalBills == null ? 0 : current.totalBills - count;
  const all = listed.map((item, index) => ({
    ...item,
    color: PALETTE[index % PALETTE.length],
  }));
  if (restAmount > 0 || restCount > 0) {
    all.push({
      name: "其他",
      amount: restAmount,
      count: restCount,
      color: "#8b93a7",
    });
  }
  return all
    .map((item) => ({
      ...item,
      share: current.expense > 0 ? item.amount / current.expense : 0,
      average: item.count ? item.amount / item.count : 0,
    }))
    .sort((a, b) => b.amount - a.amount);
});

const hasDerivedOther = computed(() =>
  categories.value.some((item) => item.name === "其他"),
);

const CHART = {
  width: 520,
  height: 200,
  left: 56,
  right: 12,
  top: 12,
  bottom: 24,
};
const axisMoney = (value) =>
  value >= 10000 ? `${(value / 10000).toFixed(1)}万` : value.toFixed(0);
// 多条折线共用 0 起的纵轴，横轴最多标 12 个刻度
function lineChart(labels, series) {
  const values = series.flatMap((item) => item.values);
  const max = Math.max(...values, 0) * 1.1 || 1;
  const span = CHART.width - CHART.left - CHART.right;
  const x = (i) =>
    CHART.left +
    (labels.length > 1 ? (i / (labels.length - 1)) * span : span / 2);
  const y = (value) =>
    CHART.top + (1 - value / max) * (CHART.height - CHART.top - CHART.bottom);
  const every = Math.ceil(labels.length / 12);
  return {
    xs: labels.map((_, i) => x(i)),
    rawLabels: labels,
    lines: series.map((item) => ({
      ...item,
      points: item.values.map((value, i) => `${x(i)},${y(value)}`).join(" "),
      dots: item.values.map((value, i) => ({ x: x(i), y: y(value), value })),
    })),
    ticks: [0, 0.5, 1].map((share) => ({
      y: y(max * share),
      label: axisMoney(max * share),
    })),
    labels: labels
      .map((label, i) => ({ x: x(i), label }))
      .filter((_, i) => i % every === 0),
  };
}
const hover = ref({ trend: null, daily: null });
function onChartMove(event, key, chart) {
  const rect = event.currentTarget.getBoundingClientRect();
  if (!rect.width || !chart.xs.length) return;
  const svgX = ((event.clientX - rect.left) / rect.width) * CHART.width;
  if (svgX < CHART.left - 16 || svgX > CHART.width - CHART.right + 16) {
    hover.value[key] = null;
    return;
  }
  let best = 0;
  let minDiff = Math.abs(chart.xs[0] - svgX);
  for (let i = 1; i < chart.xs.length; i += 1) {
    const diff = Math.abs(chart.xs[i] - svgX);
    if (diff < minDiff) {
      minDiff = diff;
      best = i;
    }
  }
  hover.value[key] = best;
}
function onChartLeave(key) {
  hover.value[key] = null;
}
function tooltipData(key, chart) {
  const index = hover.value[key];
  if (index == null || index < 0 || index >= chart.rawLabels.length)
    return null;
  const x = chart.xs[index];
  const items = chart.lines.map((line) => ({
    name: line.name,
    color: line.color,
    value: line.dots[index].value,
    y: line.dots[index].y,
  }));
  const topY = Math.min(...items.map((item) => item.y));
  return {
    label: chart.rawLabels[index],
    items,
    leftPct: (x / CHART.width) * 100,
    topPct: Math.min(Math.max((topY / CHART.height) * 100, 12), 70),
    flip: x / CHART.width > 0.65,
  };
}
const trendChart = computed(() => {
  const months = [...bills.value].reverse();
  return lineChart(
    months.map((item) => item.month),
    [
      {
        name: "支出",
        color: "#f26b6b",
        values: months.map((item) => item.expense || 0),
      },
      {
        name: "收入",
        color: "#4cc38a",
        values: months.map((item) => item.income || 0),
      },
    ],
  );
});
const monthDays = computed(() =>
  days.value.filter((item) => item.day.startsWith(selected.value)),
);
// 首末记录日之间没有记录的日期按 0 补齐，横轴保持按日连续
const chartDays = computed(() => {
  const list = monthDays.value;
  if (!list.length) return [];
  const byDay = new Map(list.map((item) => [item.day, item]));
  const first = Number(list[0].day.slice(8));
  const last = Number(list.at(-1).day.slice(8));
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const day = `${selected.value}-${String(first + i).padStart(2, "0")}`;
    return byDay.get(day) || { day, expense: 0, income: 0 };
  });
});
const peakDay = computed(() =>
  monthDays.value.reduce(
    (top, item) => (!top || item.expense > top.expense ? item : top),
    null,
  ),
);
const dailyChart = computed(() =>
  lineChart(
    chartDays.value.map((item) => item.day.slice(5)),
    [
      {
        name: "支出",
        color: "#f26b6b",
        values: chartDays.value.map((item) => item.expense),
      },
      {
        name: "收入",
        color: "#4cc38a",
        values: chartDays.value.map((item) => item.income),
      },
    ],
  ),
);

const RADIUS = 52;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const slices = computed(() => {
  let offset = 0;
  return categories.value.map((item) => {
    const length = item.share * CIRCUMFERENCE;
    const slice = { ...item, length, offset };
    offset += length;
    return slice;
  });
});

const cards = computed(() => {
  const current = bill.value;
  if (!current) return [];
  const balance = current.balance ?? (current.income || 0) - current.expense;
  const list = [
    { label: "总支出", value: money(current.expense), tone: "negative" },
    { label: "总收入", value: money(current.income) },
    {
      label: "结余",
      value: money(balance),
      tone: balance < 0 ? "negative" : "",
    },
    {
      label: "记账日均支出",
      value: money(
        current.dailyExpense ??
          perUnit(current.expense, current.accountingDays),
      ),
    },
  ];
  if (peakDay.value?.expense > 0) {
    list.push({
      label: "单日最高支出",
      value: money(peakDay.value.expense),
      hint: peakDay.value.day.slice(5),
    });
  }
  if (current.maxExpense != null) {
    list.push({ label: "单笔最大支出", value: money(current.maxExpense) });
  }
  list.push(
    {
      label: "笔均支出",
      value: money(perUnit(current.expense, current.totalBills)),
    },
    {
      label: "账单数",
      value: current.totalBills == null ? "—" : `${current.totalBills} 笔`,
    },
    {
      label: "记账天数",
      value:
        current.accountingDays == null ? "—" : `${current.accountingDays} 天`,
    },
  );
  if (current.netAssetsIncreased != null) {
    list.push({
      label: "净资产增加",
      value: money(current.netAssetsIncreased),
    });
  }
  return list;
});

const extraCards = computed(() =>
  EXTRA_FIELDS.filter(([key]) => bill.value?.[key] != null).map(
    ([key, label]) => ({ label, value: money(bill.value[key]) }),
  ),
);

const insights = computed(() => {
  const current = bill.value;
  const list = categories.value;
  if (!current || !list.length) return [];
  const top = list[0];
  const mostFrequent = [...list].sort((a, b) => b.count - a.count)[0];
  const lines = [
    `${top.name}是最大支出类别，共 ${money(top.amount)}，占 ${percent(top.share)}，${top.count} 笔，笔均 ${money(top.average)}。`,
  ];
  if (current.maxExpense != null && current.expense > 0) {
    lines.push(
      `单笔最大支出 ${money(current.maxExpense)}，占本月总支出的 ${percent(current.maxExpense / current.expense)}。`,
    );
  }
  if (peakDay.value?.expense > 0 && current.expense > 0) {
    lines.push(
      `${peakDay.value.day.slice(5)} 单日支出最高，共 ${money(peakDay.value.expense)}，占本月总支出的 ${percent(peakDay.value.expense / current.expense)}。`,
    );
  }
  const changed = list.filter((item) => item.change);
  if (changed.length) {
    const up = changed.reduce((a, b) => (b.change > a.change ? b : a));
    const down = changed.reduce((a, b) => (b.change < a.change ? b : a));
    const parts = [];
    if (up.change > 0)
      parts.push(`增加最多的是${up.name}（${signedMoney(up.change)}）`);
    if (down.change < 0)
      parts.push(`减少最多的是${down.name}（${signedMoney(down.change)}）`);
    if (parts.length) lines.push(`与上月相比，${parts.join("，")}。`);
  }
  const extras = EXTRA_FIELDS.filter(([key]) => current[key] > 0).map(
    ([key, label]) => `${label} ${money(current[key])}`,
  );
  if (extras.length) lines.push(`本月另有${extras.join("、")}。`);
  if (mostFrequent.count && mostFrequent.name !== top.name) {
    lines.push(
      `${mostFrequent.name}笔数最多（${mostFrequent.count} 笔），但金额仅 ${money(mostFrequent.amount)}，笔均 ${money(mostFrequent.average)}，属于小额高频支出。`,
    );
  }
  if (current.income != null) {
    lines.push(
      current.income > 0
        ? `支出/收入比为 ${percent(current.expense / current.income)}。`
        : "本月没有收入记录，支出/收入比超过 100%。",
    );
  }
  if (current.accountingDays && current.totalBills) {
    lines.push(
      `共 ${current.accountingDays} 个记账日、${current.totalBills} 笔账单，平均每个记账日 ${(current.totalBills / current.accountingDays).toFixed(1)} 笔。`,
    );
  }
  const index = bills.value.findIndex((item) => item.month === current.month);
  const previous = bills.value[index + 1];
  if (previous && previous.expense > 0) {
    const change = (current.expense - previous.expense) / previous.expense;
    lines.push(
      `较 ${previous.month} 的支出 ${money(previous.expense)}，${change >= 0 ? "增加" : "减少"} ${percent(Math.abs(change))}。`,
    );
  }
  return lines;
});
</script>

<template>
  <section
    class="bill-view"
    :class="{ dragging }"
    @dragover.prevent="dragging = true"
    @dragleave.self="dragging = false"
    @drop.prevent="onDrop"
  >
    <input
      ref="fileInput"
      type="file"
      accept="image/*"
      multiple
      hidden
      @change="onPick"
    />
    <input
      ref="excelInput"
      type="file"
      accept=".xlsx"
      hidden
      @change="onPick"
    />

    <div class="bill-heading">
      <h2>账单分析</h2>
      <select
        v-if="bills.length"
        v-model="selected"
        class="bill-month"
        aria-label="选择月份"
      >
        <option v-for="item in bills" :key="item.month" :value="item.month">
          {{ item.month }}
        </option>
      </select>
      <span>数据来自上传的 ICOST 账单报告截图（支持卡片版与长图版）</span>
      <div class="bill-actions">
        <button
          class="bill-button primary"
          :disabled="uploading"
          @click="fileInput.click()"
        >
          {{ uploading ? "处理中…" : "上传账单图片" }}
        </button>
        <button
          class="bill-button"
          :disabled="uploading"
          @click="excelInput.click()"
        >
          导入 Excel
        </button>
        <button
          class="bill-button"
          :disabled="uploading || !bills.length"
          @click="exportExcel"
        >
          导出 Excel
        </button>
        <button
          v-if="bill"
          class="bill-button"
          :disabled="uploading"
          @click="removeCurrent"
        >
          删除本月
        </button>
      </div>
    </div>

    <p v-if="error" class="bill-message error" role="alert">{{ error }}</p>
    <p v-if="notice" class="bill-message ok">{{ notice }}</p>
    <p v-for="text in warnings" :key="text" class="bill-message warn">
      {{ text }}
    </p>

    <div v-if="loading" class="bill-empty">正在读取账单…</div>

    <button
      v-else-if="!bill"
      class="bill-empty bill-drop"
      :disabled="uploading"
      @click="fileInput.click()"
    >
      <strong>{{ uploading ? "识别中，请稍候…" : "上传账单报告截图" }}</strong>
      <span>点击选择或把图片拖到这里，将自动识别并生成分析</span>
    </button>

    <template v-else>
      <div class="bill-cards">
        <div v-for="card in cards" :key="card.label" class="bill-card">
          <span
            >{{ card.label
            }}<em v-if="card.hint" class="bill-card-hint">{{
              card.hint
            }}</em></span
          >
          <strong :class="card.tone">{{ card.value }}</strong>
        </div>
      </div>
      <div v-if="extraCards.length" class="bill-cards minor">
        <div v-for="card in extraCards" :key="card.label" class="bill-card">
          <span>{{ card.label }}</span>
          <strong>{{ card.value }}</strong>
        </div>
      </div>

      <div class="bill-grid">
        <div class="bill-panel">
          <h3>支出构成</h3>
          <div class="bill-donut-wrap">
            <svg
              viewBox="0 0 140 140"
              class="bill-donut"
              role="img"
              aria-label="支出类别占比"
            >
              <circle cx="70" cy="70" :r="RADIUS" class="donut-track" />
              <circle
                v-for="slice in slices"
                :key="slice.name"
                cx="70"
                cy="70"
                :r="RADIUS"
                class="donut-slice"
                :stroke="slice.color"
                :stroke-dasharray="`${slice.length} ${CIRCUMFERENCE - slice.length}`"
                :stroke-dashoffset="-slice.offset"
              />
              <text x="70" y="66" class="donut-label">总支出</text>
              <text x="70" y="84" class="donut-value">
                {{ money(bill.expense) }}
              </text>
            </svg>
            <ul class="bill-legend">
              <li v-for="item in categories" :key="item.name">
                <i :style="{ background: item.color }"></i>
                <span>{{ item.name }}</span>
                <b>{{ percent(item.share) }}</b>
              </li>
            </ul>
          </div>
        </div>

        <div class="bill-panel">
          <h3>类别明细</h3>
          <div class="bill-rows">
            <div v-for="item in categories" :key="item.name" class="bill-row">
              <div class="bill-row-head">
                <span
                  ><i :style="{ background: item.color }"></i
                  >{{ item.name }}</span
                >
                <strong>{{ money(item.amount) }}</strong>
              </div>
              <div class="bill-bar">
                <span
                  :style="{
                    width: `${item.share * 100}%`,
                    background: item.color,
                  }"
                ></span>
              </div>
              <div class="bill-row-foot">
                <span
                  >{{ percent(item.share)
                  }}<em
                    v-if="item.change != null"
                    class="bill-change"
                    :class="
                      item.change > 0 ? 'up' : item.change < 0 ? 'down' : ''
                    "
                    >较上月 {{ signedMoney(item.change) }}</em
                  ></span
                >
                <span
                  >{{ item.count }} 笔 · 笔均 {{ money(item.average) }}</span
                >
              </div>
            </div>
          </div>
        </div>

        <div class="bill-panel bill-insights">
          <h3>花费分析</h3>
          <ul>
            <li v-for="line in insights" :key="line">{{ line }}</li>
          </ul>
          <p v-if="hasDerivedOther" class="bill-note">
            “其他”为总支出和账单数减去截图中已列出类别后的差额，截图未单独列出。
          </p>
        </div>

        <div
          v-for="panel in [
            {
              key: 'trend',
              title: '每月收支趋势',
              chart: trendChart,
              hint: bills.length < 2 ? '至少有两个月的账单后显示趋势。' : '',
            },
            {
              key: 'daily',
              title: `${bill.month} 每日收支`,
              chart: dailyChart,
              hint: monthDays.length
                ? ''
                : '本月暂无每日数据：上传含 Monthly Summary 每日汇总表的 ICOST 长图版账单会自动识别；也可在导出的 Excel【每日明细】表逐日填写日期、支出、收入后“导入 Excel”。',
            },
          ]"
          :key="panel.key"
          class="bill-panel"
        >
          <h3>{{ panel.title }}</h3>
          <p v-if="panel.hint" class="bill-note">{{ panel.hint }}</p>
          <template v-else>
            <div class="bill-chart-wrap">
              <svg
                :viewBox="`0 0 ${CHART.width} ${CHART.height}`"
                class="bill-chart"
                role="img"
                :aria-label="panel.title"
                @mousemove="onChartMove($event, panel.key, panel.chart)"
                @mouseleave="onChartLeave(panel.key)"
              >
                <g v-for="tick in panel.chart.ticks" :key="tick.label">
                  <line
                    :x1="CHART.left"
                    :x2="CHART.width - CHART.right"
                    :y1="tick.y"
                    :y2="tick.y"
                    class="bill-chart-grid"
                  />
                  <text
                    :x="CHART.left - 6"
                    :y="tick.y + 3"
                    text-anchor="end"
                    class="bill-chart-axis"
                  >
                    {{ tick.label }}
                  </text>
                </g>
                <text
                  v-for="label in panel.chart.labels"
                  :key="label.label"
                  :x="label.x"
                  :y="CHART.height - 6"
                  text-anchor="middle"
                  class="bill-chart-axis"
                >
                  {{ label.label }}
                </text>
                <line
                  v-if="tooltipData(panel.key, panel.chart)"
                  :x1="panel.chart.xs[hover[panel.key]]"
                  :x2="panel.chart.xs[hover[panel.key]]"
                  :y1="CHART.top"
                  :y2="CHART.height - CHART.bottom"
                  class="bill-chart-crosshair"
                />
                <g v-for="line in panel.chart.lines" :key="line.name">
                  <polyline
                    :points="line.points"
                    fill="none"
                    :stroke="line.color"
                    stroke-width="2"
                    stroke-linejoin="round"
                  />
                  <circle
                    v-for="(dot, index) in line.dots"
                    :key="index"
                    :cx="dot.x"
                    :cy="dot.y"
                    :r="hover[panel.key] === index ? 4.5 : 2.5"
                    :fill="line.color"
                    :stroke="
                      hover[panel.key] === index ? 'var(--surface)' : 'none'
                    "
                    :stroke-width="hover[panel.key] === index ? 1.5 : 0"
                  >
                    <title>{{ line.name }} {{ money(dot.value) }}</title>
                  </circle>
                </g>
              </svg>
              <div
                v-if="tooltipData(panel.key, panel.chart)"
                class="bill-chart-tooltip"
                :class="{ left: tooltipData(panel.key, panel.chart).flip }"
                :style="{
                  left: `${tooltipData(panel.key, panel.chart).leftPct}%`,
                  top: `${tooltipData(panel.key, panel.chart).topPct}%`,
                }"
              >
                <div class="bill-chart-tooltip-title">
                  {{ tooltipData(panel.key, panel.chart).label }}
                </div>
                <div
                  v-for="item in tooltipData(panel.key, panel.chart).items"
                  :key="item.name"
                  class="bill-chart-tooltip-row"
                >
                  <span
                    ><i :style="{ background: item.color }"></i
                    >{{ item.name }}</span
                  >
                  <strong>{{ money(item.value) }}</strong>
                </div>
              </div>
            </div>
            <ul class="bill-legend bill-chart-legend">
              <li v-for="line in panel.chart.lines" :key="line.name">
                <i :style="{ background: line.color }"></i>
                <span>{{ line.name }}</span>
              </li>
            </ul>
          </template>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.bill-view {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 24px 28px;
  background: var(--bg);
  color: var(--text);
  outline: 2px dashed transparent;
  outline-offset: -8px;
  transition: outline-color 0.15s;
}
.bill-view.dragging {
  outline-color: var(--accent);
}
.bill-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 14px;
}
.bill-heading h2 {
  font-size: 15px;
  font-weight: 600;
  margin: 0;
}
.bill-heading > span {
  color: var(--muted);
  font-size: 11px;
}
.bill-month {
  padding: 4px 8px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  font-size: 12px;
}
.bill-actions {
  margin-left: auto;
  display: flex;
  gap: 8px;
}
.bill-button {
  padding: 5px 12px;
  font-size: 11px;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 4px;
  cursor: pointer;
}
.bill-button:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.bill-button.primary {
  color: #fff;
  background: var(--accent);
  border-color: var(--accent);
}
.bill-button.primary:hover:not(:disabled) {
  color: #fff;
  opacity: 0.9;
}
.bill-button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.bill-message {
  margin: 0 0 10px;
  padding: 8px 12px;
  font-size: 11px;
  border-radius: 6px;
}
.bill-message.error {
  color: var(--red);
  background: #ef535018;
}
.bill-message.warn {
  color: var(--chart-gold);
  background: color-mix(in srgb, var(--chart-gold) 10%, transparent);
}
.bill-message.ok {
  color: var(--green);
  background: #26a69a18;
}
.bill-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 60px 20px;
  color: var(--muted);
  font-size: 12px;
}
.bill-drop {
  width: 100%;
  color: var(--text);
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: 8px;
  cursor: pointer;
}
.bill-drop:hover:not(:disabled) {
  border-color: var(--accent);
}
.bill-drop strong {
  font-size: 14px;
}
.bill-drop span {
  color: var(--muted);
}
.bill-cards {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}
.bill-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
}
.bill-card span {
  color: var(--muted);
  font-size: 11px;
}
.bill-card strong {
  font-size: 18px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.bill-card strong.negative {
  color: var(--red);
}
.bill-card-hint {
  margin-left: 6px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
}
.bill-cards.minor {
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 8px;
}
.bill-cards.minor .bill-card {
  gap: 4px;
  padding: 8px 12px;
}
.bill-cards.minor .bill-card strong {
  font-size: 13px;
}
.bill-change {
  margin-left: 8px;
  font-style: normal;
  font-variant-numeric: tabular-nums;
}
.bill-change.up {
  color: var(--red);
}
.bill-change.down {
  color: var(--green);
}
.bill-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr);
  gap: 12px;
}
.bill-panel {
  padding: 14px 16px 16px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  min-width: 0;
}
.bill-panel h3 {
  margin: 0 0 12px;
  font-size: 12px;
  font-weight: 600;
}
.bill-insights {
  grid-column: 1 / -1;
}
.bill-chart-wrap {
  position: relative;
}
.bill-chart {
  width: 100%;
  height: auto;
  display: block;
  cursor: crosshair;
}
.bill-chart-grid {
  stroke: var(--border);
  stroke-width: 1;
}
.bill-chart-crosshair {
  stroke: var(--muted);
  stroke-width: 1;
  stroke-dasharray: 3 3;
  opacity: 0.7;
  pointer-events: none;
}
.bill-chart-axis {
  fill: var(--muted);
  font-size: 10px;
}
.bill-chart-tooltip {
  position: absolute;
  z-index: 10;
  min-width: 132px;
  padding: 6px 10px;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 6px 18px #0004;
  pointer-events: none;
  transform: translate(10px, -50%);
  font-size: 11px;
  line-height: 1.45;
  white-space: nowrap;
}
.bill-chart-tooltip.left {
  transform: translate(calc(-100% - 10px), -50%);
}
.bill-chart-tooltip-title {
  margin-bottom: 4px;
  color: var(--muted);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.bill-chart-tooltip-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.bill-chart-tooltip-row span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bill-chart-tooltip-row i {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  display: inline-block;
}
.bill-chart-tooltip-row strong {
  font-variant-numeric: tabular-nums;
}
.bill-legend.bill-chart-legend {
  display: flex;
  gap: 16px;
  margin-top: 6px;
}
.bill-insights ul {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 8px;
  font-size: 12px;
  line-height: 1.6;
}
.bill-note {
  margin: 12px 0 0;
  color: var(--muted);
  font-size: 10px;
}
.bill-donut-wrap {
  display: flex;
  align-items: center;
  gap: 24px;
  flex-wrap: wrap;
}
.bill-donut {
  width: 180px;
  height: 180px;
  transform: rotate(-90deg);
  flex: none;
}
.donut-track {
  fill: none;
  stroke: var(--hover);
  stroke-width: 18;
}
.donut-slice {
  fill: none;
  stroke-width: 18;
}
.donut-label,
.donut-value {
  transform: rotate(90deg);
  transform-origin: 70px 70px;
  text-anchor: middle;
  fill: var(--text);
}
.donut-label {
  font-size: 8px;
  fill: var(--muted);
}
.donut-value {
  font-size: 11px;
  font-weight: 600;
}
.bill-legend {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 10px;
  font-size: 12px;
}
.bill-legend li {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bill-legend i,
.bill-row-head i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  display: inline-block;
}
.bill-legend b {
  margin-left: 12px;
  font-variant-numeric: tabular-nums;
}
.bill-rows {
  display: grid;
  gap: 16px;
}
.bill-row-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
}
.bill-row-head span {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bill-row-head strong {
  font-variant-numeric: tabular-nums;
}
.bill-bar {
  height: 8px;
  margin: 8px 0 6px;
  border-radius: 4px;
  background: var(--hover);
  overflow: hidden;
}
.bill-bar span {
  display: block;
  height: 100%;
  border-radius: 4px;
}
.bill-row-foot {
  display: flex;
  justify-content: space-between;
  color: var(--muted);
  font-size: 10px;
}
@media (max-width: 900px) {
  .bill-grid {
    grid-template-columns: 1fr;
  }
  .bill-view {
    padding: 14px 12px 24px;
  }
}
</style>
