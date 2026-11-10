export const number = (value, digits = 2) =>
  Number.isFinite(value)
    ? value.toLocaleString("en-US", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
      })
    : "—";

export const compact = (value) =>
  Number.isFinite(value)
    ? Intl.NumberFormat("en-US", {
        notation: "compact",
        maximumFractionDigits: 2,
      }).format(value)
    : "—";

export const price = (value) => {
  if (!Number.isFinite(value)) return "—";
  if (value >= 1) return number(value, 2);
  if (value >= 0.01) return number(value, 4);
  return number(value, 8);
};

export const signed = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${number(value)}` : "—";

export const signedPct = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${number(value, 2)}%` : "—";

export const percentText = (value) =>
  Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`
    : "—";

export const ticker = (value) =>
  ({ "^NDX": "NDX", "^GSPC": "SPX", "PEPE24478-USD": "PEPEUSDT" })[value] ||
  value;

// 周线归到当周周一、月线归到当月 1 日，与行情聚合的 K 线时间一致
export const barTime = (date, interval) => {
  if (interval !== "W" && interval !== "M") return date;
  const day = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(day.getTime())) return "";
  if (interval === "W")
    day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  else day.setUTCDate(1);
  return day.toISOString().slice(0, 10);
};
