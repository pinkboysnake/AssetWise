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
  { symbol: "BZ=F", label: "布伦特原油", short: "BRN1!", color: "#8ba36b" },
];
export const CORRELATION_BASES = [
  { symbol: GOLD_SYMBOL, label: "黄金", short: "GLD", color: "#d3b86a" },
  ...CORRELATION_ASSETS,
];
export const BTC_SYMBOL = "BTC-USD";
// 仅在以比特币为基准时展示的加密货币
export const CRYPTO_CORRELATION_ASSETS = [
  { symbol: "ETH-USD", label: "以太坊", short: "ETH", color: "#7b8cde" },
  { symbol: "SOL-USD", label: "Solana", short: "SOL", color: "#9b6ef3" },
  {
    symbol: "HYPE32196-USD",
    label: "Hyperliquid",
    short: "HYPE",
    color: "#50d2c1",
  },
  { symbol: "PEPE24478-USD", label: "Pepe", short: "PEPE", color: "#4c9a3f" },
  { symbol: "DOGE-USD", label: "狗狗币", short: "DOGE", color: "#c2a633" },
];
const ALL_CORRELATION_ASSETS = [
  ...CORRELATION_BASES,
  ...CRYPTO_CORRELATION_ASSETS,
];
export const CORRELATION_PERIODS = [
  { months: 1, label: "1个月" },
  { months: 3, label: "3个月" },
  { months: 6, label: "6个月" },
  { months: 12, label: "1年" },
  { months: 36, label: "3年" },
  { months: 60, label: "5年" },
  { months: 120, label: "10年" },
  { months: 240, label: "20年" },
];

export function correlationStrength(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 1) return "不可用";
  if (value === 0) return "无线性相关";
  const magnitude = Math.abs(value);
  const direction = value > 0 ? "正相关" : "负相关";
  if (magnitude === 1) return `完全${direction}`;
  if (magnitude >= 0.7) return `强${direction}`;
  if (magnitude >= 0.3) return `中等${direction}`;
  return `弱${direction}`;
}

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
  return createCorrelationAnalysis(history, asOf).matrix(months, errors);
}

export function createCorrelationAnalysis(history, asOf = new Date()) {
  const closes = new Map(
    ALL_CORRELATION_ASSETS.map((asset) => [
      asset.symbol,
      closeByDate(
        history[asset.symbol] || [],
        asset.measure === "yield-change",
      ),
    ]),
  );
  const prepared = new Map();
  const results = new Map();
  const compare = (baseSymbol, assetSymbol, months) => {
    const key = `${baseSymbol}:${assetSymbol}`;
    const windowKey = `${key}:${months}`;
    if (!results.has(windowKey)) {
      if (!prepared.has(key)) {
        prepared.set(
          key,
          correlationPoints(
            closes.get(baseSymbol) || new Map(),
            closes.get(assetSymbol) || new Map(),
            asOf,
            {
              xMeasure: ALL_CORRELATION_ASSETS.find(
                (asset) => asset.symbol === baseSymbol,
              )?.measure,
              yMeasure: ALL_CORRELATION_ASSETS.find(
                (asset) => asset.symbol === assetSymbol,
              )?.measure,
            },
          ),
        );
      }
      const start = correlationStart(months, asOf);
      results.set(
        windowKey,
        correlationResult(
          prepared.get(key).filter((point) => point.date >= start),
        ),
      );
    }
    return results.get(windowKey);
  };
  return {
    compare,
    matrix(months, errors = {}) {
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
              ...compare(base.symbol, asset.symbol, months),
              error: errors[base.symbol] || errors[asset.symbol] || "",
            });
          }
          return { ...asset, ...pairs.get(key) };
        }),
      }));
    },
  };
}

export function assetCorrelation(
  baseRows,
  assetRows,
  months,
  asOf = new Date(),
  { xMeasure = "return", yMeasure = "return" } = {},
) {
  const start = correlationStart(months, asOf);
  const points = correlationPoints(
    closeByDate(baseRows, xMeasure === "yield-change"),
    closeByDate(assetRows, yMeasure === "yield-change"),
    asOf,
    { xMeasure, yMeasure },
  );
  return correlationResult(points.filter((point) => point.date >= start));
}

function correlationPoints(gold, asset, asOf, { xMeasure, yMeasure }) {
  const end = new Date(asOf).toISOString().slice(0, 10);
  const dates = [...gold.keys()]
    .filter((date) => asset.has(date) && date <= end)
    .sort();
  const points = [];
  for (let index = 1; index < dates.length; index++) {
    const date = dates[index];
    const previous = dates[index - 1];
    if (Date.parse(date) - Date.parse(previous) > 7 * 86400000) continue;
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
  return points;
}

export function correlationResult(points, constantReason = "收益率无波动") {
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
    return { ...result, reason: constantReason };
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
