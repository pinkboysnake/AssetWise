<script setup>
import { computed, onMounted, ref } from "vue";
import {
  deleteBill,
  exportBillsExcel,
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
];

const bills = ref([]);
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
const perUnit = (total, unit) => (unit ? total / unit : null);

const bill = computed(
  () => bills.value.find((item) => item.month === selected.value) || null,
);

async function loadBills(preferred) {
  try {
    const result = await fetchBills();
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
  let last = "";
  try {
    for (const file of files) {
      try {
        const isExcel = /\.xlsx$/i.test(file.name);
        const result = isExcel
          ? await importBillsExcel(file)
          : await uploadBill(file);
        last = isExcel ? result.months.at(-1) : result.data.month;
        if (isExcel) notice.value = `${file.name}：${result.message}`;
        warnings.value.push(
          ...result.warnings.map((text) => `${file.name}：${text}`),
        );
      } catch (err) {
        error.value = `${file.name}：${err.message}`;
      }
    }
  } finally {
    uploading.value = false;
    if (last) await loadBills(last);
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
  return [
    { label: "总支出", value: money(current.expense), tone: "negative" },
    { label: "总收入", value: money(current.income) },
    { label: "单笔最大支出", value: money(current.maxExpense) },
    {
      label: "笔均支出",
      value: money(perUnit(current.expense, current.totalBills)),
    },
    {
      label: "记账日均支出",
      value: money(perUnit(current.expense, current.accountingDays)),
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
    { label: "净资产增加", value: money(current.netAssetsIncreased) },
  ];
});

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
      <span>数据来自上传的 ICOST 账单报告截图</span>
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
          <span>{{ card.label }}</span>
          <strong :class="card.tone">{{ card.value }}</strong>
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
                <span>{{ percent(item.share) }}</span>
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
  color: #f5a04b;
  background: #f5a04b18;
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
