import { mean, standardDeviation } from "simple-statistics";
import { percentileOfSorted } from "./strategies.js";

export function peObservations(earnings, rows) {
  if (!earnings || !rows.length) return [];
  const { kind, values, peHistory } = earnings;
  if (kind === "csi") {
    return rows.flatMap(({ date, close }) => {
      const pe = values[date]?.pe;
      return Number.isFinite(pe) && pe > 0 ? [{ date, price: close, pe }] : [];
    });
  }
  const result = [];
  let i = 0;
  for (const date of Object.keys(peHistory || {}).sort()) {
    const pe = peHistory[date];
    if (!Number.isFinite(pe) || pe <= 0) continue;
    const monthly = kind === "pe";
    const end = monthly ? `${date}-31` : date;
    while (i < rows.length && rows[i].date <= end) i++;
    const row = rows[i - 1];
    if (!row) continue;
    // 财年末可能是休市日，只匹配该日或之前一周内的收盘价。
    if (monthly ? !row.date.startsWith(date) : Date.parse(date) - Date.parse(row.date) > 7 * 86400000)
      continue;
    const point = { date: row.date, price: row.close, pe };
    if (result.at(-1)?.date === row.date) result.pop();
    result.push(point);
  }
  return result;
}

export function riskObservations(points, bonds) {
  if (!bonds) return [];
  const result = [];
  let i = 0;
  for (const point of points) {
    while (i < bonds.series.length && bonds.series[i].date <= point.date) i++;
    const rate = bonds.series[i - 1];
    if (!rate || !Number.isFinite(rate.value) || !(point.pe > 0)) continue;
    if (Date.parse(point.date) - Date.parse(rate.date) > (bonds.monthly ? 45 : 7) * 86400000)
      continue;
    const yieldPct = 100 / point.pe;
    result.push({ ...point, yieldPct, rate: rate.value, rateDate: rate.date, premium: yieldPct - rate.value });
  }
  return result;
}

export function peStatistics(points, risk = false) {
  if (!points.length) return null;
  const field = risk ? "premium" : "pe";
  const sorted = points.map(point => point[field]).sort((a, b) => a - b);
  const current = points.at(-1);
  const average = mean(sorted);
  const deviation = standardDeviation(sorted);
  const ranks = new Map(sorted.map((value, i) => [value, 100 * (i + 1) / sorted.length]));
  return {
    ...current,
    ranks, deviation, rank: ranks.get(current[field]),
    high: percentileOfSorted(sorted, 80),
    median: percentileOfSorted(sorted, 50),
    low: percentileOfSorted(sorted, 20),
    max: sorted.at(-1), min: sorted[0], average,
    upper: average + deviation, lower: average - deviation,
    z: deviation > 0 ? (current[field] - average) / deviation : null,
  };
}
