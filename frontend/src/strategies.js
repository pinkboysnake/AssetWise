import { sampleStandardDeviation } from "simple-statistics";

// 回测口径：按收盘价成交，每笔买卖收手续费；资金类策略以 1 万元起始，空仓现金按美债13周收益率计息
const CAPITAL = 10000;
export const FEE_RATE = 0.001;
const MIN_ANNUALIZE_DAYS = 90;
const DAY_MS = 86400000;
const YIELDS = ["^IRX", "^FVX", "^TNX", "^TYX"];
const BASKET = [
  ["^NDX", "纳指100"],
  ["^GSPC", "标普500"],
  ["^FTSE", "富时100"],
  ["^N225", "日经225"],
  ["^KS11", "KOSPI"],
];
// 非美元指数换算美元：[汇率代码, 报价是否为“1 外币 = x 美元”]
const FX_TO_USD = {
  "^FTSE": ["GBPUSD=X", true],
  "^N225": ["JPY=X", false],
  "^KS11": ["KRW=X", false],
};
const LABELS = {
  ...Object.fromEntries(BASKET),
  "BTC-USD": "比特币",
  "ETH-USD": "以太坊",
};

const isYield = (symbol) => YIELDS.includes(symbol);

export function pairBenchmark(symbol) {
  if (isYield(symbol)) return null;
  if (symbol === "BTC-USD") return "ETH-USD";
  if (symbol.endsWith("-USD")) return "BTC-USD";
  if (symbol === "^GSPC") return "^NDX";
  return symbol.startsWith("^") ? "^GSPC" : "^NDX";
}

export function referenceSymbols(symbol) {
  const codes = [
    ...BASKET.map(([code]) => code),
    "^IRX",
    ...Object.values(FX_TO_USD).map(([code]) => code),
  ];
  const pair = pairBenchmark(symbol);
  if (pair && !codes.includes(pair)) codes.push(pair);
  return codes;
}

export function cleanRows(list, allowNonPositive = false) {
  const unique = new Map();
  for (const row of list || []) {
    if (
      /^\d{4}-\d{2}-\d{2}$/.test(row.date) &&
      [row.open, row.high, row.low, row.close].every(Number.isFinite) &&
      (allowNonPositive || row.close > 0)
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

export function marketMetrics(series, symbol = "", treasuryRows = []) {
  const metrics = {
    annualized: null,
    volatility: null,
    sharpe: null,
    maxDrawdown: null,
    applicable: !isYield(symbol),
  };
  if (!metrics.applicable) return metrics;
  const rows = cleanRows(series);
  if (rows.length < 2) return metrics;
  const days = dayGap(rows[0].date, rows.at(-1).date);
  if (!(days > 0)) return metrics;
  const annualized = (rows.at(-1).close / rows[0].close) ** (365 / days) - 1;
  metrics.annualized = Number.isFinite(annualized) ? annualized : null;
  let peak = rows[0].close;
  let maxDrawdown = 0;
  const returns = [];
  for (let index = 1; index < rows.length; index++) {
    const close = rows[index].close;
    peak = Math.max(peak, close);
    maxDrawdown = Math.max(maxDrawdown, 1 - close / peak);
    returns.push(close / rows[index - 1].close - 1);
  }
  metrics.maxDrawdown = maxDrawdown;
  if (returns.length < 2 || !returns.every(Number.isFinite)) return metrics;
  const periodsPerYear = symbol.endsWith("-USD") ? 365 : 252;
  const volatility =
    sampleStandardDeviation(returns) * Math.sqrt(periodsPerYear);
  metrics.volatility = Number.isFinite(volatility) ? volatility : null;
  const dates = rows.map((row) => row.date);
  const bills = align(dates, cleanRows(treasuryRows, true));
  const windowBills = bills.filter((value) => value !== null);
  const riskFree = windowBills.length
    ? windowBills.reduce((sum, value) => sum + value, 0) /
      windowBills.length /
      100
    : 0;
  const curve = rows.map((row) => (CAPITAL * row.close) / rows[0].close);
  const { sharpe } = capitalMetrics(
    { dates, start: 0, riskFree },
    curve.at(-1),
    curve,
  );
  metrics.sharpe = Number.isFinite(sharpe) ? sharpe : null;
  return metrics;
}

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
  label: "总收益",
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
const statAnnual = (value) => ({
  label: "年化收益",
  value: pct(value),
  className: Number.isFinite(value) ? tone(value) : "",
});
const statSharpe = (value) => ({
  label: "夏普比率",
  value: Number.isFinite(value) ? value.toFixed(2) : "—",
  className: Number.isFinite(value) ? tone(value) : "",
});
const statPayoff = (value) => ({
  label: "盈亏比",
  value: Number.isFinite(value) ? value.toFixed(2) : "—",
  className: Number.isFinite(value)
    ? value >= 1
      ? "positive"
      : "negative"
    : "",
});

// 盈亏比：已平仓盈利交易平均涨幅 / 亏损交易平均跌幅；缺少盈利或亏损样本时不计算
export function payoffRatio(returns) {
  let winSum = 0;
  let winCount = 0;
  let lossSum = 0;
  let lossCount = 0;
  for (const value of returns || []) {
    if (!Number.isFinite(value)) continue;
    if (value > 0) {
      winSum += value;
      winCount++;
    } else if (value < 0) {
      lossSum += -value;
      lossCount++;
    }
  }
  if (!winCount || !lossCount) return null;
  const avgLoss = lossSum / lossCount;
  return avgLoss > 0 ? winSum / winCount / avgLoss : null;
}

// 资金加权年化收益（XIRR）：flows 按日期升序，投入为负、取回与期末市值为正
export function xirr(flows) {
  if (flows.length < 2) return null;
  const first = Date.parse(flows[0].date);
  const years = flows.map(
    (flow) => (Date.parse(flow.date) - first) / DAY_MS / 365,
  );
  const npv = (rate) =>
    flows.reduce(
      (sum, flow, i) => sum + flow.amount / (1 + rate) ** years[i],
      0,
    );
  let low = -0.9999;
  let high = 1000;
  const lowValue = npv(low);
  if (!Number.isFinite(lowValue) || lowValue * npv(high) > 0) return null;
  for (let step = 0; step < 100; step++) {
    const mid = (low + high) / 2;
    if (npv(mid) * lowValue > 0) low = mid;
    else high = mid;
  }
  return (low + high) / 2;
}

// 持有不足 3 个月时年化会被严重放大，不计算
function annualize(flows) {
  const meaningful = flows.filter((flow) => flow.amount);
  if (
    meaningful.length < 2 ||
    dayGap(meaningful[0].date, meaningful.at(-1).date) < MIN_ANNUALIZE_DAYS
  )
    return null;
  return xirr(meaningful);
}

function capitalMetrics(ctx, equity, curve) {
  const annualized = annualize([
    { date: ctx.dates[ctx.start], amount: -CAPITAL },
    { date: ctx.dates.at(-1), amount: equity },
  ]);
  const changes = [];
  for (let i = 1; i < curve.length; i++)
    if (curve[i - 1] > 0) changes.push(curve[i] / curve[i - 1] - 1);
  const years = dayGap(ctx.dates[ctx.start], ctx.dates.at(-1)) / 365;
  if (changes.length < 20 || years <= 0 || annualized === null)
    return { annualized, sharpe: null };
  const mean = changes.reduce((sum, value) => sum + value, 0) / changes.length;
  const variance =
    changes.reduce((sum, value) => sum + (value - mean) ** 2, 0) /
    changes.length;
  const volatility = Math.sqrt((variance * changes.length) / years);
  return {
    annualized,
    sharpe: volatility > 0 ? (annualized - ctx.riskFree) / volatility : null,
  };
}

function cashGrowth(dates, bills) {
  const growth = new Array(dates.length).fill(1);
  if (!bills) return growth;
  for (let i = 1; i < dates.length; i++)
    if (bills[i - 1] !== null)
      growth[i] =
        (1 + bills[i - 1] / 100) ** (dayGap(dates[i - 1], dates[i]) / 365);
  return growth;
}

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
export function rsi(closes, n = 14) {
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

// 策略信号基于完整日线历史的 RSI；周/月线或短区间图表需沿用同一口径，否则 RSI 与买卖标记对不上
export function rsiForBars(bars, dailyRows, n = 14) {
  return alignDaily(bars, dailyRows, rsi(dailyRows.map((row) => row.close), n));
}

// 周/月 K 线取该周期最后一个交易日的日线值
function alignDaily(bars, dailyRows, daily) {
  const out = new Array(bars.length).fill(null);
  let j = 0;
  for (let i = 0; i < bars.length; i++) {
    const next = i + 1 < bars.length ? bars[i + 1].date : null;
    let found = -1;
    while (j < dailyRows.length && (next === null || dailyRows[j].date < next)) {
      if (dailyRows[j].date >= bars[i].date) found = j;
      j++;
    }
    out[i] = found >= 0 ? daily[found] : null;
  }
  return out;
}

// 图表 DMI 与“ADX趋势跟踪”策略同口径：完整日线历史、Wilder 平滑
export function dmiForBars(bars, dailyRows, n = 14) {
  const { plus, minus, value } = adx(dailyRows, n);
  return {
    plus: alignDaily(bars, dailyRows, plus),
    minus: alignDaily(bars, dailyRows, minus),
    value: alignDaily(bars, dailyRows, value),
  };
}

// KDJ：RSV = (C − LLV(L,n)) / (HHV(H,n) − LLV(L,n)) × 100，K、D 以 50 为初值按 SMA(x,m,1) 平滑，J = 3K − 2D；
// 区间最高价等于最低价时 RSV 取中性值 50
export function kdj(bars, n = 9, m1 = 3, m2 = 3) {
  const k = new Array(bars.length).fill(null);
  const d = new Array(bars.length).fill(null);
  const j = new Array(bars.length).fill(null);
  let prevK = 50;
  let prevD = 50;
  for (let i = n - 1; i < bars.length; i++) {
    let high = -Infinity;
    let low = Infinity;
    for (let t = i - n + 1; t <= i; t++) {
      high = Math.max(high, bars[t].high);
      low = Math.min(low, bars[t].low);
    }
    const rsv = high === low ? 50 : ((bars[i].close - low) / (high - low)) * 100;
    prevK = ((m1 - 1) * prevK + rsv) / m1;
    prevD = ((m2 - 1) * prevD + prevK) / m2;
    k[i] = prevK;
    d[i] = prevD;
    j[i] = 3 * prevK - 2 * prevD;
  }
  return { k, d, j };
}

// DMI：+DI、−DI 与 ADX 均为 Wilder 平滑；ADX 需 2n 根 K 线预热
export function adx(series, n = 14) {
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

// 只为当前选中的策略展开逐日明细。图表标记可能包含未成交的信号，不能用它们重算择时收益。
function capitalHistory({ series, start }, curve, events) {
  const byDate = new Map(events.map((event) => [event.date, event]));
  let holding = false;
  return curve.map((equity, offset) => {
    const { date, close } = series[start + offset];
    const event = byDate.get(date);
    if (event) holding = event.holding;
    return {
      date, close, equity,
      signal: event?.signal ?? (holding ? "持有" : "等待"),
      action: event?.action ?? (holding ? "不操作" : "空仓"),
      side: event?.side,
    };
  });
}

function dcaHistory({ series, start }, orders, stops = []) {
  const byDate = new Map(orders.map((order) => [order.date, order.amount ?? DCA_AMOUNT]));
  const stopped = new Set(stops.map((point) => point.date));
  let shares = 0;
  return series.slice(start).map(({ date, close }) => {
    const amount = byDate.get(date) ?? 0;
    const stop = stopped.has(date);
    shares += (amount > 0 ? amount * (1 - FEE_RATE) : amount) / close;
    return {
      date, close, equity: shares * close,
      signal: amount > 0 ? "定投" : amount < 0 ? "超出目标" : stop ? "停止定投" : shares ? "持有" : "等待",
      action: amount > 0 ? `投入 ${money(amount)} 元`
        : amount < 0 ? `卖出取回 ${money(-amount * (1 - FEE_RATE))} 元`
        : shares ? "不操作" : "空仓",
      side: amount > 0 ? "buy" : amount < 0 ? "sell" : stop ? "stop" : null,
    };
  });
}

function runSignals(ctx, decide) {
  const { series, start, growth } = ctx;
  let cash = CAPITAL;
  let shares = 0;
  let open = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const trades = [];
  const buys = [];
  const sells = [];
  const curve = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    if (i > start) cash *= growth[i];
    const want = decide(i, open !== null);
    if (want && !open) {
      shares = (cash * (1 - FEE_RATE)) / close;
      cash = 0;
      open = { date, price: close };
      buys.push({ date, price: close });
    } else if (!want && open) {
      cash = shares * close * (1 - FEE_RATE);
      shares = 0;
      trades.push({ entry: open, exit: { date, price: close } });
      sells.push({ date, price: close });
      open = null;
    }
    const equity = cash + shares * close;
    curve.push(equity);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  return {
    equity: curve.at(-1),
    trades,
    open,
    buys,
    sells,
    maxDrawdown,
    curve,
  };
}

function timingCard(ctx, { name, tag, group, result, cross = false }) {
  const last = ctx.series.at(-1);
  const ret = result.equity / CAPITAL - 1;
  const { annualized, sharpe } = capitalMetrics(
    ctx,
    result.equity,
    result.curve,
  );
  const { trades, open } = result;
  const tradeReturns = trades.map(
    (trade) => trade.exit.price / trade.entry.price - 1,
  );
  const wins = tradeReturns.filter((value) => value > 0).length;
  const ratio = payoffRatio(tradeReturns);
  const all = open ? [...trades, { entry: open, exit: null }] : trades;
  return {
    name,
    tag,
    group,
    return: ret,
    annualized,
    profit: result.equity - CAPITAL,
    payoffRatio: ratio,
    buys: result.buys,
    sells: result.sells,
    history: () => capitalHistory(ctx, result.curve, [
      ...result.buys.map(({ date }) => ({
        date, signal: cross ? "金叉" : "买入", action: "全仓买入", holding: true, side: "buy",
      })),
      ...result.sells.map(({ date }) => ({
        date, signal: cross ? "死叉" : "卖出", action: "全部卖出", holding: false, side: "sell",
      })),
    ]),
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
      statAnnual(annualized),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      statSharpe(sharpe),
      statTrades(trades.length, wins),
      statPayoff(ratio),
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

function crossCard(ctx, name, tag, fast, slow, { entry, exit } = {}) {
  const result = runSignals(ctx, (i, holding) => {
    if (!i || fast[i] === null || slow[i] === null ||
        fast[i - 1] === null || slow[i - 1] === null) return holding;
    if (holding) {
      const crossedDown = fast[i - 1] >= slow[i - 1] && fast[i] < slow[i];
      return !(crossedDown && (!exit || exit(i)));
    }
    const crossedUp = fast[i - 1] <= slow[i - 1] && fast[i] > slow[i];
    return crossedUp && (!entry || entry(i));
  });
  return timingCard(ctx, { name, tag, group: "趋势类", result, cross: true });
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

function adxCard(ctx, { plus, minus, value }) {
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
  const card = timingCard(ctx, {
    name: "RSI超买超卖",
    tag: "RSI(14)<30 买入，>70 卖出 · 资金1万元",
    group: "均值回归类",
    result,
  });
  // 图上标出区间内每个满足阈值的交易日；回测收益仍只按实际成交计算
  const signalDays = (test) =>
    ctx.series
      .slice(ctx.start)
      .filter((_, offset) => {
        const value = values[ctx.start + offset];
        return value !== null && test(value);
      })
      .map(({ date, close }) => ({ date, price: close }));
  card.buys = signalDays((value) => value < 30);
  card.sells = signalDays((value) => value > 70);
  return card;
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
  let opened = CAPITAL;
  let side = 0;
  let entry = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const trades = [];
  const buys = [];
  const sells = [];
  const curve = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    if (side)
      equity = base * (1 + side * (close / entry.a - other[i] / entry.b));
    else if (i > start) equity *= ctx.growth[i];
    const z = zScore(i);
    if (z !== null) {
      if (!side && Math.abs(z) >= 2) {
        side = z < 0 ? 1 : -1;
        opened = equity;
        // 两条腿各收一次手续费
        base = equity * (1 - 2 * FEE_RATE);
        equity = base;
        entry = { date, a: close, b: other[i] };
        (side > 0 ? buys : sells).push({
          date,
          price: close,
          action: side > 0 ? "buy" : "short",
        });
      } else if (side && side * z >= 0) {
        equity *= 1 - 2 * FEE_RATE;
        trades.push({ entry, side, exit: date, ret: equity / opened - 1 });
        (side > 0 ? sells : buys).push({
          date,
          price: close,
          action: side > 0 ? "sell" : "cover",
        });
        side = 0;
        entry = null;
      }
    }
    curve.push(equity);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const label = LABELS[code] || code;
  const ret = equity / CAPITAL - 1;
  const { annualized, sharpe } = capitalMetrics(ctx, equity, curve);
  const sideText = (value) =>
    value > 0 ? `多${ctx.symbol}·空${code}` : `空${ctx.symbol}·多${code}`;
  const all = side
    ? [...trades, { entry, side, exit: null, ret: equity / opened - 1 }]
    : trades;
  const ratio = payoffRatio(trades.map((trade) => trade.ret));
  return {
    name: "配对交易·统计套利",
    tag: `与${label}配对 · 60日价比Z值≤-2做多价差、≥2做空价差，回到均值平仓 · 资金1万元`,
    group: "均值回归类",
    return: ret,
    annualized,
    profit: equity - CAPITAL,
    payoffRatio: ratio,
    buys,
    sells,
    history: () => capitalHistory(ctx, curve, [...buys, ...sells].map(({ date, action }) => {
      const opening = action === "buy" || action === "short";
      return {
        date, holding: opening, signal: opening ? "开仓" : "平仓",
        action: opening ? sideText(action === "buy" ? 1 : -1) : "双边平仓",
        side: action === "buy" || action === "cover" ? "buy" : "sell",
      };
    })),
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
      statAnnual(annualized),
      statProfit(equity - CAPITAL),
      { label: "配对标的", value: label },
      statDrawdown(maxDrawdown),
      statSharpe(sharpe),
      statTrades(trades.length, trades.filter((trade) => trade.ret > 0).length),
      statPayoff(ratio),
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

// 非美元指数按当日汇率换算为美元，缺汇率数据时返回 null
function usdCloses(ctx, code, closes) {
  const fx = FX_TO_USD[code];
  if (!fx) return closes;
  const rows = ctx.reference[fx[0]];
  if (!rows?.length) return null;
  const rates = align(ctx.dates, rows);
  return closes.map((close, i) =>
    close && rates[i] ? (fx[1] ? close * rates[i] : close / rates[i]) : null,
  );
}

function basketAssets(ctx) {
  const assets = [];
  for (const [code, label] of BASKET) {
    const rows = code === ctx.symbol ? null : ctx.reference[code];
    if (code !== ctx.symbol && !rows?.length) return null;
    const closes = usdCloses(
      ctx,
      code,
      code === ctx.symbol ? ctx.closes : align(ctx.dates, rows),
    );
    if (!closes) return null;
    assets.push({ symbol: code, label, closes });
  }
  if (
    !isYield(ctx.symbol) &&
    !assets.some((asset) => asset.symbol === ctx.symbol)
  )
    assets.push({ symbol: ctx.symbol, label: ctx.label, closes: ctx.closes });
  return assets;
}

// 每月初按 pick 选出持有的资产（null 表示持有现金）
function runRotation({ start, dates, growth }, pick) {
  let equity = CAPITAL;
  let units = 0;
  let current = null;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const segments = [];
  const curve = [];
  for (let i = start; i < dates.length; i++) {
    if (current?.asset) equity = units * current.asset.closes[i];
    else if (i > start) equity *= growth[i];
    if (i === start || monthStart(dates, i)) {
      const next = pick(i);
      if (!current || next !== current.asset) {
        if (current?.asset) equity *= 1 - FEE_RATE;
        if (next) equity *= 1 - FEE_RATE;
        if (current) current.end = i;
        current = { asset: next, start: i, end: null };
        segments.push(current);
        units = next ? equity / next.closes[i] : 0;
      }
    }
    curve.push(equity);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  return { equity, segments, maxDrawdown, curve };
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
  const { annualized, sharpe } = capitalMetrics(
    ctx,
    result.equity,
    result.curve,
  );
  const ratio = payoffRatio(
    result.segments
      .filter((segment) => segment.asset && segment.end !== null)
      .map(segmentReturn),
  );
  return {
    name,
    tag,
    group,
    return: ret,
    annualized,
    profit: result.equity - CAPITAL,
    payoffRatio: ratio,
    history: () => capitalHistory(ctx, result.curve, result.segments
      .filter((segment, index) => index > 0 || segment.asset)
      .map(({ start, asset }) => ({
        date: dates[start], holding: !!asset, side: asset ? "buy" : "sell",
        signal: asset ? "轮动" : "退出", action: asset ? `转入 ${asset.label}` : "转为现金",
      }))),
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
      statAnnual(annualized),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      statSharpe(sharpe),
      {
        label: "切换次数",
        value: `${Math.max(result.segments.length - 1, 0)} 次`,
      },
      statPayoff(ratio),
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
    tag: `每月初持有近3个月涨幅最大者（${assets.map((asset) => asset.label).join("/")}，换算美元）· 资金1万元`,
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
  const ownCloses = usdCloses(ctx, ctx.symbol, ctx.closes);
  if (!ownCloses) return null;
  const own = { symbol: ctx.symbol, label: ctx.label, closes: ownCloses };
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
  const flows = [];
  for (let i = start; i < series.length; i++) {
    if (i !== start && !monthStart(dates, i)) continue;
    const { date, close } = series[i];
    months++;
    const target = step * months;
    const amount = target - shares * close;
    if (amount >= 0) {
      shares += (amount * (1 - FEE_RATE)) / close;
      invested += amount;
      maxBuy = Math.max(maxBuy, amount);
      buys.push({ date, price: close });
      flows.push({ date, amount: -amount });
    } else {
      shares += amount / close;
      withdrawn -= amount * (1 - FEE_RATE);
      sells.push({ date, price: close });
      flows.push({ date, amount: -amount * (1 - FEE_RATE) });
    }
    ops.push({ date, amount, target });
  }
  const value = shares * series.at(-1).close;
  const profit = value + withdrawn - invested;
  const ret = invested ? profit / invested : null;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  return {
    name: "价值平均定投·每月2000元",
    history: () => dcaHistory(ctx, ops),
    tag: "目标市值每月增加2000元，月初补足差额、超出部分卖出",
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    sells,
    latest: {
      type: "buy",
      text: `${months} 个月 · 目标市值 ${money(step * months)} 元 · 当前 ${money(value)} 元`,
    },
    stats: [
      statReturn(ret, "定投收益"),
      statAnnual(annualized),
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
  const { series, start, growth } = ctx;
  const step = Math.log(1.05);
  const base = series[start].close;
  const lot = CAPITAL / 10 / base;
  let lots = 5;
  let cash = CAPITAL - lots * lot * base * (1 + FEE_RATE);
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
  const curve = [cash + lots * lot * base];
  for (let i = start + 1; i < series.length; i++) {
    const { date, close } = series[i];
    cash *= growth[i];
    const position = Math.log(close / base) / step;
    const down = Math.ceil(position - 1e-9);
    const up = Math.floor(position + 1e-9);
    if (down < level) {
      const count = Math.min(
        level - down,
        Math.floor(cash / (lot * close * (1 + FEE_RATE)) + 1e-9),
      );
      level = down;
      if (count > 0) {
        lots += count;
        cash -= count * lot * close * (1 + FEE_RATE);
        buyCount++;
        buys.push({ date, price: close });
        trades.push({ date, count, close });
      }
    } else if (up > level) {
      const count = Math.min(up - level, lots);
      level = up;
      if (count > 0) {
        lots -= count;
        cash += count * lot * close * (1 - FEE_RATE);
        sellCount++;
        sells.push({ date, price: close });
        trades.push({ date, count: -count, close });
      }
    }
    const equity = cash + lots * lot * close;
    curve.push(equity);
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, 1 - equity / peak);
  }
  const equity = curve.at(-1);
  const ret = equity / CAPITAL - 1;
  const { annualized, sharpe } = capitalMetrics(ctx, equity, curve);
  return {
    name: "网格交易·5%",
    history: () => {
      let balance = 0;
      return capitalHistory(ctx, curve, trades.map(({ date, count, initial }) => {
        balance += count;
        return {
          date, holding: balance > 0, side: count > 0 ? "buy" : "sell",
          signal: initial ? "建仓" : count > 0 ? "下穿网格" : "上穿网格",
          action: `${count > 0 ? "买入" : "卖出"} ${Math.abs(count)} 格`,
        };
      }));
    },
    tag: "以区间首日收盘价为基准，每跌5%买1格、每涨5%卖1格（每格1000元），初始半仓",
    group: "仓位管理类",
    return: ret,
    annualized,
    profit: equity - CAPITAL,
    buys,
    sells,
    latest: {
      type: lots ? "buy" : "hold",
      text: `持有 ${lots} 格 · 现金 ${money(cash)} 元`,
    },
    stats: [
      statReturn(ret),
      statAnnual(annualized),
      statProfit(equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(maxDrawdown),
      statSharpe(sharpe),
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

function runWeights({ series, start, growth }, weightAt, rebalance) {
  let cash = CAPITAL;
  let shares = 0;
  let peak = CAPITAL;
  let maxDrawdown = 0;
  const changes = [];
  const buys = [];
  const sells = [];
  const curve = [];
  for (let i = start; i < series.length; i++) {
    const { date, close } = series[i];
    if (i > start) cash *= growth[i];
    const equity = cash + shares * close;
    const weight = i === start || rebalance(i) ? weightAt(i) : null;
    if (weight !== null) {
      const amount = Math.min(
        equity * weight - shares * close,
        cash / (1 + FEE_RATE),
      );
      if (Math.abs(amount) >= equity * 0.005) {
        (amount > 0 ? buys : sells).push({ date, price: close });
        changes.push({ date, amount, weight });
        shares += amount / close;
        cash -= amount + Math.abs(amount) * FEE_RATE;
      }
    }
    const after = cash + shares * close;
    curve.push(after);
    peak = Math.max(peak, after);
    maxDrawdown = Math.max(maxDrawdown, 1 - after / peak);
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
    curve,
  };
}

function weightCard(ctx, { name, tag, result }) {
  const ret = result.equity / CAPITAL - 1;
  const { annualized, sharpe } = capitalMetrics(
    ctx,
    result.equity,
    result.curve,
  );
  return {
    name,
    tag,
    group: "仓位管理类",
    return: ret,
    annualized,
    profit: result.equity - CAPITAL,
    history: () => capitalHistory(ctx, result.curve, result.changes.map(({ date, weight, amount }) => ({
      date, holding: weight > 0, side: amount > 0 ? "buy" : "sell",
      signal: `目标 ${(weight * 100).toFixed(1)}%`,
      action: `${amount > 0 ? "买入" : "卖出"} ${money(Math.abs(amount))} 元`,
    }))),
    buys: result.buys,
    sells: result.sells,
    latest: {
      type: result.weight > 0 ? "buy" : "hold",
      text: `当前仓位 ${(result.weight * 100).toFixed(0)}% · 现金 ${money(result.cash)} 元`,
    },
    stats: [
      statReturn(ret),
      statAnnual(annualized),
      statProfit(result.equity - CAPITAL),
      statHold(ctx.buyHold),
      statDrawdown(result.maxDrawdown),
      statSharpe(sharpe),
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

const DCA_AMOUNT = 100;

function dcaStats(ret, annualized, profit, buyHold, days, invested) {
  return [
    statReturn(ret, "定投收益"),
    statAnnual(annualized),
    statProfit(profit),
    { label: "定投起持有", value: pct(buyHold), className: tone(buyHold) },
    { label: "定投天数", value: `${days} 天` },
    { label: "投入金额", value: `${invested.toLocaleString("en-US")} 元` },
  ];
}

// 收盘低于均线的交易日定投 100 元，回到均线上方停止
function maDcaCard(ctx, name, tag, period) {
  const { series, start, dates, closes } = ctx;
  const average = sma(closes, period);
  const windows = [];
  const buys = [];
  const flows = [];
  let current = null;
  for (let i = 0; i < series.length; i++) {
    const below = average[i] !== null && closes[i] < average[i];
    if (below && !current)
      current = { start: dates[i], end: dates[i], days: 0, shares: 0 };
    else if (below) current.end = dates[i];
    else if (current) {
      windows.push(current);
      current = null;
    }
    if (below && i >= start) {
      current.days++;
      current.shares += (DCA_AMOUNT * (1 - FEE_RATE)) / closes[i];
      buys.push({ date: dates[i], price: closes[i] });
      flows.push({ date: dates[i], amount: -DCA_AMOUNT });
    }
  }
  if (current) windows.push(current);
  const active = windows.filter((window) => window.days > 0);
  const lastClose = closes.at(-1);
  const invested = buys.length * DCA_AMOUNT;
  const value =
    active.reduce((sum, window) => sum + window.shares, 0) * lastClose;
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const buyHold = lastClose / (buys.length ? buys[0].price : closes[start]) - 1;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  return {
    name,
    tag,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    latest: invested
      ? {
          type: "buy",
          text: `${active.length} 段定投窗口 · 共 ${invested} 元`,
        }
      : { type: "hold", text: "所选范围内无定投机会" },
    stats: dcaStats(ret, annualized, profit, buyHold, buys.length, invested),
    rows: active
      .slice(-6)
      .reverse()
      .map((window) => {
        const windowReturn =
          (window.shares * lastClose) / (window.days * DCA_AMOUNT) - 1;
        return {
          left:
            window.start === window.end
              ? window.start
              : `${window.start} ~ ${window.end}`,
          center: `定投${window.days}天 · ${(window.days * DCA_AMOUNT).toLocaleString("en-US")}元`,
          centerClass: "positive",
          right: pct(windowReturn),
          rightClass: tone(windowReturn),
        };
      }),
  };
}

// 周线上收盘低于 120 均线的周定投 100 元，回到均线上方停止
function weeklyCloseSeries(dates, closes) {
  const weeklyDates = [];
  const weeklyCloses = [];
  let currentWeek = null;
  for (let index = 0; index < dates.length; index++) {
    const week = weekKey(dates[index]);
    if (week !== currentWeek) {
      weeklyDates.push(dates[index]);
      weeklyCloses.push(closes[index]);
      currentWeek = week;
    } else {
      weeklyDates[weeklyDates.length - 1] = dates[index];
      weeklyCloses[weeklyCloses.length - 1] = closes[index];
    }
  }

  return { weeklyDates, weeklyCloses };
}

function weeklyMaDcaCard(ctx, name, tag, period) {
  const { start, dates, closes } = ctx;
  const { weeklyDates, weeklyCloses } = weeklyCloseSeries(dates, closes);
  if (weeklyCloses.length < period) return null;

  // 计算周线均线
  const average = sma(weeklyCloses, period);

  // 找到对应的周线数据在全数据中的位置
  const startWeekIndex = weeklyDates.findIndex((d) => d >= dates[start]);
  if (startWeekIndex < 0 || weeklyCloses.length - startWeekIndex < 2)
    return null;

  const windows = [];
  const buys = [];
  const flows = [];
  let current = null;

  for (let i = 0; i < weeklyCloses.length; i++) {
    const below = average[i] !== null && weeklyCloses[i] < average[i];

    if (below) {
      if (!current) {
        current = {
          start: weeklyDates[i],
          end: weeklyDates[i],
          weeks: 0,
          shares: 0,
        };
      }
      current.end = weeklyDates[i];

      if (i >= startWeekIndex) {
        current.weeks++;
        current.shares += (DCA_AMOUNT * (1 - FEE_RATE)) / weeklyCloses[i];
        buys.push({ date: weeklyDates[i], price: weeklyCloses[i] });
        flows.push({ date: weeklyDates[i], amount: -DCA_AMOUNT });
      }
    } else {
      if (current) {
        windows.push(current);
        current = null;
      }
    }
  }

  if (current) windows.push(current);

  const active = windows.filter((window) => window.weeks > 0);
  const lastClose = weeklyCloses.at(-1);
  const invested = buys.length * DCA_AMOUNT;
  const value =
    active.reduce((sum, window) => sum + window.shares, 0) * lastClose;
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const buyHold =
    lastClose / (buys.length ? buys[0].price : weeklyCloses[startWeekIndex]) -
    1;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);

  return {
    name,
    tag,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    latest: invested
      ? {
          type: "buy",
          text: `${active.length} 段定投窗口 · 共 ${invested} 元`,
        }
      : { type: "hold", text: "所选范围内无定投机会" },
    stats: dcaStats(ret, annualized, profit, buyHold, buys.length, invested),
    rows: active
      .slice(-6)
      .reverse()
      .map((window) => {
        const windowReturn =
          (window.shares * lastClose) / (window.weeks * DCA_AMOUNT) - 1;
        return {
          left:
            window.start === window.end
              ? window.start
              : `${window.start} ~ ${window.end}`,
          center: `定投${window.weeks}周 · ${(window.weeks * DCA_AMOUNT).toLocaleString("en-US")}元`,
          centerClass: "positive",
          right: pct(windowReturn),
          rightClass: tone(windowReturn),
        };
      }),
  };
}

// 通用价格涨跌梯度定投函数
function createPriceChangeGradientCard(diffValue, strategyName, strategyTag) {
  return function (ctx) {
    const { series, start, dates, closes } = ctx;
    let invested = 0;
    let shares = 0;
    const dayRows = [];
    const flows = [];
    const buys = [];
    let amount = 100;
    const upAmount = 100 + diffValue;
    const downAmount = 100 - diffValue;

    for (let i = start; i < series.length; i++) {
      const prevClose = i > 0 ? closes[i - 1] : closes[i];
      const currClose = closes[i];
      const priceChange = currClose - prevClose;

      if (priceChange < 0) {
        // 价格下跌，增加投入
        amount = upAmount;
      } else if (priceChange > 0) {
        // 价格上涨，减少投入
        amount = downAmount;
      } else {
        // 价格持平，保持前一个金额（首次为100）
        amount = i === start ? 100 : amount;
      }

      invested += amount;
      shares += (amount * (1 - FEE_RATE)) / currClose;
      buys.push({ date: dates[i], price: currClose, amount });
      dayRows.push({
        date: dates[i],
        amount,
        close: currClose,
        change: priceChange,
      });
      flows.push({ date: dates[i], amount: -amount });
    }

    const lastClose = closes.at(-1);
    const value = shares * lastClose;
    const ret = invested ? value / invested - 1 : null;
    const profit = invested ? value - invested : null;
    const buyHold = lastClose / closes[start] - 1;
    const annualized = annualize([
      ...flows,
      { date: dates.at(-1), amount: value },
    ]);
    const days = dayRows.length;

    // 统计定投金额分布
    const amounts = dayRows.map((row) => row.amount);
    const minAmount = Math.min(...amounts);
    const maxAmount = Math.max(...amounts);
    const avgAmount = invested / days;

    return {
      name: strategyName,
      tag: strategyTag,
      group: "定投类",
      return: ret,
      annualized,
      profit,
      buys,
      latest: {
        type: "buy",
        text: `当前定投 ${amount} 元 · 共 ${invested.toLocaleString("en-US")} 元`,
      },
      stats: [
        statReturn(ret, "定投收益"),
        statAnnual(annualized),
        statProfit(profit),
        { label: "定投起持有", value: pct(buyHold), className: tone(buyHold) },
        { label: "定投天数", value: `${days} 天` },
        { label: "平均每日", value: `${avgAmount.toFixed(0)} 元` },
        { label: "定投范围", value: `${minAmount} ~ ${maxAmount} 元` },
      ],
      rows: dayRows
        .slice(-6)
        .reverse()
        .map((row) => ({
          left: row.date,
          center: `定投 ${row.amount} 元`,
          centerClass:
            row.amount > 100 ? "positive" : row.amount < 100 ? "negative" : "",
          right: pct(row.change / (row.close - row.change || 1) || 0),
          rightClass: tone(row.change),
        })),
    };
  };
}

// 价格涨跌梯度定投：初始100元，下跌时110元，上涨时90元
function priceChangeGradientCard(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    10,
    "我的策略·价格涨跌梯度定投(差值10)",
    "下跌投110元 / 上涨投90元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值20的梯度定投：下跌120元，上涨80元
function priceChangeGradient20Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    20,
    "我的策略·价格涨跌梯度定投(差值20)",
    "下跌投120元 / 上涨投80元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值30的梯度定投：下跌130元，上涨70元
function priceChangeGradient30Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    30,
    "我的策略·价格涨跌梯度定投(差值30)",
    "下跌投130元 / 上涨投70元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值40的梯度定投：下跌140元，上涨60元
function priceChangeGradient40Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    40,
    "我的策略·价格涨跌梯度定投(差值40)",
    "下跌投140元 / 上涨投60元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值50的梯度定投：下跌150元，上涨50元
function priceChangeGradient50Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    50,
    "我的策略·价格涨跌梯度定投(差值50)",
    "下跌投150元 / 上涨投50元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值60的梯度定投：下跌160元，上涨40元
function priceChangeGradient60Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    60,
    "我的策略·价格涨跌梯度定投(差值60)",
    "下跌投160元 / 上涨投40元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值70的梯度定投：下跌170元，上涨30元
function priceChangeGradient70Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    70,
    "我的策略·价格涨跌梯度定投(差值70)",
    "下跌投170元 / 上涨投30元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值80的梯度定投：下跌180元，上涨20元
function priceChangeGradient80Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    80,
    "我的策略·价格涨跌梯度定投(差值80)",
    "下跌投180元 / 上涨投20元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 差值90的梯度定投：下跌190元，上涨10元
function priceChangeGradient90Card(ctx) {
  const strategyFunc = createPriceChangeGradientCard(
    90,
    "我的策略·价格涨跌梯度定投(差值90)",
    "下跌投190元 / 上涨投10元 / 持平保持",
  );
  return strategyFunc(ctx);
}

// 周线分层梯度定投：按每周收盘价与周线 MA20/60/120 的关系分档定投
function weeklyLayeredGradientCard(ctx) {
  const { start, dates, closes } = ctx;
  const { weeklyDates, weeklyCloses } = weeklyCloseSeries(dates, closes);
  const startWeekIndex = weeklyDates.findIndex((date) => date >= dates[start]);
  if (startWeekIndex < 0 || weeklyCloses.length - startWeekIndex < 1)
    return null;

  const averages = [20, 60, 120].map((period) => sma(weeklyCloses, period));
  const tiers = [
    { amount: 100, level: "基础" },
    { amount: 110, level: "轻度底部" },
    { amount: 120, level: "中等底部" },
    { amount: 130, level: "深度底部" },
  ];

  let invested = 0;
  let shares = 0;
  const weekRows = [];
  const flows = [];
  const buys = [];

  for (let i = startWeekIndex; i < weeklyCloses.length; i++) {
    const currClose = weeklyCloses[i];
    let tierIndex = averages.findIndex(
      (average) => average[i] === null || currClose >= average[i],
    );
    if (tierIndex < 0) tierIndex = tiers.length - 1;
    const { amount, level } = tiers[tierIndex];

    invested += amount;
    shares += (amount * (1 - FEE_RATE)) / currClose;
    buys.push({ date: weeklyDates[i], price: currClose, amount });
    weekRows.push({
      date: weeklyDates[i],
      amount,
      close: currClose,
      level,
    });
    flows.push({ date: weeklyDates[i], amount: -amount });
  }

  const lastClose = closes.at(-1);
  const value = shares * lastClose;
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const buyHold = lastClose / weeklyCloses[startWeekIndex] - 1;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  const weeks = weekRows.length;

  const amounts = weekRows.map((row) => row.amount);
  const minAmount = Math.min(...amounts);
  const maxAmount = Math.max(...amounts);
  const avgAmount = invested / weeks;

  return {
    name: "我的策略·周线分层梯度定投",
    tag: "周线MA20上100 / 20~60投110 / 60~120投120 / MA120下投130",
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    latest: {
      type: "buy",
      text: `本周定投 ${amounts.at(-1)} 元 · 共 ${weeks} 周 ${invested.toLocaleString("en-US")} 元`,
    },
    stats: [
      statReturn(ret, "定投收益"),
      statAnnual(annualized),
      statProfit(profit),
      { label: "定投起持有", value: pct(buyHold), className: tone(buyHold) },
      { label: "定投周数", value: `${weeks} 周` },
      { label: "平均每周", value: `${avgAmount.toFixed(0)} 元` },
      { label: "定投范围", value: `${minAmount} ~ ${maxAmount} 元` },
    ],
    rows: weekRows
      .slice(-6)
      .reverse()
      .map((row) => ({
        left: row.date,
        center: `周投 ${row.amount} 元 (${row.level})`,
        centerClass:
          row.amount > 100 ? "positive" : "",
        right: pct(lastClose / row.close - 1),
        rightClass: tone(lastClose / row.close - 1),
      })),
  };
}

// NAS100 预设策略方案 - 激进型
function nas100AggressiveCard(ctx) {
  const { symbol } = ctx;
  if (symbol !== "^NDX") return null;

  return {
    name: "🚀 NAS100·激进型",
    tag: "50% 周线分层 + 30% 梯度60 + 20% 梯度90 · 高收益高风险",
    group: "NAS100预设",
    return: null,
    annualized: null,
    profit: null,
    buys: [],
    sells: [],
    latest: {
      type: "info",
      text: "💡 适合50万+资金 · 风险承受能力强 · 追求最大收益",
    },
    stats: [
      { label: "推荐指数", value: "⭐⭐⭐⭐⭐", className: "positive" },
      { label: "适合资金", value: "50万+", className: "" },
      { label: "成本下降", value: "-5% ~ -7%", className: "positive" },
      { label: "收益提升", value: "+2% ~ +4%", className: "positive" },
      { label: "风险等级", value: "⭐⭐⭐⭐⭐", className: "negative" },
      { label: "监控频率", value: "每周1次", className: "" },
    ],
    rows: [
      { left: "配置比例", center: "50% 周线分层梯度定投", right: "核心" },
      { left: "", center: "30% 价格梯度定投（差值60）", right: "增强" },
      { left: "", center: "20% 价格梯度定投（差值90）", right: "保护" },
      {
        left: "优势",
        center: "三重梯度保护 · 自动低买高卖 · 熊市大幅加码",
        right: "",
      },
      {
        left: "风险",
        center: "现金需求高 · 心理波动大 · 需定期监控",
        right: "",
      },
    ],
  };
}

// NAS100 预设策略方案 - 均衡型（最推荐）
function nas100BalancedCard(ctx) {
  const { symbol } = ctx;
  if (symbol !== "^NDX") return null;

  return {
    name: "⭐ NAS100·均衡型（最推荐）",
    tag: "50% 周线分层 + 30% 梯度50 + 20% MA120 · 平衡风险收益",
    group: "NAS100预设",
    return: null,
    annualized: null,
    profit: null,
    buys: [],
    sells: [],
    latest: {
      type: "info",
      text: "💡 适合20-50万资金 · 最平衡的方案 · 普通投资者首选 · 预期年化19.5%-20.5%",
    },
    stats: [
      { label: "推荐指数", value: "⭐⭐⭐⭐⭐ 最推荐", className: "positive" },
      { label: "适合资金", value: "20万 ~ 50万", className: "positive" },
      { label: "成本下降", value: "-3% ~ -4%", className: "positive" },
      { label: "收益提升", value: "+1.5% ~ +2.5%", className: "positive" },
      { label: "风险等级", value: "⭐⭐⭐⭐ 中等", className: "" },
      { label: "监控频率", value: "每月1次", className: "" },
    ],
    rows: [
      { left: "配置比例", center: "50% 周线分层梯度定投", right: "主力" },
      { left: "", center: "30% 价格梯度定投（差值50）", right: "增强" },
      { left: "", center: "20% MA120均线定投", right: "稳定" },
      {
        left: "优势",
        center: "风险可控 · 收益稳定 · 操作简单 · 资金压力适中",
        right: "",
      },
      { left: "风险", center: "相对中等 · 需要定期检查", right: "" },
    ],
  };
}

// NAS100 预设策略方案 - 稳健型
function nas100ConservativeCard(ctx) {
  const { symbol } = ctx;
  if (symbol !== "^NDX") return null;

  return {
    name: "🛡️ NAS100·稳健型",
    tag: "60% 周线分层 + 25% 梯度30 + 15% 固定100 · 低风险稳定增长",
    group: "NAS100预设",
    return: null,
    annualized: null,
    profit: null,
    buys: [],
    sells: [],
    latest: {
      type: "info",
      text: "💡 适合10-20万资金 · 保守投资者首选 · 风险最低 · 预期年化19%-19.5%",
    },
    stats: [
      { label: "推荐指数", value: "⭐⭐⭐⭐", className: "" },
      { label: "适合资金", value: "10万 ~ 20万", className: "" },
      { label: "成本下降", value: "-2% ~ -3%", className: "positive" },
      { label: "收益提升", value: "+1% ~ +1.5%", className: "positive" },
      { label: "风险等级", value: "⭐⭐⭐ 低", className: "" },
      { label: "监控频率", value: "每月1次", className: "" },
    ],
    rows: [
      { left: "配置比例", center: "60% 周线分层梯度定投", right: "主力" },
      { left: "", center: "25% 价格梯度定投（差值30）", right: "增强" },
      { left: "", center: "15% 固定100元定投", right: "稳定" },
      {
        left: "优势",
        center: "波动较小 · 心理压力小 · 现金压力很小 · 易坚持",
        right: "",
      },
      { left: "风险", center: "收益提升有限", right: "" },
    ],
  };
}

// NAS100 预设策略方案 - 专业型
function nas100ProfessionalCard(ctx) {
  const { symbol } = ctx;
  if (symbol !== "^NDX") return null;

  return {
    name: "👑 NAS100·专业型",
    tag: "30% 周线分层 + 25% 梯度60 + 25% 梯度90 + 20% MA交叉 · 最高收益",
    group: "NAS100预设",
    return: null,
    annualized: null,
    profit: null,
    buys: [],
    sells: [],
    latest: {
      type: "info",
      text: "💡 适合100万+资金 · 专业投资者 · 高风险高收益 · 预期年化20%-23%",
    },
    stats: [
      { label: "推荐指数", value: "⭐⭐⭐⭐⭐", className: "positive" },
      { label: "适合资金", value: "100万+", className: "" },
      { label: "成本下降", value: "-6% ~ -8%", className: "positive" },
      { label: "收益提升", value: "+2% ~ +5%", className: "positive" },
      { label: "风险等级", value: "⭐⭐⭐⭐⭐ 极高", className: "negative" },
      { label: "监控频率", value: "每周3-5次", className: "negative" },
    ],
    rows: [
      { left: "配置比例", center: "30% 周线分层梯度定投", right: "灵活" },
      { left: "", center: "25% 价格梯度定投（差值60）", right: "激进" },
      { left: "", center: "25% 价格梯度定投（差值90）", right: "激进" },
      { left: "", center: "20% 均线交叉交易", right: "主动" },
      {
        left: "优势",
        center: "多维度优化 · 成本最优 · 收益最高 · 灵活应对",
        right: "",
      },
      {
        left: "风险",
        center: "现金需求极高 · 需主动交易 · 心理压力大 · 需频繁监控",
        right: "",
      },
    ],
  };
}

// 每日 100 元，每低于 MA20/60/120 一条多投 25 元、每高于一条少投 25 元
function gradientDcaCard(ctx) {
  const { series, start, dates, closes } = ctx;
  const averages = [20, 60, 120].map((period) => sma(closes, period));
  let invested = 0;
  let shares = 0;
  let minAmount = Infinity;
  let maxAmount = -Infinity;
  const dayRows = [];
  const flows = [];
  for (let i = start; i < series.length; i++) {
    const ready = averages.filter((average) => average[i] !== null);
    const below = ready.filter((average) => closes[i] < average[i]).length;
    const amount = DCA_AMOUNT + below * 25 - (ready.length - below) * 25;
    invested += amount;
    shares += (amount * (1 - FEE_RATE)) / closes[i];
    minAmount = Math.min(minAmount, amount);
    maxAmount = Math.max(maxAmount, amount);
    dayRows.push({ date: dates[i], amount, close: closes[i] });
    flows.push({ date: dates[i], amount: -amount });
  }
  const lastClose = closes.at(-1);
  const value = shares * lastClose;
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  const days = dayRows.length;
  return {
    name: "我的策略·均线梯度定投",
    history: () => dcaHistory(ctx, dayRows),
    tag: `每日100元 ± 25×低于/高于MA20·60·120 (${minAmount}~${maxAmount}元)`,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys: dayRows.map((row) => ({ date: row.date, price: row.close })),
    latest: days
      ? {
          type: "buy",
          text: `${days} 个交易日 · 共投入 ${invested.toLocaleString("en-US")} 元 · 日均 ${(invested / days).toFixed(0)} 元`,
        }
      : { type: "hold", text: "所选范围内数据不足" },
    stats: dcaStats(ret, annualized, profit, ctx.buyHold, days, invested),
    rows: dayRows
      .slice(-6)
      .reverse()
      .map((row) => ({
        left: row.date,
        center: `当日投 ${row.amount} 元`,
        centerClass: row.amount > DCA_AMOUNT ? "positive" : "negative",
        right: pct(lastClose / row.close - 1),
        rightClass: tone(lastClose / row.close - 1),
      })),
  };
}

const MA_TIER_DCA_STEPS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const MA_TIER_PERIODS = [20, 60, 120];

// 按 MA20 → MA60 → MA120 顺序判断，首个收盘价不低于的均线决定档位；均线未就绪视为未跌破
function maTierDcaCard(ctx, step) {
  const { start, dates, closes } = ctx;
  const averages = MA_TIER_PERIODS.map((period) => sma(closes, period));
  const buys = [];
  const flows = [];
  let invested = 0;
  let shares = 0;
  for (let i = start; i < closes.length; i++) {
    let tier = averages.findIndex((average) => average[i] === null || closes[i] >= average[i]);
    if (tier < 0) tier = averages.length;
    const amount = DCA_AMOUNT + tier * step;
    invested += amount;
    shares += (amount * (1 - FEE_RATE)) / closes[i];
    buys.push({ date: dates[i], price: closes[i], amount, tier });
    flows.push({ date: dates[i], amount: -amount });
  }
  const lastClose = closes.at(-1);
  const value = shares * lastClose;
  const ret = value / invested - 1;
  const profit = value - invested;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  const zones = ["MA20上方", "MA20~MA60", "MA60~MA120", "MA120下方"];
  const amounts = zones.map((_, tier) => DCA_AMOUNT + tier * step);
  return {
    name: `我的策略·均线分档定投(差值${step})`,
    tag: `MA20上${amounts[0]} / 20~60 ${amounts[1]} / 60~120 ${amounts[2]} / MA120下${amounts[3]}元 · 只买不卖`,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys: buys.map(({ date, price, amount }) => ({ date, price, amount })),
    latest: {
      type: "buy",
      text: `当前${zones[buys.at(-1).tier]} 投 ${buys.at(-1).amount} 元 · 共投入 ${invested.toLocaleString("en-US")} 元 · 日均 ${(invested / buys.length).toFixed(0)} 元`,
    },
    stats: dcaStats(ret, annualized, profit, ctx.buyHold, buys.length, invested),
    rows: buys
      .slice(-6)
      .reverse()
      .map((row) => ({
        left: row.date,
        center: `${zones[row.tier]} 投 ${row.amount} 元`,
        centerClass: row.tier ? "positive" : "",
        right: pct(lastClose / row.price - 1),
        rightClass: tone(lastClose / row.price - 1),
      })),
  };
}

function rsiDcaCard(ctx) {
  const values = rsi(ctx.closes);
  return boostedDcaCard(ctx, "我的策略·RSI超卖加码定投",
    "日线RSI(14)<30 每日投1万元，否则每日投100元 · 只买不卖",
    "超卖加码", (i) => values[i] !== null && values[i] < 30);
}

function weeklyBoostDcaCard(ctx) {
  const { weeklyDates, weeklyCloses } = weeklyCloseSeries(ctx.dates, ctx.closes);
  const ma = sma(weeklyCloses, 120);
  const lastWeekDate = weeklyDates.at(-1);
  const lastDate = new Date(`${lastWeekDate}T00:00:00Z`);
  // Without a subsequent week's bar, wait until the normal final session is over.
  const endDay = ctx.symbol.endsWith("-USD") ? 7 : 5;
  const weekday = lastDate.getUTCDay() || 7;
  const liveToday = ctx.now === null ? null : new Date(ctx.now).toISOString().slice(0, 10);
  const lastConfirmed =
    weekday >= endDay &&
    (liveToday === null ||
      lastWeekDate !== liveToday ||
      ctx.now >= lastDate.getTime() + DAY_MS);
  const signals = new Set(weeklyDates.filter((date, i) =>
    (i < weeklyDates.length - 1 || lastConfirmed) && ma[i] != null && weeklyCloses[i] < ma[i]));
  return boostedDcaCard(ctx, "我的策略·周线MA120加码定投",
    "每日100元，周收盘低于MA120时当日改投1万元 · 只买不卖",
    "周线加码", (i) => signals.has(ctx.dates[i]));
}

function boostedDcaCard(ctx, name, tag, boostLabel, shouldBoost) {
  const { start, dates, closes } = ctx;
  const buys = [];
  const flows = [];
  let invested = 0;
  let shares = 0;
  let boostDays = 0;
  for (let i = start; i < closes.length; i++) {
    const boosted = shouldBoost(i);
    const amount = boosted ? 10000 : DCA_AMOUNT;
    if (boosted) boostDays++;
    invested += amount;
    shares += (amount * (1 - FEE_RATE)) / closes[i];
    buys.push({ date: dates[i], price: closes[i], amount });
    flows.push({ date: dates[i], amount: -amount });
  }
  const lastClose = closes.at(-1);
  const value = shares * lastClose;
  const ret = value / invested - 1;
  const profit = value - invested;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  return {
    name,
    tag,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    latest: {
      type: "buy",
      text: `最近投入 ${buys.at(-1).amount.toLocaleString("en-US")} 元 · ${boostLabel} ${boostDays} 天 · 共投入 ${invested.toLocaleString("en-US")} 元`,
    },
    stats: dcaStats(ret, annualized, profit, ctx.buyHold, buys.length, invested),
    rows: buys
      .slice(-6)
      .reverse()
      .map((row) => ({
        left: row.date,
        center: `${row.amount > DCA_AMOUNT ? boostLabel : "普通定投"} ${row.amount.toLocaleString("en-US")} 元`,
        centerClass: "positive",
        right: pct(lastClose / row.price - 1),
        rightClass: tone(lastClose / row.price - 1),
      })),
  };
}

function weekKey(date) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

// 每个周期（日/周/月）的第一个交易日定投 100 元；用完整历史判断，范围从周期中途开始时不补买
function scheduledDcaCard(ctx, { name, tag, label, periodKey }) {
  const { series, start, dates, closes } = ctx;
  const window = series
    .slice(start)
    .filter((row, offset) => {
      const i = start + offset;
      return i === 0 || periodKey(dates[i - 1]) !== periodKey(row.date);
    });
  const invested = window.length * DCA_AMOUNT;
  const value =
    window.reduce(
      (sum, row) => sum + (DCA_AMOUNT * (1 - FEE_RATE)) / row.close,
      0,
    ) * closes.at(-1);
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const annualized = invested
    ? annualize([
        ...window.map((row) => ({ date: row.date, amount: -DCA_AMOUNT })),
        { date: dates.at(-1), amount: value },
      ])
    : null;
  const buyHold = window.length ? closes.at(-1) / window[0].close - 1 : ctx.buyHold;
  return {
    name,
    tag,
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys: window.map((row) => ({ date: row.date, price: row.close })),
    latest: invested
      ? {
          type: "buy",
          text: `${window[0].date} 起${label} · 共 ${invested.toLocaleString("en-US")} 元`,
        }
      : { type: "hold", text: "所选范围内无定投日" },
    stats: dcaStats(ret, annualized, profit, buyHold, window.length, invested),
    rows: invested
      ? [
          {
            left: `${window[0].date} ~ ${window.at(-1).date}`,
            center: `${label}100元`,
            centerClass: "positive",
            right: pct(ret),
            rightClass: tone(ret),
          },
        ]
      : [],
  };
}

function regularDcaCard(ctx) {
  return scheduledDcaCard(ctx, {
    name: "普通定投·每日100元",
    tag: "每个交易日定投100元",
    label: "每日定投",
    periodKey: (date) => date,
  });
}

function weeklyRegularDcaCard(ctx) {
  return scheduledDcaCard(ctx, {
    name: "普通定投·每周一100元",
    tag: "每周一定投100元（周一休市顺延至本周首个交易日）",
    label: "每周定投",
    periodKey: weekKey,
  });
}

function monthlyRegularDcaCard(ctx) {
  return scheduledDcaCard(ctx, {
    name: "普通定投·每月1号100元",
    tag: "每月1号定投100元（休市顺延至本月首个交易日）",
    label: "每月定投",
    periodKey: (date) => date.slice(0, 7),
  });
}

export function percentileOfSorted(sorted, percent) {
  const position = ((sorted.length - 1) * percent) / 100;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const fraction = position - lower;
  return sorted[lower] * (1 - fraction) + sorted[upper] * fraction;
}

// 156 周均线倍数 ≤ 1 进入底部区开始定投，倍数达到近 4 年 80 分位（顶部区）停止
function btcCard(ctx) {
  const { series, start, dates } = ctx;
  if (ctx.symbol !== "BTC-USD" || series.length < 1200) return null;
  const lenBars = 1092;
  const rankBars = 1460;
  const average = sma(ctx.closes, lenBars);
  const mults = [];
  const sortedMults = [];
  const insertSorted = (value) => {
    let low = 0;
    let high = sortedMults.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (sortedMults[mid] < value) low = mid + 1;
      else high = mid;
    }
    sortedMults.splice(low, 0, value);
  };
  const bands = new Array(series.length).fill(null);
  for (let i = 0; i < series.length; i++) {
    if (average[i] === null) continue;
    const mult = series[i].close / average[i];
    mults.push(mult);
    insertSorted(mult);
    if (mults.length > rankBars) {
      const position = sortedMults.indexOf(mults.shift());
      if (position >= 0) sortedMults.splice(position, 1);
    }
    const topMult =
      sortedMults.length >= Math.round(rankBars * 0.8)
        ? percentileOfSorted(sortedMults, 80)
        : null;
    bands[i] = {
      date: dates[i],
      bottom: average[i],
      top: topMult === null ? null : average[i] * topMult,
      mult,
      zone:
        mult <= 1
          ? "bottom"
          : topMult !== null && mult >= topMult
            ? "top"
            : "middle",
    };
  }
  const buys = [];
  const sells = [];
  const windows = [];
  const transitions = [];
  const flows = [];
  let current = null;
  let active = false;
  let invested = 0;
  let shares = 0;
  for (let i = 0; i < series.length; i++) {
    const band = bands[i];
    if (!band) continue;
    // 底部区开始定投、顶部区才停止，中间区沿用之前的状态
    const wasActive = active;
    if (band.zone === "bottom") active = true;
    else if (band.zone === "top") active = false;
    if (i < start) continue;
    const close = series[i].close;
    if (active !== wasActive) {
      transitions.push({
        type: active ? "bottom" : "top",
        date: band.date,
        mult: band.mult,
      });
      if (!active)
        sells.push({ date: band.date, price: close, action: "stop" });
    }
    if (active) {
      if (!current) current = { start: band.date, days: 0 };
      current.days++;
      invested += DCA_AMOUNT;
      shares += (DCA_AMOUNT * (1 - FEE_RATE)) / close;
      buys.push({ date: band.date, price: close });
      flows.push({ date: band.date, amount: -DCA_AMOUNT });
    } else if (current) {
      windows.push(current);
      current = null;
    }
  }
  if (current) windows.push(current);
  const lastBand = bands.filter(Boolean).at(-1);
  const lastClose = series.at(-1).close;
  const value = shares * lastClose;
  const ret = invested ? value / invested - 1 : null;
  const profit = invested ? value - invested : null;
  const buyHold = buys.length ? lastClose / buys[0].price - 1 : null;
  const annualized = annualize([
    ...flows,
    { date: dates.at(-1), amount: value },
  ]);
  return {
    name: "BTC·156周均线倍数定投",
    tag: "156周均线倍数≤1 日投100元 · 进入顶部区停止",
    group: "定投类",
    return: ret,
    annualized,
    profit,
    buys,
    sells,
    bands: bands.filter(Boolean),
    latestMult: lastBand ? lastBand.mult : null,
    latestZone: lastBand ? lastBand.zone : null,
    latest: invested
      ? {
          type: "buy",
          text: `${windows.length} 段定投窗口 · 共 ${invested} 元`,
        }
      : {
          type: "hold",
          text: "所选范围内无底部区定投机会",
        },
    stats: dcaStats(ret, annualized, profit, buyHold, buys.length, invested),
    rows: transitions
      .slice(-6)
      .reverse()
      .map((transition) => ({
        left: transition.date,
        center:
          transition.type === "bottom"
            ? "进入底部区 · 开始定投"
            : "进入顶部区 · 停止定投",
        centerClass: transition.type === "bottom" ? "positive" : "negative",
        right: `${transition.mult.toFixed(2)} 倍`,
        rightClass: transition.type === "bottom" ? "positive" : "negative",
      })),
  };
}

// 收益率指数等含 0 或负值的序列不能当价格回测
export const backtestable = (series) => series.every((row) => row.close > 0);

export function buildStrategies({
  series,
  windowStart,
  symbol,
  label,
  reference,
  now = Date.now(),
}) {
  if (series.length < 60 || !backtestable(series)) return [];
  const start = series.findIndex((row) => row.date >= windowStart);
  if (start < 0 || series.length - start < 2) return [];
  const dates = series.map((row) => row.date);
  const closes = series.map((row) => row.close);
  const bills = reference["^IRX"]?.length
    ? align(dates, reference["^IRX"])
    : null;
  const windowBills = bills
    ? bills.slice(start).filter((value) => value !== null)
    : [];
  const ctx = {
    series,
    start,
    dates,
    closes,
    symbol,
    label,
    reference,
    now,
    lag91: lagIndex(dates, 91),
    lag365: lagIndex(dates, 365),
    buyHold: closes.at(-1) / closes[start] - 1,
    growth: cashGrowth(dates, bills),
    riskFree: windowBills.length
      ? windowBills.reduce((sum, value) => sum + value, 0) /
        windowBills.length /
        100
      : 0,
  };
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const dif = ema12.map((value, i) => value - ema26[i]);
  const dea = ema(dif, 9);
  const { k, d } = kdj(series);
  const dmi = adx(series);
  const warm = (values) => values.map((value, i) => (i < 33 ? null : value));
  return [
    nas100AggressiveCard(ctx), // 激进型
    nas100BalancedCard(ctx), // 均衡型（最推荐）
    nas100ConservativeCard(ctx), // 稳健型
    nas100ProfessionalCard(ctx), // 专业型
    maDcaCard(
      ctx,
      "我的策略·120均线定投",
      "MA120 · 跌破日定投100元 / 涨回停止",
      120,
    ),
    weeklyMaDcaCard(
      ctx,
      "我的策略·周线120均线定投",
      "周线MA120 · 跌破周定投100元 / 涨回停止",
      120,
    ),
    priceChangeGradientCard(ctx),
    priceChangeGradient20Card(ctx),
    priceChangeGradient30Card(ctx),
    priceChangeGradient40Card(ctx),
    priceChangeGradient50Card(ctx),
    priceChangeGradient60Card(ctx),
    priceChangeGradient70Card(ctx),
    priceChangeGradient80Card(ctx),
    priceChangeGradient90Card(ctx),
    weeklyLayeredGradientCard(ctx),
    maDcaCard(
      ctx,
      "我的策略·20均线定投",
      "MA20 · 跌破日定投100元 / 涨回停止",
      20,
    ),
    maDcaCard(
      ctx,
      "我的策略·60均线定投",
      "MA60 · 跌破日定投100元 / 涨回停止",
      60,
    ),
    gradientDcaCard(ctx),
    ...MA_TIER_DCA_STEPS.map((step) => maTierDcaCard(ctx, step)),
    rsiDcaCard(ctx),
    weeklyBoostDcaCard(ctx),
    regularDcaCard(ctx),
    weeklyRegularDcaCard(ctx),
    monthlyRegularDcaCard(ctx),
    btcCard(ctx),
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
    crossCard(
      ctx,
      "KDJ金叉死叉",
      "K 上穿 D 买入、下穿卖出 (9,3,3) · 资金1万元",
      k, d,
    ),
    crossCard(
      ctx,
      "KDJ金叉死叉·超买超卖过滤",
      "K、D 均低于20时金叉买入，均高于80时死叉卖出 (9,3,3) · 资金1万元",
      k, d,
      { entry: (i) => k[i] < 20 && d[i] < 20, exit: (i) => k[i] > 80 && d[i] > 80 },
    ),
    crossCard(
      ctx,
      "DMI金叉死叉",
      "+DI 上穿 −DI 买入、下穿卖出 (14) · 资金1万元",
      dmi.plus, dmi.minus,
    ),
    crossCard(
      ctx,
      "DMI金叉死叉·ADX过滤",
      "ADX > 25 时 +DI 上穿 −DI 买入，下穿卖出 (14) · 资金1万元",
      dmi.plus, dmi.minus,
      { entry: (i) => dmi.value[i] !== null && dmi.value[i] > 25 },
    ),
    adxCard(ctx, dmi),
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
  ].filter(Boolean).map((card) => {
    if (card.group === "定投类" && !card.history)
      card.history = () => dcaHistory(ctx, card.buys, card.sells);
    return card;
  });
}
