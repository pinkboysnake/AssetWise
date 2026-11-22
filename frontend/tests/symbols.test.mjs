import assert from "node:assert/strict";
import test from "node:test";
import { isValidSymbol, SYMBOL_NAMES, tradingViewChartUrl } from "../src/symbols.js";

test("TradingView links carry the selected instrument and chart interval", () => {
  for (const [symbol, interval, expected] of [
    ["^NDX", "W", "NASDAQ:NDX"], ["AAPL", "M", "AAPL"],
    ["BTC-USD", "D", "BTCUSD"], ["CL=F", "D", "NYMEX:CL1!"],
  ]) {
    const url = new URL(tradingViewChartUrl(symbol, interval));
    assert.equal(url.origin + url.pathname, "https://www.tradingview.com/chart/");
    assert.equal(url.searchParams.get("symbol"), expected);
    assert.equal(url.searchParams.get("interval"), `1${interval}`);
  }
});

test("HYPE is available under its Yahoo Finance symbol", () => {
  const symbol = "HYPE32196-USD";
  assert.equal(SYMBOL_NAMES[symbol], "Hyperliquid (HYPE)");
  assert.equal(isValidSymbol(symbol), true);
});
