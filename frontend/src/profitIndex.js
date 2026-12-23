import { shiftMonthsISO } from "./fedImpact.js";

export function profitCursorPoint(points, position) {
  const index = Math.floor(position);
  const start = points[index];
  const end = points[index + 1];
  const fraction = position - index;
  if (!fraction || !end) return start;
  const interpolate = (a, b) => a == null || b == null ? null : a + (b - a) * fraction;
  const timestamp = point => Date.parse(point.date || point.closeDate || `${point.year}-12-31`);
  return {
    date: new Date(interpolate(timestamp(start), timestamp(end))).toISOString().slice(0, 10),
    price: interpolate(start.price, end.price),
    profit: interpolate(start.profit, end.profit),
    interpolated: true,
  };
}

export function profitWindow(history, rows, period) {
  const latest = history.at(-1);
  const length = parseInt(period, 10);
  if (period.endsWith("y")) {
    const byYear = new Map(history.map(point => [point.year, point]));
    const closes = decemberCloses(rows);
    const end = latest?.year ?? new Date().getFullYear() - 1;
    const annual = Array.from({ length: length + 1 }, (_, i) => {
      const year = end - length + i;
      const close = closes.get(year);
      const point = byYear.get(year) ?? { year, price: close?.close ?? null, profit: null };
      return close && point.price != null ? { ...point, closeDate: close.date } : point;
    });
    if (latest || annual.filter(point => point.price != null).length >= 2) return annual;
  }
  if (!rows.length) return [];
  const start = shiftMonthsISO(rows.at(-1).date, period.endsWith("y") ? length * 12 : length);
  return rows.filter(row => row.date >= start).map(row => ({
    date: row.date, price: row.close, profit: latest?.profit ?? null, year: latest?.year,
  }));
}

function decemberCloses(rows) {
  const closes = new Map();
  for (const row of rows) {
    if (row.date.slice(5, 7) !== "12") continue;
    const year = Number(row.date.slice(0, 4));
    if (!closes.has(year) || closes.get(year).date < row.date) closes.set(year, row);
  }
  return closes;
}

export function annualComparison(earnings, rows, currentYear) {
  if (!earnings) return [];
  const closes = decemberCloses(rows);
  const { kind, values } = earnings;
  if (!["income", "pe", "csi"].includes(kind)) return [];
  const years = kind === "income" ? Object.keys(values).map(Number) : [...closes.keys()];
  const points = [];
  let base;
  for (const year of years.sort((a, b) => a - b)) {
    if (year >= currentYear) break;
    const row = closes.get(year);
    let income = values[year];
    if (kind !== "income") {
      const pe = kind === "csi" ? values[row.date]?.pe : values[year];
      if (!Number.isFinite(pe) || pe <= 0 || !Number.isFinite(row.close) || row.close <= 0) continue;
      income = row.close / pe;
    }
    if (!Number.isFinite(income)) continue;
    // 用基期比值等价计算累计增长，跨过零利润年份时也无需除以零。
    if (base === undefined) {
      if (income <= 0) continue;
      base = income;
    }
    points.push({ year, profit: income / base, price: row?.close ?? null });
  }
  return points;
}

export function annualAxis(values) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const raw = (max - min || 1) / 6;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * unit >= raw) * unit;
  const start = Math.floor(min / step) * step;
  return { start, step: start + 6 * step >= max ? step : step * 1.2 };
}
