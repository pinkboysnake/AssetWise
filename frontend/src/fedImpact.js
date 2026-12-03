const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const FED_ASSETS = [
  { symbol: "^NDX", name: "纳斯达克100", short: "NAS100", unit: "点" },
  { symbol: "^GSPC", name: "标普500", short: "S&P 500", unit: "点" },
  { symbol: "GLD", name: "黄金", short: "GLD", unit: "USD" },
  { symbol: "DX-Y.NYB", name: "美元指数", short: "DXY", unit: "点" },
  { symbol: "BTC-USD", name: "比特币", short: "BTC", unit: "USD" },
];

export const FED_PERIODS = [
  { key: "1m", months: 1, label: "1个月" },
  { key: "3m", months: 3, label: "3个月" },
  { key: "6m", months: 6, label: "6个月" },
  { key: "1y", years: 1, label: "1年" },
  { key: "3y", years: 3, label: "3年" },
  { key: "5y", years: 5, label: "5年" },
  { key: "10y", years: 10, label: "10年" },
  { key: "20y", years: 20, label: "20年" },
];

export function shiftYearsISO(dateStr, years) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

export function shiftMonthsISO(dateStr, months) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const targetDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - months);
  const maxDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(targetDay, maxDay));
  return date.toISOString().slice(0, 10);
}

function resolveCutoff(latestDate, period) {
  if (typeof period === "number") {
    return shiftYearsISO(latestDate, period);
  }
  if (period && Number.isFinite(period.months)) {
    return shiftMonthsISO(latestDate, period.months);
  }
  if (period && Number.isFinite(period.years)) {
    return shiftYearsISO(latestDate, period.years);
  }
  return shiftYearsISO(latestDate, 5);
}

export function formatTargetRange(rate) {
  if (!rate || !Number.isFinite(rate.value)) return "—";
  if (
    Number.isFinite(rate.lower) &&
    Number.isFinite(rate.upper) &&
    Math.abs(rate.upper - rate.lower) > 1e-6
  ) {
    return `${rate.lower.toFixed(2)}%–${rate.upper.toFixed(2)}%`;
  }
  return `${rate.value.toFixed(2)}%`;
}

function cleanPrices(rows) {
  const byDate = new Map();
  for (const row of rows || []) {
    if (row && ISO_DATE.test(row.date) && Number.isFinite(row.close) && row.close > 0) {
      byDate.set(row.date, { date: row.date, close: row.close });
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function cleanRates(rows) {
  const byDate = new Map();
  for (const row of rows || []) {
    if (row && ISO_DATE.test(row.date) && Number.isFinite(row.value)) {
      byDate.set(row.date, {
        date: row.date,
        value: row.value,
        lower: Number.isFinite(row.lower) ? row.lower : row.value,
        upper: Number.isFinite(row.upper) ? row.upper : row.value,
        effective: Number.isFinite(row.effective) ? row.effective : null,
      });
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function buildFedDualSeries(priceRows, rateRows, period = 5) {
  const prices = cleanPrices(priceRows);
  const rates = cleanRates(rateRows);
  if (!prices.length) {
    return { priceData: [], rateData: [], pointMap: new Map(), summary: null };
  }

  const latestPriceDate = prices.at(-1).date;
  const cutoff = resolveCutoff(latestPriceDate, period);
  const windowPrices = prices.filter((row) => row.date >= cutoff);

  const priceData = [];
  const rateData = [];
  const points = [];
  let rateIndex = -1;

  for (const bar of windowPrices) {
    while (rateIndex + 1 < rates.length && rates[rateIndex + 1].date <= bar.date) {
      rateIndex++;
    }
    const matched = rateIndex >= 0 ? rates[rateIndex] : null;
    priceData.push({ time: bar.date, value: bar.close });
    rateData.push(
      matched ? { time: bar.date, value: matched.value } : { time: bar.date },
    );
    points.push({
      date: bar.date,
      price: bar.close,
      rate: matched ? matched.value : null,
      lower: matched ? matched.lower : null,
      upper: matched ? matched.upper : null,
      effective: matched ? matched.effective : null,
    });
  }

  const latestRate = rates.at(-1) || null;
  const lastPoint = points.at(-1) || null;
  if (
    latestRate &&
    lastPoint &&
    latestRate.date > lastPoint.date &&
    latestRate.value !== lastPoint.rate
  ) {
    priceData.push({ time: latestRate.date });
    rateData.push({ time: latestRate.date, value: latestRate.value });
    points.push({
      date: latestRate.date,
      price: null,
      rate: latestRate.value,
      lower: latestRate.lower,
      upper: latestRate.upper,
      effective: latestRate.effective,
    });
  }

  const firstPrice = windowPrices[0];
  const lastPrice = windowPrices.at(-1);
  const firstRatePoint = points.find((item) => Number.isFinite(item.rate));
  const currentRate = latestRate || (firstRatePoint
    ? {
        date: lastPoint.date,
        value: lastPoint.rate,
        lower: lastPoint.lower,
        upper: lastPoint.upper,
        effective: lastPoint.effective,
      }
    : null);

  const summary = {
    startDate: firstPrice.date,
    endDate: lastPrice.date,
    latestPrice: lastPrice.close,
    priceChange:
      firstPrice.close > 0 ? lastPrice.close / firstPrice.close - 1 : null,
    currentRate,
    rateChangeBp:
      firstRatePoint && currentRate
        ? Math.round((currentRate.value - firstRatePoint.rate) * 100)
        : null,
  };

  return {
    priceData,
    rateData,
    pointMap: new Map(points.map((item) => [item.date, item])),
    summary,
  };
}
