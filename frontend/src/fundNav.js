// A fund publishes one NAV per valuation date, so each candle spans two NAV observations.
export function fundNavCandles(rows, history = []) {
  if (!rows.length) return [];
  let previous = history.findLast(row => row.date < rows[0].date)?.close;
  return rows.map(row => {
    const close = row.close;
    const open = previous ?? close;
    previous = close;
    return { ...row, open, high: Math.max(open, close), low: Math.min(open, close) };
  });
}
