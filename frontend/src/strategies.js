// 扩展策略回测：按收盘价成交，不计手续费与滑点；资金类策略以 1 万元起始，现金不计息
const CAPITAL = 10000;
const DAY_MS = 86400000;
const YIELDS = ["^IRX", "^FVX", "^TNX", "^TYX"];
const BASKET = [
  ["^NDX", "纳指100"],
  ["^GSPC", "标普500"],
  ["^FTSE", "富时100"],
  ["^N225", "日经225"],
  ["^KS11", "KOSPI"],
];
const LABELS = {
  ...Object.fromEntries(BASKET),
  "BTC-USD": "比特币",
  "ETH-USD": "以太坊",
};

export const STRATEGY_GROUPS = [
  "定投类",
  "趋势类",
  "均值回归类",
  "动量与轮动类",
  "仓位管理类",
  "因子类",
];

const isYield = (symbol) => YIELDS.includes(symbol);

export function pairBenchmark(symbol) {
  if (isYield(symbol)) return null;
  if (symbol === "BTC-USD") return "ETH-USD";
  if (symbol.endsWith("-USD")) return "BTC-USD";
  if (symbol === "^GSPC") return "^NDX";
  return symbol.startsWith("^") ? "^GSPC" : "^NDX";
}

export function referenceSymbols(symbol) {
  const codes = [...BASKET.map(([code]) => code), "^IRX"];
  const pair = pairBenchmark(symbol);
  if (pair && !codes.includes(pair)) codes.push(pair);
  return codes;
}

export function cleanRows(list) {
  const unique = new Map();
  for (const row of list || []) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
      [row.open, row.high, row.low, row.close].every(Number.isFinite) &&
      row.close > 0
    )
      unique.set(row.date, row);
  }
  return [...unique.values()].sort((left, right) =>
    left.date.localeCompare(right.date),
  );
}

const pct = (value) =>
  Number.isFinite(value)
    ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)}%`
    : "—";
const money = (value) =>
  value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const yuan = (value) =>
  Number.isFinite(value) ? `${value > 0 ? "+" : ""}${money(value)} 元` : "—";
const tone = (value) => ((value || 0) >= 0 ? "positive" : "negative");
const dayGap = (from, to) =>
  Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
const monthStart = (dates, i) =>
  i > 0 && dates[i].slice(0, 7) !== dates[i - 1].slice(0, 7);
const quarterStart = (dates, i) =>
  monthStart(dates, i) &&
  ["01", "04", "07", "10"].includes(dates[i].slice(5, 7));

const statReturn = (value, label = "策略收益") => ({
  label,
  value: pct(value),
  className: tone(value),
});
const statProfit = (value) => ({
  label: "挣了多少钱",
  value: yuan(value),
  className: tone(value),
});
const statHold = (value) => ({
  label: "同期持有",
  value: pct(value),
  className: tone(value),
});
const statDrawdown = (value) => ({
  label: "最大回撤",
  value: value > 0 ? pct(-value) : "0.00%",
  className: value > 0 ? "negative" : "",
});
const statTrades = (count, wins) => ({
  label: "交易次数 · 胜率",
  value: count ? `${count} 次 · ${Math.round((wins / count) * 100)}%` : "0 次",
});

function sma(values, n) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

function ema(values, n) {
  const k = 2 / (n + 1);
  const out = [];
  for (let i = 0; i < values.length; i++)
    out.push(i ? values[i] * k + out[i - 1] * (1 - k) : values[0]);
  return out;
}

function rollingStd(values, n) {
  return sma(values, n).map((mean, i) => {
    if (mean === null) return null;
    let sum = 0;
    for (let k = i - n + 1; k <= i; k++) sum += (values[k] - mean) ** 2;
    return Math.sqrt(sum / n);
  });
}

function rollingExtreme(values, n, pick) {
  return values.map((_, i) =>
    i < n - 1 ? null : pick(...values.slice(i - n + 1, i + 1)),
  );
}

// Wilder 平滑
function rsi(closes, n = 14) {
  const out = new Array(closes.length).fill(null);
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < closes.length; i++) {
    const change = closes[i] - closes[i - 1];
    const up = Math.max(change, 0);
    const down = Math.max(-change, 0);
    if (i <= n) {
      gain += up / n;
      loss += down / n;
      if (i < n) continue;
    } else {
      gain = (gain * (n - 1) + up) / n;
      loss = (loss * (n - 1) + down) / n;
    }
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

function adx(series, n = 14) {
  const length = series.length;
  const plus = new Array(length).fill(null);
  const minus = new Array(length).fill(null);
  const value = new Array(length).fill(null);
  let range = 0;
  let plusMove = 0;
  let minusMove = 0;
  let dxSum = 0;
  for (let i = 1; i < length; i++) {
    const { high, low } = series[i];
    const prev = series[i - 1];
    const upMove = high - prev.high;
    const downMove = prev.low - low;
    const trueRange = Math.max(
      high - low,
      Math.abs(high - prev.close),
      Math.abs(low - prev.close),
    );
    const p = upMove > downMove && upMove > 0 ? upMove : 0;
    const m = downMove > upMove && downMove > 0 ? downMove : 0;
    if (i <= n) {
      range += trueRange;
      plusMove += p;
      minusMove += m;
      if (i < n) continue;
    } else {
      range += trueRange - range / n;
      plusMove += p - plusMove / n;
      minusMove += m - minusMove / n;
    }
    plus[i] = range ? (100 * plusMove) / range : 0;
    minus[i] = range ? (100 * minusMove) / range : 0;
    const total = plus[i] + minus[i];
    const dx = total ? (100 * Math.abs(plus[i] - minus[i])) / total : 0;
    if (i < 2 * n - 1) dxSum += dx;
    else if (i === 2 * n - 1) value[i] = (dxSum + dx) / n;
    else value[i] = (value[i - 1] * (n - 1) + dx) / n;
  }
  return { plus, minus, value };
}

// 每根 K 线往前 days 个自然日对应的下标，用于加密货币等 7×24 品种
function lagIndex(dates, days) {
  const times = dates.map((date) => Date.parse(date));
  const out = new Array(dates.length).fill(-1);
  let j = -1;
  for (let i = 0; i < dates.length; i++) {
    const target = times[i] - days * DAY_MS;
    while (j + 1 < i && times[j + 1] <= target) j++;
    out[i] = j;
  }
  return out;
}

function align(dates, rows) {
  const out = new Array(dates.length).fill(null);
  let j = 0;
  let last = null;
  for (let i = 0; i < dates.length; i++) {
    while (j < rows.length && rows[j].date <= dates[i]) last = rows[j++].close;
    out[i] = last;
  }
  return out;
}

function runSignals({ series, start }, decide) {
  let cash = CAPITAL;
  let shares = 0;
  let open = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const trades = [];
  const buys = [];
  const sells = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    const want = decide(i, open !== null);
    if (want && !open) {
      shares = cash / close;
      cash = 0;
      open = { date, price: close };
      buys.push({ date, price: close });
    } else if (!want && open) {
      cash = shares * close;
      shares = 0;
      trades.push({ entry: open, exit: { date, price: close } });
      sells.push({ date, price: close });
      open = null;
    }
    const equity = cash + shares * close;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  return {
    equity: cash + shares * series.at(-1).close,
    trades,
    open,
    buys,
    sells,
    maxDrawdown,
  };
}

function timingCard(ctx, { name, tag, group, result }) {
  const last = ctx.series.at(-1);
  const ret = result.equity / CAPITAL - 1;
  const { trades, open } = result;
  const wins = trades.filter(
    (trade) => trade.exit.price > trade.entry.price,
  ).length;
  const all = open ? [...trades, { entry: open, exit: null }] : trades;
  return {
    name,
    tag,
    group,
    return: ret,
    profit: result.equity - CAPITAL,
    buys: result.buys,
    sells: result.sells,
    latest: open
      ? {
          type: "buy",
          text: `持仓中 · ${open.date} 买入 · ${pct(last.close / open.price - 1)}`,
        }
      : trades.length
        ? { type: "sell", text: `空仓 · ${trades.at(-1).exit.date} 卖出` }
        : { type: "hold", text: "所选范围内未触发买入" },
    stats: [
      statReturn(ret),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      statTrades(trades.length, wins),
    ],
    rows: all
      .slice(-6)
      .reverse()
      .map((trade) => {
        const exit = trade.exit || { date: last.date, price: last.close };
        const value = exit.price / trade.entry.price - 1;
        return {
          left: `${trade.entry.date} ~ ${trade.exit ? exit.date : "持有中"}`,
          center: `持有 ${dayGap(trade.entry.date, exit.date)} 天`,
          centerClass: trade.exit ? "" : "positive",
          right: pct(value),
          rightClass: tone(value),
        };
      }),
  };
}

function crossCard(ctx, name, tag, fast, slow) {
  const result = runSignals(ctx, (i, holding) => {
    if (fast[i] === null || slow[i] === null) return false;
    if (holding) return fast[i] >= slow[i];
    return (
      i > 0 &&
      fast[i - 1] !== null &&
      slow[i - 1] !== null &&
      fast[i - 1] <= slow[i - 1] &&
      fast[i] > slow[i]
    );
  });
  return timingCard(ctx, { name, tag, group: "趋势类", result });
}

function turtleCard(ctx) {
  const { series } = ctx;
  const upper = rollingExtreme(
    series.map((row) => row.high),
    20,
    Math.max,
  );
  const lower = rollingExtreme(
    series.map((row) => row.low),
    10,
    Math.min,
  );
  const result = runSignals(ctx, (i, holding) => {
    if (i < 1 || upper[i - 1] === null || lower[i - 1] === null) return false;
    const close = series[i].close;
    return holding ? close >= lower[i - 1] : close > upper[i - 1];
  });
  return timingCard(ctx, {
    name: "海龟突破·20日/10日",
    tag: "收盘突破前20日最高价买入，跌破前10日最低价卖出 · 资金1万元",
    group: "趋势类",
    result,
  });
}

function adxCard(ctx) {
  const { plus, minus, value } = adx(ctx.series);
  const result = runSignals(ctx, (i, holding) => {
    if (value[i] === null) return false;
    return holding ? plus[i] >= minus[i] : value[i] > 25 && plus[i] > minus[i];
  });
  return timingCard(ctx, {
    name: "ADX趋势跟踪",
    tag: "ADX(14)>25 且 +DI>-DI 买入，+DI 跌破 -DI 卖出 · 资金1万元",
    group: "趋势类",
    result,
  });
}

function rsiCard(ctx) {
  const values = rsi(ctx.closes);
  const result = runSignals(ctx, (i, holding) => {
    if (values[i] === null) return false;
    return holding ? values[i] <= 70 : values[i] < 30;
  });
  return timingCard(ctx, {
    name: "RSI超买超卖",
    tag: "RSI(14)<30 买入，>70 卖出 · 资金1万元",
    group: "均值回归类",
    result,
  });
}

function bollingerCard(ctx) {
  const { closes } = ctx;
  const middle = sma(closes, 20);
  const deviation = rollingStd(closes, 20);
  const result = runSignals(ctx, (i, holding) => {
    if (middle[i] === null) return false;
    return holding
      ? closes[i] < middle[i]
      : closes[i] < middle[i] - 2 * deviation[i];
  });
  return timingCard(ctx, {
    name: "布林带回归",
    tag: "收盘跌破下轨(20日, 2σ)买入，回到中轨卖出 · 资金1万元",
    group: "均值回归类",
    result,
  });
}

function pairCard(ctx) {
  const code = pairBenchmark(ctx.symbol);
  const rows = code ? ctx.reference[code] : null;
  if (!rows?.length) return null;
  const { series, start, dates, closes } = ctx;
  const other = align(dates, rows);
  const spread = closes.map((close, i) =>
    other[i] ? Math.log(close / other[i]) : null,
  );
  const zScore = (i) => {
    if (i < 59) return null;
    const window = spread.slice(i - 59, i + 1);
    if (window.some((value) => value === null)) return null;
    const mean = window.reduce((sum, value) => sum + value, 0) / 60;
    const deviation = Math.sqrt(
      window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / 60,
    );
    return deviation ? (spread[i] - mean) / deviation : null;
  };
  let equity = CAPITAL;
  let base = CAPITAL;
  let side = 0;
  let entry = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const trades = [];
  const buys = [];
  const sells = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    if (side)
      equity = base * (1 + side * (close / entry.a - other[i] / entry.b));
    const z = zScore(i);
    if (z !== null) {
      if (!side && Math.abs(z) >= 2) {
        side = z < 0 ? 1 : -1;
        base = equity;
        entry = { date, a: close, b: other[i] };
        (side > 0 ? buys : sells).push({ date, price: close });
      } else if (side && side * z >= 0) {
        trades.push({ entry, side, exit: date, ret: equity / base - 1 });
        (side > 0 ? sells : buys).push({ date, price: close });
        side = 0;
        entry = null;
      }
    }
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const label = LABELS[code] || code;
  const ret = equity / CAPITAL - 1;
  const sideText = (value) =>
    value > 0 ? `多${ctx.symbol}·空${code}` : `空${ctx.symbol}·多${code}`;
  const all = side
    ? [...trades, { entry, side, exit: null, ret: equity / base - 1 }]
    : trades;
  return {
    name: "配对交易·统计套利",
    tag: `与${label}配对 · 60日价比Z值≤-2做多价差、≥2做空价差，回到均值平仓 · 资金1万元`,
    group: "均值回归类",
    return: ret,
    profit: equity - CAPITAL,
    buys,
    sells,
    latest: side
      ? {
          type: "buy",
          text: `持仓中 · ${sideText(side)} · ${entry.date} 开仓`,
        }
      : trades.length
        ? { type: "sell", text: `空仓 · ${trades.at(-1).exit} 平仓` }
        : { type: "hold", text: "所选范围内未触发开仓" },
    stats: [
      statReturn(ret),
      statProfit(equity - CAPITAL),
      { label: "配对标的", value: label },
      statDrawdown(maxDrawdown),
      statTrades(trades.length, trades.filter((trade) => trade.ret > 0).length),
    ],
    rows: all
      .slice(-6)
      .reverse()
      .map((trade) => ({
        left: `${trade.entry.date} ~ ${trade.exit || "持有中"}`,
        center: sideText(trade.side),
        centerClass: trade.side > 0 ? "positive" : "negative",
        right: pct(trade.ret),
        rightClass: tone(trade.ret),
      })),
  };
}

function momentumCard(ctx) {
  const { dates, closes, lag365, start } = ctx;
  const result = runSignals(ctx, (i, holding) => {
    if (i !== start && !monthStart(dates, i)) return holding;
    const j = lag365[i];
    return j >= 0 && closes[i] > closes[j];
  });
  return timingCard(ctx, {
    name: "时序动量·12个月",
    tag: "每月初检查：近12个月上涨则持有，下跌则空仓 · 资金1万元",
    group: "动量与轮动类",
    result,
  });
}

function trailingReturn(asset, i, lag) {
  const j = lag[i];
  if (j < 0) return null;
  const now = asset.closes[i];
  const then = asset.closes[j];
  return now && then ? now / then - 1 : null;
}

function trailingVol(asset, i, n = 60) {
  if (i < n) return null;
  let sum = 0;
  let squares = 0;
  for (let k = i - n + 1; k <= i; k++) {
    const now = asset.closes[k];
    const before = asset.closes[k - 1];
    if (!now || !before) return null;
    const change = Math.log(now / before);
    sum += change;
    squares += change * change;
  }
  const mean = sum / n;
  return Math.sqrt(Math.max(squares / n - mean * mean, 0));
}

function best(assets, score, direction) {
  let pick = null;
  let pickScore = null;
  for (const asset of assets) {
    const value = score(asset);
    if (value === null) continue;
    if (pickScore === null || value * direction > pickScore * direction) {
      pick = asset;
      pickScore = value;
    }
  }
  return pick;
}

function basketAssets(ctx) {
  const assets = [];
  for (const [code, label] of BASKET) {
    if (code === ctx.symbol) {
      assets.push({ symbol: code, label, closes: ctx.closes });
      continue;
    }
    const rows = ctx.reference[code];
    if (!rows?.length) return null;
    assets.push({ symbol: code, label, closes: align(ctx.dates, rows) });
  }
  if (
    !isYield(ctx.symbol) &&
    !assets.some((asset) => asset.symbol === ctx.symbol)
  )
    assets.push({ symbol: ctx.symbol, label: ctx.label, closes: ctx.closes });
  return assets;
}

// 每月初按 pick 选出持有的资产（null 表示持有现金）
function runRotation({ start, dates }, pick) {
  let equity = CAPITAL;
  let units = 0;
  let current = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const segments = [];
  for (let i = start; i < dates.length; i++) {
    if (current?.asset) equity = units * current.asset.closes[i];
    if (i === start || monthStart(dates, i)) {
      const next = pick(i);
      if (!current || next !== current.asset) {
        if (current) current.end = i;
        current = { asset: next, start: i, end: null };
        segments.push(current);
        units = next ? equity / next.closes[i] : 0;
      }
    }
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  return { equity, segments, maxDrawdown };
}

function rotationCard(ctx, { name, tag, group, result }) {
  const { dates, series } = ctx;
  const last = dates.length - 1;
  const segmentReturn = (segment) =>
    segment.asset
      ? segment.asset.closes[segment.end ?? last] /
          segment.asset.closes[segment.start] -
        1
      : 0;
  const own = result.segments.filter(
    (segment) => segment.asset?.symbol === ctx.symbol,
  );
  const now = result.segments.at(-1);
  const ret = result.equity / CAPITAL - 1;
  return {
    name,
    tag,
    group,
    return: ret,
    profit: result.equity - CAPITAL,
    buys: own.map((segment) => ({
      date: dates[segment.start],
      price: series[segment.start].close,
    })),
    sells: own
      .filter((segment) => segment.end !== null)
      .map((segment) => ({
        date: dates[segment.end],
        price: series[segment.end].close,
      })),
    latest: now?.asset
      ? {
          type: "buy",
          text: `持有 ${now.asset.label} · ${dates[now.start]} 起 ${pct(segmentReturn(now))}`,
        }
      : { type: "hold", text: "当前持有现金" },
    stats: [
      statReturn(ret),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      {
        label: "切换次数",
        value: `${Math.max(result.segments.length - 1, 0)} 次`,
      },
    ],
    rows: result.segments
      .slice(-6)
      .reverse()
      .map((segment) => {
        const value = segmentReturn(segment);
        return {
          left: `${dates[segment.start]} ~ ${segment.end === null ? "至今" : dates[segment.end]}`,
          center: segment.asset ? segment.asset.label : "现金",
          centerClass: segment.asset ? "positive" : "",
          right: segment.asset ? pct(value) : "—",
          rightClass: segment.asset ? tone(value) : "",
        };
      }),
  };
}

function rotationMomentumCard(ctx) {
  const assets = basketAssets(ctx);
  if (!assets) return null;
  const result = runRotation(ctx, (i) =>
    best(assets, (asset) => trailingReturn(asset, i, ctx.lag91), 1),
  );
  return rotationCard(ctx, {
    name: "指数轮动·3个月动量",
    tag: `每月初持有近3个月涨幅最大者（${assets.map((asset) => asset.label).join("/")}，本币计价）· 资金1万元`,
    group: "动量与轮动类",
    result,
  });
}

function dualMomentumCard(ctx) {
  if (isYield(ctx.symbol)) return null;
  const code = ctx.symbol === "^GSPC" ? "^NDX" : "^GSPC";
  const benchmark = ctx.reference[code];
  const bills = ctx.reference["^IRX"];
  if (!benchmark?.length || !bills?.length) return null;
  const own = { symbol: ctx.symbol, label: ctx.label, closes: ctx.closes };
  const other = {
    symbol: code,
    label: LABELS[code],
    closes: align(ctx.dates, benchmark),
  };
  const bill = align(ctx.dates, bills);
  const result = runRotation(ctx, (i) => {
    const mine = trailingReturn(own, i, ctx.lag365);
    const theirs = trailingReturn(other, i, ctx.lag365);
    if (mine === null || theirs === null) return null;
    let sum = 0;
    let count = 0;
    for (let k = ctx.lag365[i]; k <= i; k++) {
      if (bill[k] === null) continue;
      sum += bill[k];
      count++;
    }
    const hurdle = count ? sum / count / 100 : 0;
    return Math.max(mine, theirs) > hurdle
      ? mine >= theirs
        ? own
        : other
      : null;
  });
  return rotationCard(ctx, {
    name: "双动量",
    tag: `每月初比较近12个月涨幅：${ctx.label} vs ${other.label} 取强者，且须跑赢美债13周收益率，否则持现金 · 资金1万元`,
    group: "动量与轮动类",
    result,
  });
}

function valueAveragingCard(ctx) {
  const { series, start, dates } = ctx;
  const step = 2000;
  let shares = 0;
  let invested = 0;
  let withdrawn = 0;
  let months = 0;
  let maxBuy = 0;
  const ops = [];
  const buys = [];
  const sells = [];
  for (let i = start; i < series.length; i++) {
    if (i !== start && !monthStart(dates, i)) continue;
    const { date, close } = series[i];
    months++;
    const target = step * months;
    const amount = target - shares * close;
    shares = target / close;
    if (amount >= 0) {
      invested += amount;
      maxBuy = Math.max(maxBuy, amount);
      buys.push({ date, price: close });
    } else {
      withdrawn -= amount;
      sells.push({ date, price: close });
    }
    ops.push({ date, amount, target });
  }
  const value = shares * series.at(-1).close;
  const profit = value + withdrawn - invested;
  const ret = invested ? profit / invested : null;
  return {
    name: "价值平均定投·每月2000元",
    tag: "目标市值每月增加2000元，月初补足差额、超出部分卖出",
    group: "定投类",
    return: ret,
    profit,
    buys,
    sells,
    latest: {
      type: "buy",
      text: `${months} 个月 · 目标市值 ${money(step * months)} 元 · 当前 ${money(value)} 元`,
    },
    stats: [
      statReturn(ret, "定投收益"),
      statProfit(profit),
      { label: "投入金额", value: `${money(invested)} 元` },
      { label: "卖出取回", value: `${money(withdrawn)} 元` },
      { label: "最大单月投入", value: `${money(maxBuy)} 元` },
    ],
    rows: ops
      .slice(-6)
      .reverse()
      .map((op) => ({
        left: op.date,
        center:
          op.amount >= 0
            ? `投入 ${money(op.amount)} 元`
            : `卖出 ${money(-op.amount)} 元`,
        centerClass: op.amount >= 0 ? "positive" : "negative",
        right: `目标 ${money(op.target)}`,
        rightClass: "",
      })),
  };
}

function gridCard(ctx) {
  const { series, start } = ctx;
  const step = Math.log(1.05);
  const base = series[start].close;
  const lot = CAPITAL / 10 / base;
  let lots = 5;
  let cash = CAPITAL - lots * lot * base;
  let level = 0;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  let buyCount = 0;
  let sellCount = 0;
  const trades = [
    { date: series[start].date, count: 5, close: base, initial: true },
  ];
  const buys = [{ date: series[start].date, price: base }];
  const sells = [];
  for (let i = start + 1; i < series.length; i++) {
    const { date, close } = series[i];
    const position = Math.log(close / base) / step;
    const down = Math.ceil(position - 1e-9);
    const up = Math.floor(position + 1e-9);
    if (down < level) {
      const count = Math.min(
        level - down,
        Math.floor(cash / (lot * close) + 1e-9),
      );
      level = down;
      if (count > 0) {
        lots += count;
        cash -= count * lot * close;
        buyCount++;
        buys.push({ date, price: close });
        trades.push({ date, count, close });
      }
    } else if (up > level) {
      const count = Math.min(up - level, lots);
      level = up;
      if (count > 0) {
        lots -= count;
        cash += count * lot * close;
        sellCount++;
        sells.push({ date, price: close });
        trades.push({ date, count: -count, close });
      }
    }
    const equity = cash + lots * lot * close;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const equity = cash + lots * lot * series.at(-1).close;
  const ret = equity / CAPITAL - 1;
  return {
    name: "网格交易·5%",
    tag: "以区间首日收盘价为基准，每跌5%买1格、每涨5%卖1格（每格1000元），初始半仓",
    group: "仓位管理类",
    return: ret,
    profit: equity - CAPITAL,
    buys,
    sells,
    latest: {
      type: lots ? "buy" : "hold",
      text: `持有 ${lots} 格 · 现金 ${money(cash)} 元`,
    },
    stats: [
      statReturn(ret),
      statProfit(equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(maxDrawdown),
      { label: "成交次数", value: `买 ${buyCount} · 卖 ${sellCount}` },
    ],
    rows: trades
      .slice(-6)
      .reverse()
      .map((trade) => {
        const change = trade.close / base - 1;
        return {
          left: trade.date,
          center: trade.initial
            ? `建仓 ${trade.count} 格`
            : trade.count > 0
              ? `买入 ${trade.count} 格`
              : `卖出 ${-trade.count} 格`,
          centerClass: trade.count > 0 ? "positive" : "negative",
          right: `较基准 ${pct(change)}`,
          rightClass: tone(change),
        };
      }),
  };
}

function runWeights({ series, start }, weightAt, rebalance) {
  let cash = CAPITAL;
  let shares = 0;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const changes = [];
  const buys = [];
  const sells = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    const equity = cash + shares * close;
    const weight = i === start || rebalance(i) ? weightAt(i) : null;
    if (weight !== null) {
      const amount = equity * weight - shares * close;
      if (Math.abs(amount) >= equity * 0.005) {
        (amount > 0 ? buys : sells).push({ date, price: close });
        changes.push({ date, amount, weight });
        shares = (equity * weight) / close;
        cash = equity - shares * close;
      }
    }
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const close = series.at(-1).close;
  const equity = cash + shares * close;
  return {
    equity,
    cash,
    weight: equity ? (shares * close) / equity : 0,
    changes,
    buys,
    sells,
    maxDrawdown,
  };
}

function weightCard(ctx, { name, tag, result }) {
  const ret = result.equity / CAPITAL - 1;
  return {
    name,
    tag,
    group: "仓位管理类",
    return: ret,
    profit: result.equity - CAPITAL,
    buys: result.buys,
    sells: result.sells,
    latest: {
      type: result.weight > 0 ? "buy" : "hold",
      text: `当前仓位 ${(result.weight * 100).toFixed(0)}% · 现金 ${money(result.cash)} 元`,
    },
    stats: [
      statReturn(ret),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      { label: "调仓次数", value: `${result.changes.length} 次` },
    ],
    rows: result.changes
      .slice(-6)
      .reverse()
      .map((change) => ({
        left: change.date,
        center: `${change.amount > 0 ? "加仓" : "减仓"} ${money(Math.abs(change.amount))} 元`,
        centerClass: change.amount > 0 ? "positive" : "negative",
        right: `仓位 ${(change.weight * 100).toFixed(0)}%`,
        rightClass: "",
      })),
  };
}

function fixedMixCard(ctx) {
  const result = runWeights(
    ctx,
    () => 0.6,
    (i) => quarterStart(ctx.dates, i),
  );
  return weightCard(ctx, {
    name: "固定比例再平衡·60/40",
    tag: "60%标的 + 40%现金，每季度初再平衡 · 资金1万元",
    result,
  });
}

function targetVolCard(ctx) {
  const { closes, dates, symbol } = ctx;
  const periods = symbol.endsWith("-USD") ? 365 : 252;
  const changes = closes.map((close, i) =>
    i ? Math.log(close / closes[i - 1]) : 0,
  );
  const deviation = rollingStd(changes, 60);
  const result = runWeights(
    ctx,
    (i) =>
      i >= 60 && deviation[i]
        ? Math.min(1, 0.15 / (deviation[i] * Math.sqrt(periods)))
        : null,
    (i) => monthStart(dates, i),
  );
  return weightCard(ctx, {
    name: "目标波动率·15%",
    tag: "风险平价单标的版：按近60日波动率调仓，年化波动目标15%、最高满仓，每月初调整 · 资金1万元",
    result,
  });
}

function lowVolCard(ctx) {
  const assets = basketAssets(ctx);
  if (!assets) return null;
  const result = runRotation(ctx, (i) =>
    best(assets, (asset) => trailingVol(asset, i), -1),
  );
  return rotationCard(ctx, {
    name: "低波动因子轮动",
    tag: `每月初持有近60日波动率最低者（${assets.map((asset) => asset.label).join("/")}）· 资金1万元`,
    group: "因子类",
    result,
  });
}

function multiFactorCard(ctx) {
  const assets = basketAssets(ctx);
  if (!assets) return null;
  const result = runRotation(ctx, (i) => {
    const scored = assets
      .map((asset) => ({
        asset,
        momentum: trailingReturn(asset, i, ctx.lag91),
        vol: trailingVol(asset, i),
      }))
      .filter((item) => item.momentum !== null && item.vol !== null);
    if (!scored.length) return null;
    const rank = (key, direction) =>
      new Map(
        [...scored]
          .sort((left, right) => (right[key] - left[key]) * direction)
          .map((item, index) => [item.asset, index]),
      );
    const momentumRank = rank("momentum", 1);
    const volRank = rank("vol", -1);
    const score = (item) =>
      momentumRank.get(item.asset) + volRank.get(item.asset);
    scored.sort(
      (left, right) =>
        score(left) - score(right) || right.momentum - left.momentum,
    );
    return scored[0].asset;
  });
  return rotationCard(ctx, {
    name: "多因子·动量+低波动",
    tag: "每月初按近3个月涨幅与近60日波动率综合排名，持有第一名（仅价格因子）· 资金1万元",
    group: "因子类",
    result,
  });
}

export function buildExtraStrategies({
  series,
  windowStart,
  symbol,
  label,
  reference,
}) {
  const start = series.findIndex((row) => row.date >= windowStart);
  if (start < 0 || series.length - start < 2) return [];
  const dates = series.map((row) => row.date);
  const closes = series.map((row) => row.close);
  if (closes.some((close) => !(close > 0))) return [];
  const ctx = {
    series,
    start,
    dates,
    closes,
    symbol,
    label,
    reference,
    lag91: lagIndex(dates, 91),
    lag365: lagIndex(dates, 365),
    buyHold: closes.at(-1) / closes[start] - 1,
  };
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const dif = ema12.map((value, i) => value - ema26[i]);
  const dea = ema(dif, 9);
  const warm = (values) => values.map((value, i) => (i < 33 ? null : value));
  return [
    crossCard(
      ctx,
      "均线交叉·MA20/MA60",
      "MA20 上穿 MA60 买入、下穿卖出 · 资金1万元",
      sma(closes, 20),
      sma(closes, 60),
    ),
    turtleCard(ctx),
    crossCard(
      ctx,
      "MACD金叉死叉",
      "DIF 上穿 DEA 买入、下穿卖出 (12,26,9) · 资金1万元",
      warm(dif),
      warm(dea),
    ),
    adxCard(ctx),
    rsiCard(ctx),
    bollingerCard(ctx),
    pairCard(ctx),
    momentumCard(ctx),
    rotationMomentumCard(ctx),
    dualMomentumCard(ctx),
    valueAveragingCard(ctx),
    gridCard(ctx),
    fixedMixCard(ctx),
    targetVolCard(ctx),
    lowVolCard(ctx),
    multiFactorCard(ctx),
  ].filter(Boolean);
}
