import { correlationResult } from "./correlations.js";

// FOMC statement dates (US Eastern), not the rate implementation dates.
export const rateDecisions = [
  ["2026-09-16", 25, "3.75–4.00"],
  ["2025-12-10", -25, "3.50–3.75"],
  ["2025-10-29", -25, "3.75–4.00"],
  ["2025-09-17", -25, "4.00–4.25"],
  ["2024-12-18", -25, "4.25–4.50"],
  ["2024-11-07", -25, "4.50–4.75"],
  ["2024-09-18", -50, "4.75–5.00"],
  ["2023-07-26", 25, "5.25–5.50"],
  ["2023-05-03", 25, "5.00–5.25"],
  ["2023-03-22", 25, "4.75–5.00"],
  ["2023-02-01", 25, "4.50–4.75"],
  ["2022-12-14", 50, "4.25–4.50"],
  ["2022-11-02", 75, "3.75–4.00"],
  ["2022-09-21", 75, "3.00–3.25"],
  ["2022-07-27", 75, "2.25–2.50"],
  ["2022-06-15", 75, "1.50–1.75"],
  ["2022-05-04", 50, "0.75–1.00"],
  ["2022-03-16", 25, "0.25–0.50"],
].map(([date, bp, range]) => ({ date, bp, range }));

export const impactWindows = [
  { label: "决议前 5 日", from: -6, to: -1 },
  { label: "决议当日", from: -1, to: 0 },
  { label: "决议后 5 日", from: 0, to: 5 },
  { label: "决议后 20 日", from: 0, to: 20 },
];

export function decisionReturns(history, date) {
  const prices = new Map(history.map(row => [row.date, row.close]));
  const dates = [...prices.keys()].sort();
  return returnsAt(prices, dates, date);
}

function returnsAt(prices, dates, date) {
  const index = dates.indexOf(date);
  return impactWindows.map(({ from, to }) => {
    if (index < 0) return null;
    const start = dates[index + from], end = dates[index + to];
    const a = prices.get(start), b = prices.get(end);
    if (![a, b].every(p => Number.isFinite(p) && p > 0)) return null;
    return { start, end, change: b / a - 1 };
  });
}

export function policyCorrelations(history, symbols, cutoff, decisions = rateDecisions) {
  return symbols.map(symbol => {
    const prices = new Map((history[symbol] ?? []).map(row => [row.date, row.close]));
    const dates = [...prices.keys()].sort();
    const windows = impactWindows.map(() => []);
    for (const { date, bp } of decisions) {
      if (date > cutoff) continue;
      returnsAt(prices, dates, date).forEach((value, i) => {
        if (value && value.end <= cutoff)
          windows[i].push({ x: bp, y: value.change });
      });
    }
    return windows.map(points => correlationResult(points, "调息幅度或收益率无变化"));
  });
}

export function eventAssetCorrelations(days, symbols) {
  return symbols.map((_, i) => symbols.map((_, j) => {
    const points = [];
    for (const day of days) {
      const x = day.daily[i], y = day.daily[j];
      if (Number.isFinite(x) && Number.isFinite(y)) points.push({ x, y });
    }
    return correlationResult(points);
  }));
}

export function decisionTrend(history, symbols, date) {
  const prices = symbols.map(symbol =>
    new Map((history[symbol] ?? []).map(row => [row.date, row.close])),
  );
  const calendar = [...new Set(prices.flatMap(map => [...map.keys()]))].sort();
  const index = calendar.indexOf(date);
  if (index < 1) return [];
  const base = prices.map(map => map.get(calendar[index - 1]));
  return calendar.slice(Math.max(0, index - 5), index + 21).map((day, i) => ({
    date: day,
    offset: i - Math.min(index, 5),
    daily: prices.map(map => {
      const prev = map.get(calendar[Math.max(0, index - 5) + i - 1]);
      const close = map.get(day);
      return Number.isFinite(prev) && prev > 0 && Number.isFinite(close) && close > 0
        ? close / prev - 1 : null;
    }),
    changes: prices.map((map, j) => {
      const close = map.get(day);
      return Number.isFinite(base[j]) && base[j] > 0 && Number.isFinite(close) && close > 0
        ? close / base[j] - 1 : null;
    }),
  }));
}
