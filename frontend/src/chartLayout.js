// RSI、KDJ、DMI 各占图表底部一个独立区域；同时开启越多，每个区域越窄，给 K 线留出空间
const BAND_BY_COUNT = [0, 0.3, 0.2, 0.15, 0.12];

export const DEFAULT_INDICATOR_PARAMS = {
  ma: [20, 60, 120],
  macd: [12, 26, 9],
  rsi: 14,
  kdj: [9, 3, 3],
  dmi: 14,
};

export const INDICATOR_PARAM_BOUNDS = {
  ma: [
    [1, 500],
    [1, 500],
    [1, 500],
  ],
  macd: [
    [1, 200],
    [2, 300],
    [1, 200],
  ],
  rsi: [2, 200],
  kdj: [
    [2, 200],
    [1, 100],
    [1, 100],
  ],
  dmi: [2, 200],
};

export function clampParam(value, [min, max], fallback) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return fallback;
  const num = Number(trimmed);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

export function normalizeIndicatorParams(raw = {}) {
  return {
    ma: DEFAULT_INDICATOR_PARAMS.ma.map((def, i) =>
      clampParam(raw?.ma?.[i], INDICATOR_PARAM_BOUNDS.ma[i], def),
    ),
    macd: DEFAULT_INDICATOR_PARAMS.macd.map((def, i) =>
      clampParam(raw?.macd?.[i], INDICATOR_PARAM_BOUNDS.macd[i], def),
    ),
    rsi: clampParam(
      raw?.rsi,
      INDICATOR_PARAM_BOUNDS.rsi,
      DEFAULT_INDICATOR_PARAMS.rsi,
    ),
    kdj: DEFAULT_INDICATOR_PARAMS.kdj.map((def, i) =>
      clampParam(raw?.kdj?.[i], INDICATOR_PARAM_BOUNDS.kdj[i], def),
    ),
    dmi: clampParam(
      raw?.dmi,
      INDICATOR_PARAM_BOUNDS.dmi,
      DEFAULT_INDICATOR_PARAMS.dmi,
    ),
  };
}

export function isDefaultIndicatorParams(params) {
  const norm = normalizeIndicatorParams(params);
  return (
    norm.rsi === DEFAULT_INDICATOR_PARAMS.rsi &&
    norm.dmi === DEFAULT_INDICATOR_PARAMS.dmi &&
    norm.ma.every((v, i) => v === DEFAULT_INDICATOR_PARAMS.ma[i]) &&
    norm.macd.every((v, i) => v === DEFAULT_INDICATOR_PARAMS.macd[i]) &&
    norm.kdj.every((v, i) => v === DEFAULT_INDICATOR_PARAMS.kdj[i])
  );
}

export function computeMacd(bars, [fast = 12, slow = 26, signal = 9] = []) {
  if (!Array.isArray(bars) || bars.length < Math.max(fast, slow) + signal)
    return null;
  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSignal = 2 / (signal + 1);
  let eFast = 0;
  let eSlow = 0;
  let dea = 0;
  const dif = [];
  const deaLine = [];
  const hist = [];
  bars.forEach((bar, index) => {
    eFast = index === 0 ? bar.close : bar.close * kFast + eFast * (1 - kFast);
    eSlow = index === 0 ? bar.close : bar.close * kSlow + eSlow * (1 - kSlow);
    const value = eFast - eSlow;
    dea = index === 0 ? value : value * kSignal + dea * (1 - kSignal);
    dif.push(value);
    deaLine.push(dea);
    hist.push((value - dea) * 2);
  });
  return { dif, dea: deaLine, hist };
}

const enabledCount = (flags) => flags.filter(Boolean).length;

export function oscillatorBand(...flags) {
  return BAND_BY_COUNT[enabledCount(flags)] || 0.3;
}

export function oscillatorHeight(...flags) {
  return enabledCount(flags) * oscillatorBand(...flags);
}

// 成交量、MACD 图例随底部指标区上移；base 为未开启指标区时的 bottom 百分比
export function legendOffset(base, ...flags) {
  const height = oscillatorHeight(...flags);
  return height ? { bottom: `${base + Math.round(height * 100)}%` } : undefined;
}
