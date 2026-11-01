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
