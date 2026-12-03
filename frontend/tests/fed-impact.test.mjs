import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  FED_ASSETS,
  FED_PERIODS,
  buildFedDualSeries,
  formatTargetRange,
  shiftMonthsISO,
  shiftYearsISO,
} from "../src/fedImpact.js";

test("buildFedDualSeries aligns asset prices and Fed rates across selected year windows", () => {
  const prices = [
    { date: "2020-12-01", close: 12000 },
    { date: "2023-12-01", close: 16000 },
    { date: "2025-12-01", close: 21000 },
    { date: "2026-11-27", close: 26726.39 },
  ];
  const rates = [
    { date: "2020-11-30", value: 0.25, lower: 0.0, upper: 0.25, effective: 0.09 },
    { date: "2023-07-26", value: 5.5, lower: 5.25, upper: 5.5, effective: 5.33 },
    { date: "2025-12-10", value: 3.75, lower: 3.5, upper: 3.75, effective: 3.64 },
    { date: "2026-09-16", value: 4.0, lower: 3.75, upper: 4.0, effective: 3.88 },
    { date: "2026-12-02", value: 4.0, lower: 3.75, upper: 4.0, effective: null },
  ];

  const threeYear = buildFedDualSeries(prices, rates, 3);
  assert.deepEqual(
    threeYear.priceData.map((item) => item.time),
    ["2023-12-01", "2025-12-01", "2026-11-27"],
  );
  assert.deepEqual(
    threeYear.rateData.map((item) => item.value),
    [5.5, 5.5, 4.0],
  );
  assert.equal(threeYear.summary.startDate, "2023-12-01");
  assert.equal(threeYear.summary.endDate, "2026-11-27");
  assert.equal(threeYear.summary.rateChangeBp, -150);
  assert.equal(threeYear.summary.currentRate.value, 4.0);

  const tenYear = buildFedDualSeries(prices, rates, 10);
  assert.equal(tenYear.rateData[0].value, 0.25);
  assert.equal(tenYear.summary.rateChangeBp, 375);

  const threeMonth = buildFedDualSeries(
    prices,
    rates,
    FED_PERIODS.find((item) => item.key === "3m"),
  );
  assert.deepEqual(
    threeMonth.priceData.map((item) => item.time),
    ["2026-11-27"],
  );
  assert.equal(threeMonth.rateData[0].value, 4.0);
});

test("buildFedDualSeries preserves zero target rates, early gaps, and post-close rate changes", () => {
  const prices = [
    { date: "2008-12-10", close: 1200 },
    { date: "2008-12-17", close: 1210 },
  ];
  const rates = [
    { date: "2008-12-16", value: 0, lower: 0, upper: 0 },
    { date: "2008-12-20", value: 0.25, lower: 0, upper: 0.25 },
  ];

  const dual = buildFedDualSeries(prices, rates, 5);
  assert.equal("value" in dual.rateData[0], false);
  assert.equal(dual.rateData[1].value, 0);
  assert.equal(dual.rateData[2].time, "2008-12-20");
  assert.equal(dual.rateData[2].value, 0.25);
  assert.equal("value" in dual.priceData[2], false);
});

test("formatTargetRange, shiftYearsISO and shiftMonthsISO handle single rates, target ranges and month ends", () => {
  assert.equal(formatTargetRange({ value: 5.25, lower: 5.25, upper: 5.25 }), "5.25%");
  assert.equal(formatTargetRange({ value: 4.0, lower: 3.75, upper: 4.0 }), "3.75%–4.00%");
  assert.equal(formatTargetRange(null), "—");
  assert.equal(shiftYearsISO("2024-02-29", 1), "2023-03-01");
  assert.equal(shiftMonthsISO("2024-03-31", 1), "2024-02-29");
  assert.equal(shiftMonthsISO("2024-03-31", 3), "2023-12-31");
  assert.equal(shiftMonthsISO("2026-12-02", 6), "2026-06-02");
});

test("FedImpact component configures time X-axis, left price scale, right step rate scale, and selectors", () => {
  assert.equal(FED_ASSETS[0].symbol, "^NDX");
  assert.deepEqual(
    FED_PERIODS.map((item) => item.key),
    ["1m", "3m", "6m", "1y", "3y", "5y", "10y", "20y"],
  );
  const vue = readFileSync(
    new URL("../src/components/FedImpact.vue", import.meta.url),
    "utf8",
  );
  assert.match(vue, /leftPriceScale:\s*\{\s*visible:\s*true/);
  assert.match(vue, /rightPriceScale:\s*\{\s*visible:\s*true/);
  assert.match(vue, /priceScaleId:\s*"left"/);
  assert.match(vue, /priceScaleId:\s*"right"/);
  assert.match(vue, /lineType:\s*LineType\.WithSteps/);
});
