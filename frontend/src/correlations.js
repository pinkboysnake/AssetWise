import { linearRegression, sampleCorrelation } from "simple-statistics";

export const GOLD_SYMBOL = "GLD";
export const CORRELATION_ASSETS = [
  { symbol: "^GSPC", label: "标普500", short: "S&P 500", color: "#26a69a" },
  { symbol: "^NDX", label: "纳斯达克100", short: "NAS100", color: "#598aff" },
  { symbol: "BTC-USD", label: "比特币", short: "BTC", color: "#e4ad43" },
  {
    symbol: "^IRX",
    label: "美国3个月国债",
    short: "13周美债",
    measure: "yield-change",
    color: "#df7fa6",
  },
  { symbol: "DX-Y.NYB", label: "美元指数", short: "DXY", color: "#55bdcc" },
];
export const CORRELATION_BASES = [
  { symbol: GOLD_SYMBOL, label: "黄金", short: "GLD", color: "#d3b86a" },
  ...CORRELATION_ASSETS,
];
export const CORRELATION_PERIODS = [
  { months: 1, label: "1个月" },
  { months: 3, label: "3个月" },
  { months: 6, label: "6个月" },
  { months: 12, label: "1年" },
  { months: 36, label: "3年" },
  { months: 60, label: "5年" },
  { months: 120, label: "10年" },
];

export function rankCorrelations(assets, months) {
  const score = (asset) => {
    const value = asset.windows.find(
      (window) => window.months === months,
    )?.coefficient;
    return !asset.error && Number.isFinite(value) ? value : -Infinity;
  };
  return [...assets].sort((left, right) => {
    const leftScore = score(left);
    const rightScore = score(right);
    return leftScore === rightScore ? 0 : rightScore - leftScore;
  });
}

export function correlationStart(months, asOf = new Date()) {
  const date = new Date(asOf);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString().slice(0, 10);
}

function closeByDate(rows, allowNonPositive = false) {
  return new Map(
    rows
      .filter(
        (row) =>
          /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
          Number.isFinite(row.close) &&
          (allowNonPositive || row.close > 0),
      )
      .map((row) => [row.date, row.close]),
  );
}

export function goldCorrelation(
  goldRows,
  assetRows,
  months,
  asOf = new Date(),
  measure = "return",
) {
  return assetCorrelation(goldRows, assetRows, months, asOf, {
    yMeasure: measure,
  });
}

export function correlationMatrix(
  history,
  months,
  asOf = new Date(),
  errors = {},
) {
  const pairs = new Map();
  return CORRELATION_BASES.map((base, baseIndex) => ({
    ...base,
    cells: CORRELATION_BASES.map((asset, assetIndex) => {
      const key = [
        Math.min(baseIndex, assetIndex),
        Math.max(baseIndex, assetIndex),
      ].join(":");
      if (!pairs.has(key)) {
        pairs.set(key, {
          ...assetCorrelation(
            history[base.symbol] || [],
            history[asset.symbol] || [],
            months,
            asOf,
            {
              xMeasure: base.measure,
              yMeasure: asset.measure,
            },
          ),
          error: errors[base.symbol] || errors[asset.symbol] || "",
        });
      }
      return { ...asset, ...pairs.get(key) };
    }),
  }));
}

export function assetCorrelation(
  baseRows,
  assetRows,
  months,
  asOf = new Date(),
  { xMeasure = "return", yMeasure = "return" } = {},
) {
  const start = correlationStart(months, asOf);
  const end = new Date(asOf).toISOString().slice(0, 10);
  const gold = closeByDate(baseRows, xMeasure === "yield-change");
  const asset = closeByDate(assetRows, yMeasure === "yield-change");
  const dates = [...gold.keys()]
    .filter((date) => asset.has(date) && date <= end)
    .sort();
  const points = [];
  for (let index = 1; index < dates.length; index++) {
    const date = dates[index];
    const previous = dates[index - 1];
    if (date < start || Date.parse(date) - Date.parse(previous) > 7 * 86400000)
      continue;
    const x =
      xMeasure === "yield-change"
        ? (gold.get(date) - gold.get(previous)) * 100
        : gold.get(date) / gold.get(previous) - 1;
    const y =
      yMeasure === "yield-change"
        ? (asset.get(date) - asset.get(previous)) * 100
        : asset.get(date) / asset.get(previous) - 1;
    if (Number.isFinite(x) && Number.isFinite(y))
      points.push({ date, previous, x, y });
  }
  const result = {
    points,
    count: points.length,
    coefficient: null,
    regression: null,
    start: points[0]?.previous || null,
    end: points.at(-1)?.date || null,
    reason: "样本不足",
  };
  if (points.length < 3) return result;
  const goldReturns = points.map((point) => point.x);
  const assetReturns = points.map((point) => point.y);
  if (
    goldReturns.every((value) => value === goldReturns[0]) ||
    assetReturns.every((value) => value === assetReturns[0])
  ) {
    return { ...result, reason: "收益率无波动" };
  }
  const coefficient = sampleCorrelation(goldReturns, assetReturns);
  if (!Number.isFinite(coefficient)) return { ...result, reason: "无法计算" };
  return {
    ...result,
    coefficient: Math.max(-1, Math.min(1, coefficient)),
    regression: linearRegression(points.map((point) => [point.x, point.y])),
    reason: "",
  };
}
