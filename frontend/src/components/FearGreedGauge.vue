<script setup>
import { computed } from "vue";

const props = defineProps({
  title: { type: String, default: "贪婪恐慌" },
  data: { type: Object, default: null },
  loading: { type: Boolean, default: false },
  hint: { type: String, default: "" },
});

const CX = 100;
const CY = 94;
const RADIUS = 72;

const SEGMENTS = [
  { key: "extreme fear", from: 0, to: 25, color: "#d9534f" },
  { key: "fear", from: 25, to: 45, color: "#e68a3e" },
  { key: "neutral", from: 45, to: 55, color: "#d4a72c" },
  { key: "greed", from: 55, to: 75, color: "#52b788" },
  { key: "extreme greed", from: 75, to: 100, color: "#26a69a" },
];

const TICKS = [0, 25, 50, 75, 100];

function polar(score, radius = RADIUS) {
  const clamped = Math.min(100, Math.max(0, score));
  const rad = Math.PI * (1 - clamped / 100);
  return {
    x: CX + radius * Math.cos(rad),
    y: CY - radius * Math.sin(rad),
  };
}

function arcPath(from, to) {
  // 段间留出极小视觉间隙
  const pad = 0.7;
  const start = polar(from === 0 ? from : from + pad);
  const end = polar(to === 100 ? to : to - pad);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${RADIUS} ${RADIUS} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const score = computed(() => {
  const value = props.data?.score;
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null;
});

const displayScore = computed(() =>
  score.value === null ? "—" : Math.round(score.value),
);

const activeKey = computed(() => {
  if (score.value === null) return "";
  if (score.value < 25) return "extreme fear";
  if (score.value < 45) return "fear";
  if (score.value <= 55) return "neutral";
  if (score.value <= 75) return "greed";
  return "extreme greed";
});

const activeColor = computed(
  () => SEGMENTS.find((s) => s.key === activeKey.value)?.color || "var(--muted)",
);

// 指针初始朝上（50），对应旋转角度 -90deg ~ +90deg
const needleAngle = computed(() =>
  score.value === null ? 0 : (score.value / 100) * 180 - 90,
);

const delta = computed(() => {
  const prev = props.data?.previous_close;
  if (score.value === null || !Number.isFinite(prev)) return null;
  return score.value - prev;
});

const segments = computed(() =>
  SEGMENTS.map((seg) => ({
    ...seg,
    d: arcPath(seg.from, seg.to),
    active: seg.key === activeKey.value,
  })),
);

const tickLines = computed(() =>
  TICKS.map((value) => {
    const inner = polar(value, RADIUS - 11);
    const outer = polar(value, RADIUS - 6);
    return {
      value,
      x1: inner.x.toFixed(2),
      y1: inner.y.toFixed(2),
      x2: outer.x.toFixed(2),
      y2: outer.y.toFixed(2),
    };
  }),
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
      <span class="fg-gauge-title">{{ title }}</span>
      <span v-if="data?.source" class="fg-gauge-source">{{
        data.source === "CNN Fear & Greed" ? "CNN" : data.source
      }}</span>
    </div>

    <svg class="fg-gauge-svg" viewBox="0 0 200 112" aria-hidden="true">
      <path
        v-for="seg in segments"
        :key="seg.key"
        :d="seg.d"
        fill="none"
        :stroke="seg.color"
        :stroke-width="seg.active ? 13 : 10"
        :stroke-opacity="score === null ? 0.35 : seg.active ? 1 : 0.36"
        stroke-linecap="butt"
      />

      <line
        v-for="tick in tickLines"
        :key="tick.value"
        :x1="tick.x1"
        :y1="tick.y1"
        :x2="tick.x2"
        :y2="tick.y2"
        class="fg-gauge-tick"
      />

      <text x="16" y="106" class="fg-gauge-scale">0</text>
      <text x="100" y="14" text-anchor="middle" class="fg-gauge-scale">50</text>
      <text x="184" y="106" text-anchor="end" class="fg-gauge-scale">100</text>

      <g
        v-if="score !== null"
        class="fg-gauge-needle"
        :style="{ transform: `rotate(${needleAngle}deg)` }"
      >
        <polygon points="100,32 96.8,94 103.2,94" fill="var(--text)" />
        <circle cx="100" cy="94" r="5.5" fill="var(--text)" />
        <circle cx="100" cy="94" r="2.4" fill="var(--surface)" />
      </g>
      <g v-else>
        <circle cx="100" cy="94" r="4.5" fill="var(--border)" />
      </g>
    </svg>

    <div class="fg-gauge-readout">
      <strong class="fg-gauge-score" :style="{ color: activeColor }">{{
        displayScore
      }}</strong>
      <span
        v-if="data"
        class="fg-gauge-label"
        :style="{ color: activeColor, borderColor: activeColor }"
        >{{ data.label }}</span
      >
      <span v-else class="fg-gauge-status">{{
        loading ? "加载中…" : "暂无数据"
      }}</span>
    </div>

    <div v-if="data && delta !== null" class="fg-gauge-foot">
      <span>前值 {{ Math.round(data.previous_close) }}</span>
      <span :class="delta >= 0 ? 'positive' : 'negative'"
        >较前 {{ delta >= 0 ? "+" : "" }}{{ delta.toFixed(1) }}</span
      >
    </div>
  </div>
</template>
