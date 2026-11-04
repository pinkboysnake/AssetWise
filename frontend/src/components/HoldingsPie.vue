<script setup>
import { computed, ref } from "vue";
import { DEFAULT_THEME, themePalette } from "../theme";

const props = defineProps({
  items: { type: Array, default: () => [] },
  total: { type: Number, default: 0 },
  theme: { type: String, default: DEFAULT_THEME },
});

const textColor = computed(() => themePalette(props.theme).text);
const mutedColor = computed(() => themePalette(props.theme).muted);

const RADIUS = 74;
const CIRC = 2 * Math.PI * RADIUS;
const segments = computed(() => {
  let offset = 0;
  return props.items
    .filter((item) => item.value > 0)
    .map((item) => {
      const length = (item.percent / 100) * CIRC;
      const segment = {
        ...item,
        dasharray: `${Math.max(length - 1, 0.5)} ${CIRC}`,
        dashoffset: -offset,
      };
      offset += length;
      return segment;
    });
});
const centerText = computed(() => {
  if (!props.total) return "0";
  if (props.total >= 1e8) return `${(props.total / 1e8).toFixed(2)} 亿`;
  if (props.total >= 1e4) return `${(props.total / 1e4).toFixed(2)} 万`;
  return props.total.toLocaleString("en-US");
});

const hovered = ref(null);
const tooltipPos = ref({ x: 0, y: 0 });
const canvasRef = ref(null);

function showTooltip(event, segment) {
  hovered.value = segment;
  moveTooltip(event);
}
function moveTooltip(event) {
  const rect = canvasRef.value?.getBoundingClientRect();
  if (!rect) return;
  tooltipPos.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}
function hideTooltip() {
  hovered.value = null;
}
</script>

<template>
  <div class="holdings-pie">
    <div class="pie-canvas" ref="canvasRef" @mouseleave="hideTooltip">
      <svg viewBox="0 0 200 200" role="img" aria-label="持仓金额饼图">
        <circle
          cx="100"
          cy="100"
          :r="RADIUS"
          fill="none"
          stroke="var(--border, #2a2e37)"
          stroke-width="34"
        />
        <circle
          v-for="segment in segments"
          :key="segment.symbol"
          cx="100"
          cy="100"
          :r="RADIUS"
          fill="none"
          :stroke="segment.color"
          stroke-width="34"
          :stroke-dasharray="segment.dasharray"
          :stroke-dashoffset="segment.dashoffset"
          transform="rotate(-90 100 100)"
          @mouseenter="showTooltip($event, segment)"
          @mousemove="moveTooltip"
          @mouseleave="hideTooltip"
        />
        <text
          x="100"
          y="96"
          text-anchor="middle"
          :fill="textColor"
          font-size="17"
          font-weight="600"
          font-family="'IBM Plex Mono', Consolas, monospace"
        >
          {{ centerText }}
        </text>
        <text
          x="100"
          y="113"
          text-anchor="middle"
          :fill="mutedColor"
          font-size="8.5"
          font-family="'IBM Plex Sans', 'Noto Sans SC', sans-serif"
        >
          总持仓金额 · 元（人民币）
        </text>
      </svg>
      <div
        v-if="hovered"
        class="pie-tooltip"
        :style="{ left: `${tooltipPos.x}px`, top: `${tooltipPos.y}px` }"
      >
        <span class="pie-tooltip-name"
          ><i :style="{ background: hovered.color }"></i
          >{{ hovered.name }}</span
        >
        <strong>{{ hovered.percent.toFixed(1) }}%</strong>
      </div>
    </div>
  </div>
</template>

<style scoped>
.holdings-pie {
  width: 100%;
  display: grid;
  place-items: center;
}
.pie-canvas {
  position: relative;
  width: min(100%, 320px);
}
.pie-canvas svg {
  width: 100%;
  height: auto;
  display: block;
}
.pie-canvas circle {
  transition:
    stroke-dasharray 0.45s ease,
    stroke-dashoffset 0.45s ease,
    opacity 0.2s;
}
.pie-canvas circle:hover {
  opacity: 0.82;
}
.pie-tooltip {
  position: absolute;
  transform: translate(-50%, calc(-100% - 12px));
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: var(--surface, #15181f);
  border: 1px solid var(--border, #2a2e37);
  border-radius: 4px;
  box-shadow: 0 4px 24px rgba(0, 0, 0, 0.2);
  white-space: nowrap;
  pointer-events: none;
  z-index: 5;
  font-family: "IBM Plex Sans", "Noto Sans SC", sans-serif;
}
.pie-tooltip-name {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--muted, #7e8796);
}
.pie-tooltip-name i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.pie-tooltip strong {
  font:
    600 12px "IBM Plex Mono",
    Consolas,
    monospace;
  color: var(--text, #d9dee7);
}
</style>
