import assert from "node:assert/strict";
import test from "node:test";
import { isValidSymbol, SYMBOL_NAMES } from "../src/symbols.js";

test("HYPE is available under its Yahoo Finance symbol", () => {
  const symbol = "HYPE32196-USD";
  assert.equal(SYMBOL_NAMES[symbol], "Hyperliquid (HYPE)");
  assert.equal(isValidSymbol(symbol), true);
});
