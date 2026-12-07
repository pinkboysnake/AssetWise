<script setup>
import { computed } from "vue";

const props = defineProps({
  title: { type: String, default: "恐惧和贪婪指数" },
  data: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  hint: { type: String, default: "" },
});

const CX = 100;
const CY = 92;
const RADIUS = 74;

const SEGMENTS = [
  { key: "extreme fear", label: "极度恐慌", from: 0, to: 20, color: "#be123c" },
  { key: "fear", label: "恐慌", from: 20, to: 40, color: "#f43f5e" },
  { key: "neutral", label: "中性", from: 40, to: 60, color: "#eab308" },
  { key: "greed", label: "贪婪", from: 60, to: 80, color: "#22c55e" },
  { key: "extreme greed", label: "极度贪婪", from: 80, to: 100, color: "#15803d" },
];

const HISTORY_PERIODS = [
  { key: "previous_close", label: "1天前" },
  { key: "previous_1_week", label: "一周前" },
  { key: "previous_1_month", label: "一个月前" },
  { key: "previous_1_year", label: "一年前" },
];

function classifyScore(val) {
  if (!Number.isFinite(val)) return null;
  const clamped = Math.min(100, Math.max(0, val));
  let ratingKey = "extreme greed";
  if (clamped < 25) ratingKey = "extreme fear";
  else if (clamped < 45) ratingKey = "fear";
  else if (clamped <= 55) ratingKey = "neutral";
  else if (clamped <= 75) ratingKey = "greed";
  const seg = SEGMENTS.find((s) => s.key === ratingKey);
  return {
    score: Math.round(clamped),
    key: ratingKey,
    label: seg.label,
    color: seg.color,
  };
}

function formatDateSlash(isoDate) {
  if (!isoDate || typeof isoDate !== "string") return "";
  return isoDate.slice(0, 10).replaceAll("-", "/");
}

const history = computed(() =>
  HISTORY_PERIODS.map((period) => ({
    ...period,
    info: classifyScore(props.data?.[period.key]),
  })),
);

const yearlyExtremes = computed(() => {
  const high = props.data?.yearly_high;
  const low = props.data?.yearly_low;
  const items = [];
  if (high && Number.isFinite(high.score)) {
    items.push({
      key: "yearly_high",
      label: "年度最高值",
      date: formatDateSlash(high.date),
      info: classifyScore(high.score),
    });
  }
  if (low && Number.isFinite(low.score)) {
    items.push({
      key: "yearly_low",
      label: "年度最低值",
      date: formatDateSlash(low.date),
      info: classifyScore(low.score),
    });
  }
  return items;
});

function polar(score, radius = RADIUS) {
  const clamped = Math.min(100, Math.max(0, score));
  const rad = Math.PI * (1 - clamped / 100);
  return {
    x: CX + radius * Math.cos(rad),
    y: CY - radius * Math.sin(rad),
  };
}

function arcPath(from, to) {
  const pad = 3.2;
  const start = polar(from === 0 ? 1.5 : from + pad);
  const end = polar(to === 100 ? 98.5 : to - pad);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${RADIUS} ${RADIUS} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const score = computed(() => {
  const value = props.data?.score;
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
});

const displayScore = computed(() =>
  score.value === null ? "—" : Math.round(score.value),
);

const currentInfo = computed(() => classifyScore(score.value));

const displayLabel = computed(
  () => props.data?.label || currentInfo.value?.label || "",
);

const markerPos = computed(() => {
  if (score.value === null) return null;
  const visualPos = Math.min(98.5, Math.max(1.5, score.value));
  const pt = polar(visualPos);
  return { x: pt.x.toFixed(2), y: pt.y.toFixed(2) };
});

const segments = computed(() =>
  SEGMENTS.map((seg) => ({
    ...seg,
    d: arcPath(seg.from, seg.to),
  })),
);
</script>

<template>
  <div
    class="fg-gauge"
    :title="hint"
    role="meter"
    :aria-label="title"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="score === null ? undefined : Math.round(score)"
  >
    <div class="fg-gauge-head">
      <span class="fg-gauge-title">
        {{ title }}
        <span class="fg-info-icon" aria-hidden="true">i</span>
      </span>
      <span v-if="data?.source" class="fg-gauge-source">{{
        data.source === "CNN Fear & Greed" ? "CNN" : data.source
      }}</span>
    </div>

    <div class="fg-gauge-dial">
      <svg class="fg-gauge-svg" viewBox="0 0 200 108" aria-hidden="true">
        <path
          v-for="seg in segments"
          :key="seg.key"
          :d="seg.d"
          fill="none"
          :stroke="seg.color"
          stroke-width="11"
          :stroke-opacity="score === null ? 0.35 : 1"
          stroke-linecap="round"
        />

        <g v-if="markerPos" class="fg-gauge-marker">
          <circle
            :cx="markerPos.x"
            :cy="markerPos.y"
            r="8.5"
            fill="var(--surface)"
          />
          <circle
            :cx="markerPos.x"
            :cy="markerPos.y"
            r="6"
            fill="var(--text)"
          />
        </g>
      </svg>

      <div class="fg-gauge-center">
        <strong class="fg-gauge-score">{{ displayScore }}</strong>
        <span v-if="data && displayLabel" class="fg-gauge-label">{{
          displayLabel
        }}</span>
        <span v-else class="fg-gauge-status">{{
          loading ? "加载中…" : "暂无数据"
        }}</span>
      </div>
    </div>

    <div class="fg-section">
      <div class="fg-section-title">
        <span>历史数据</span>
        <span class="fg-info-icon" aria-hidden="true">i</span>
      </div>
      <dl class="fg-gauge-history" aria-label="历史恐慌指数">
        <div v-for="period in history" :key="period.key" class="fg-history-row">
          <dt>{{ period.label }}</dt>
          <dd v-if="period.info" class="fg-history-val">
            <i
              class="fg-pill"
              :style="{ backgroundColor: period.info.color }"
              aria-hidden="true"
            ></i>
            <span class="fg-val-label">{{ period.info.label }}</span>
            <strong class="fg-val-score">{{ period.info.score }}</strong>
          </dd>
          <dd v-else class="fg-history-empty">—</dd>
        </div>
      </dl>
    </div>

    <div v-if="yearlyExtremes.length" class="fg-section">
      <div class="fg-section-title">
        <span>年度最高与最低值</span>
        <span class="fg-info-icon" aria-hidden="true">i</span>
      </div>
      <dl class="fg-gauge-extremes" aria-label="年度最高与最低值">
        <div
          v-for="item in yearlyExtremes"
          :key="item.key"
          class="fg-history-row"
        >
          <dt>
            {{ item.label }}<span v-if="item.date"> ({{ item.date }})</span>
          </dt>
          <dd v-if="item.info" class="fg-history-val">
            <i
              class="fg-pill"
              :style="{ backgroundColor: item.info.color }"
              aria-hidden="true"
            ></i>
            <span class="fg-val-label">{{ item.info.label }}</span>
            <strong class="fg-val-score">{{ item.info.score }}</strong>
          </dd>
          <dd v-else class="fg-history-empty">—</dd>
        </div>
      </dl>
    </div>
  </div>
</template>
