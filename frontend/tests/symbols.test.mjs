import assert from "node:assert/strict";
import test from "node:test";
import { FEATURED_STOCKS, isValidSymbol, matchesSymbol, SYMBOL_NAMES, tradingViewChartUrl } from "../src/symbols.js";

test("自选股支持按中英文公司名搜索", () => {
  for (const [query, symbol] of [
    ["SpaceX", "SPCX"], ["Anthropic", "ANT"], ["Google", "GOOG"], ["美光", "MU"],
    ["Micron", "MU"], ["SK海力士", "000660.KS"], ["SK hynix", "000660.KS"],
  ]) {
    assert.deepEqual(FEATURED_STOCKS.filter(code => matchesSymbol(code, query)), [symbol]);
  }
});

test("美国三个月短期国债和原13周名称均能找到同一条收益率行情", () => {
  for (const query of ["美国仨个月短期国债", "三个月美债", "美债13周收益率", "irx", "T-Bill"]) {
    assert.equal(matchesSymbol("^IRX", query), true);
    assert.equal(matchesSymbol("^TNX", query), false);
  }
});

test("TradingView links carry the selected instrument and chart interval", () => {
  for (const [symbol, interval, expected] of [
    ["^NDX", "W", "NASDAQ:NDX"], ["AAPL", "M", "AAPL"],
    ["000660.KS", "D", "KRX:000660"], ["CRCL", "W", "NYSE:CRCL"],
    ["GC=F", "D", "COMEX:GC1!"], ["SI=F", "W", "COMEX:SI1!"],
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
