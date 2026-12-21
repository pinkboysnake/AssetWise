export const FUND_SYMBOL = "008163";
const dividendIndices = {
  "000922.CSI": "中证红利",
  "H30269.CSI": "红利低波",
  "000015.SH": "上证红利",
};
export const DIVIDEND_INDICES = Object.keys(dividendIndices);
const featuredStocks = {
  SPCX: "SpaceX",
  TSLA: "特斯拉",
  NVDA: "英伟达",
  ANT: "Anthropic",
  GOOG: "谷歌",
  META: "Meta Platforms",
  CRCL: "Circle",
  HOOD: "Robinhood",
  "000660.KS": "SK 海力士",
  MU: "美光",
  PLTR: "Palantir",
};
export const FEATURED_STOCKS = Object.keys(featuredStocks);
const metalFutures = { "GC=F": "黄金期货", "SI=F": "白银期货" };
export const METAL_FUTURES = Object.keys(metalFutures);

export const SYMBOL_NAMES = {
  [FUND_SYMBOL]: "南方标普红利低波50ETF联接A",
  ...dividendIndices,
  "^NDX": "纳斯达克100指数",
  "^GSPC": "标普500指数",
  "^IRX": "美国3个月短期国债收益率（13周）",
  "^FVX": "美债5年收益率",
  "^TNX": "美债10年收益率",
  "^TYX": "美债30年收益率",
  "^FTSE": "英国富时100指数 (UK100)",
  "^N225": "日经225指数",
  "^KS11": "韩国KOSPI指数",
  AAPL: "苹果",
  MSFT: "微软",
  ...featuredStocks,
  AMZN: "亚马逊",
  AVGO: "博通",
  ASML: "阿斯麦",
  COST: "开市客",
  NFLX: "奈飞",
  AMD: "超威半导体",
  QCOM: "高通",
  CSCO: "思科",
  ADBE: "Adobe",
  PEP: "百事",
  INTC: "英特尔",
  GLD: "黄金",
  ...metalFutures,
  "CL=F": "WTI原油期货",
  "BTC-USD": "比特币",
  "ETH-USD": "以太坊",
  "SOL-USD": "Solana",
  "HYPE32196-USD": "Hyperliquid (HYPE)",
  "DOGE-USD": "狗狗币",
  "PEPE24478-USD": "Pepe",
  "USDT-USD": "泰达币",
  "RWUSD-USD": "RWUSD",
};

const searchAliases = {
  "GC=F": "Gold GC1!",
  "SI=F": "Silver SI1!",
  "^IRX": "美债13周收益率 3个月美债 美国短期国债 T-Bill",
  TSLA: "Tesla",
  NVDA: "NVIDIA",
  GOOG: "Google Alphabet",
  "000660.KS": "SK hynix SK海力士",
  MU: "Micron",
};

export function matchesSymbol(symbol, query) {
  const aliases = searchAliases[symbol] || "";
  const keyword = query.trim().toLowerCase().replace(/[三仨]个月/g, "3个月");
  return `${symbol} ${SYMBOL_NAMES[symbol] || ""} ${aliases}`.toLowerCase().includes(keyword);
}

// 与后端 tasks.SYMBOL_PATTERN 一致（数据库 symbol 列最长 16）
export const isValidSymbol = (value) =>
  value.length <= 16 && /^\^?[A-Z0-9][A-Z0-9.-]{0,14}(=[XF])?$/.test(value);

const tradingViewSymbols = {
  "GC=F": "COMEX:GC1!", "SI=F": "COMEX:SI1!",
  "000660.KS": "KRX:000660", CRCL: "NYSE:CRCL", ANT: "NASDAQ:ANT", SPCX: "NASDAQ:SPCX",
  "^NDX": "NASDAQ:NDX", "^IXIC": "NASDAQ:IXIC", "^GSPC": "SP:SPX",
  "^IRX": "TVC:US03MY", "^FVX": "TVC:US05Y", "^TNX": "TVC:US10Y",
  "^TYX": "TVC:US30Y", "^FTSE": "FTSE:UKX", "^N225": "INDEX:NKY",
  "^KS11": "KRX:KOSPI", "CL=F": "NYMEX:CL1!", "BZ=F": "ICEEUR:BRN1!",
  "DX-Y.NYB": "TVC:DXY", "HYPE32196-USD": "HYPEUSD", "PEPE24478-USD": "PEPEUSD",
};

export function tradingViewChartUrl(symbol, interval) {
  const ticker = tradingViewSymbols[symbol] ?? symbol
    .replace(/^\^/, "").replace(/-USD$/, "USD").replace(/=X$/, "");
  const params = new URLSearchParams({ symbol: ticker, interval: `1${interval}` });
  return `https://www.tradingview.com/chart/?${params}`;
}
