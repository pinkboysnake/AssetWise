import asyncio
import csv
import json
import logging
import math
import re
from bisect import bisect_left, bisect_right, insort
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from functools import lru_cache
from io import StringIO
from time import monotonic
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx
import exchange_calendars as calendars
import pandas as pd

from app.cache import cache, kline_key, quote_key
from app.config import settings
from app.database import load_latest, load_rows, upsert_rows
from app.index_profit import build_index_profit

logger = logging.getLogger(__name__)
SOURCE = "Yahoo Finance"
FUND_SYMBOL = "008163"
FUND_URL = f"https://fund.eastmoney.com/pingzhongdata/{FUND_SYMBOL}.js"
FUND_SOURCE = "天天基金"
CSI_URL = "https://www.csindex.com.cn/csindex-home/perf/index-perf"
CSI_SYMBOLS = {"000922.CSI", "H30269.CSI", "000015.SH"}
CSI_SOURCE = "中证指数"
DAILY_SOURCES = {FUND_SYMBOL: FUND_SOURCE, **dict.fromkeys(CSI_SYMBOLS, CSI_SOURCE)}
KLINE_URL = "https://query1.finance.yahoo.com/v8/finance/chart"
BACKUP_KLINE_URL = "https://query2.finance.yahoo.com/v8/finance/chart"
SPARK_URL = "https://query1.finance.yahoo.com/v7/finance/spark"
SPARK_BATCH = 20  # Yahoo spark 单次最多 20 个标的
LIVE_TTL = 2
MAX_CLOSED_TTL = 60
MARKET_DELAY_MINUTES = 20
CORRELATION_SYMBOLS = (
    "GLD", "^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB", "BZ=F",
    "ETH-USD", "SOL-USD", "HYPE32196-USD", "PEPE24478-USD", "DOGE-USD",
)
CORRELATION_TTL = 300
CORRELATION_CACHE_KEY = "correlation:history:20y:v2"
# =X 外汇，=F 期货（如 CL=F WTI 原油）
SYMBOL_PATTERN = re.compile(r"\^?[A-Z0-9][A-Z0-9.-]{0,14}(?:=[XF])?")
MAX_SYMBOL_LENGTH = 16  # 数据库 symbol 列长度
MAX_BAD_BAR_RATIO = 0.02
BAR_REPAIR_TOLERANCE = 0.01
# 收益率指数可为 0 或负值（如 2020 年 3 月 ^IRX）
YIELD_INDICES = ("^IRX", "^FVX", "^TNX", "^TYX")
PERIOD_DAYS = {
    "1d": 10, "5d": 20, "1mo": 31, "3mo": 93, "6mo": 186,
    "1y": 366, "2y": 732, "3y": 1096, "5y": 1830, "10y": 3660,
    "15y": 5490, "20y": 7320, "25y": 9150, "30y": 10980,
    "ytd": 366, "max": 36500,
}
LONG_PERIODS = {"15y", "20y", "25y", "30y", "max"}
SHORT_PERIODS = {"1d", "5d", "1mo"}
_client = None
_correlation_pending = None
_pending_requests = {}
_history_failures = {}
_latest_observations = {}
_provider_retry_at = 0


class ProviderCooldown(httpx.HTTPError):
    pass


def _create_http_client():
    return httpx.AsyncClient(
        timeout=12.0,
        headers={"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"},
        limits=httpx.Limits(max_connections=24, max_keepalive_connections=12),
    )


def init_http():
    global _client, _provider_retry_at
    _provider_retry_at = 0
    _history_failures.clear()
    _latest_observations.clear()
    _client = _create_http_client()


async def _reset_http_client(broken_client):
    global _client
    if _client is not broken_client:
        return
    _client = _create_http_client()
    try:
        await broken_client.aclose()
    except Exception:
        logger.debug("关闭异常 HTTP 客户端失败", exc_info=True)


def _format_error(exc):
    text = str(exc)
    return text if text else type(exc).__name__


async def close_http():
    global _client
    pending = list(_pending_requests.values())
    for request in pending:
        request.cancel()
    if pending:
        await asyncio.gather(*pending, return_exceptions=True)
    _pending_requests.clear()
    if _client:
        await _client.aclose()
        _client = None


def _period_start(period: str, today) -> str:
    if period == "ytd":
        start = today.replace(month=1, day=1)
    else:
        start = today - timedelta(days=PERIOD_DAYS[period])
    return start.isoformat()


@lru_cache(maxsize=1)
def _us_calendar():
    return calendars.get_calendar("XNYS")


def _market_open(now=None) -> bool:
    now = now or datetime.now(timezone.utc)
    calendar = _us_calendar()
    session = calendar.minute_to_session(pd.Timestamp(now).floor("min"), direction="previous")
    return calendar.session_open(session) <= now <= calendar.session_close(session) + timedelta(minutes=MARKET_DELAY_MINUTES)


def _expected_data_date(symbol, now=None):
    if symbol not in {settings.nas100_symbol, "^GSPC", "^DJI", "^RUT"}:
        if symbol not in settings.nas100_stocks or symbol.startswith("^") or "." in symbol or "=" in symbol or symbol.endswith("-USD"):
            return None
    moment = (now or datetime.now(timezone.utc)) - timedelta(minutes=MARKET_DELAY_MINUTES)
    session = _us_calendar().minute_to_session(pd.Timestamp(moment).floor("min"), direction="previous")
    return session.date().isoformat()


def _is_live(symbol: str) -> bool:
    """美股盘中、加密货币、外汇与期货行情在持续变化"""
    if symbol in DAILY_SOURCES:
        return False
    return _market_open() or "-USD" in symbol or symbol.endswith(("=X", "=F"))


def _valid_symbol(symbol: str) -> bool:
    return len(symbol) <= MAX_SYMBOL_LENGTH and bool(SYMBOL_PATTERN.fullmatch(symbol))


def _freshness_warning(symbol, rows, metadata, now=None):
    now = now or datetime.now(timezone.utc)
    expected = _expected_data_date(symbol, now)
    if expected is None:
        return None
    if rows[-1]["date"][:10] < expected:
        return f"行情落后，预计至少截至 {expected}，实际截至 {rows[-1]['date']}"
    if expected == now.astimezone(ZoneInfo("America/New_York")).date().isoformat() and _market_open(now):
        market_time = (metadata or {}).get("regularMarketTime")
        if not isinstance(market_time, (int, float)) or not math.isfinite(market_time):
            return "数据源未提供有效行情时间，无法确认盘中时效"
        age = now.timestamp() - market_time
        if age < -300 or age > MARKET_DELAY_MINUTES * 60:
            return "行情时间异常或已落后超过20分钟"
    return None


def _observation_key(rows, metadata):
    market_time = (metadata or {}).get("regularMarketTime", 0)
    if not isinstance(market_time, (int, float)) or not math.isfinite(market_time):
        market_time = 0
    return rows[-1]["date"], market_time


def _older_than_known(symbol, rows, metadata):
    known = _latest_observations.get(symbol)
    return known is not None and _observation_key(rows, metadata) < known[0]


def _remember_observation(symbol, rows, metadata):
    if not _older_than_known(symbol, rows, metadata):
        _latest_observations[symbol] = (_observation_key(rows, metadata), rows[-1], metadata)


async def _request_yahoo(url, params):
    global _provider_retry_at
    if monotonic() < _provider_retry_at:
        raise ProviderCooldown("Yahoo Finance 请求过于频繁（429），正在等待重试")
    client = _client
    try:
        # pool 超时短于外层 wait_for(6s)，确保连接池耗尽时能触发 PoolTimeout 并重建客户端
        response = await client.get(url, params=params, timeout=httpx.Timeout(6, connect=3, pool=2))
    except httpx.PoolTimeout:
        logger.warning("Yahoo Finance HTTP 连接池超时，正在重建客户端")
        await _reset_http_client(client)
        raise
    if response.status_code == 429:
        retry_after = response.headers.get("Retry-After", "30")
        try:
            delay = float(retry_after)
        except ValueError:
            try:
                delay = (parsedate_to_datetime(retry_after) - datetime.now(timezone.utc)).total_seconds()
            except (TypeError, ValueError, OverflowError):
                delay = 30
        _provider_retry_at = monotonic() + max(30, delay if math.isfinite(delay) else 30)
        raise ProviderCooldown("Yahoo Finance 请求过于频繁（429），正在等待重试")
    response.raise_for_status()
    return response


async def _fetch_yahoo(symbol: str, period: str, interval: str = "1d", *, base_url=KLINE_URL):
    """从 Yahoo 拉取原始数据（不落库）"""
    if period in LONG_PERIODS:
        # range=max 会被 Yahoo 降级为月线，改用起止时间获取完整日线
        end = datetime.now(timezone.utc)
        start = end - timedelta(days=PERIOD_DAYS[period])
        params = {
            "period1": 0 if period == "max" else int(start.timestamp()),
            "period2": int(end.timestamp()),
            "interval": interval,
        }
    else:
        params = {"range": period, "interval": interval}
    response = await _request_yahoo(f"{base_url}/{quote(symbol, safe='')}", params)
    payload = response.json()
    chart = payload["chart"]
    if chart.get("error") or not chart.get("result"):
        raise ValueError("Provider returned an error")
    instrument = chart["result"][0]
    metadata = instrument["meta"]
    returned = metadata.get("symbol", "").upper()
    # Yahoo 有时把 JPY=X 这类外汇报成 USDJPY=X
    if returned != symbol and not (symbol.endswith("=X") and returned == f"USD{symbol}"):
        raise ValueError("Provider returned a different symbol")
    if metadata.get("dataGranularity", interval) != interval:
        raise ValueError("Provider returned a different interval")
    market_zone = ZoneInfo(metadata.get("exchangeTimezoneName") or "America/New_York")
    timestamps = instrument.get("timestamp") or []
    values = instrument["indicators"]["quote"][0]
    daily = interval == "1d"
    floor = -math.inf if symbol in YIELD_INDICES else 0
    rows = []
    invalid = 0
    for index, timestamp in enumerate(timestamps):
        raw_prices = [values[field][index] for field in ("open", "high", "low", "close")]
        raw_volume = values["volume"][index]
        if timestamp is None or raw_volume is None or any(value is None for value in raw_prices):
            continue
        bar_time = datetime.fromtimestamp(timestamp, market_zone)
        date = bar_time.date().isoformat() if daily else bar_time.isoformat()
        prices = [float(value) for value in raw_prices]
        volume = float(raw_volume)
        open_price, high, low, close_price = prices
        # Yahoo 汇率等数据常见开/收盘价略超出高低点（1% 内），修正而非丢弃
        slack = max(abs(high), abs(low)) * BAR_REPAIR_TOLERANCE
        if not (
            all(math.isfinite(value) for value in [*prices, volume])
            and floor < low <= high
            and low - slack <= min(open_price, close_price)
            and max(open_price, close_price) <= high + slack
            and volume >= 0
        ):
            invalid += 1
            continue
        low = min(low, open_price, close_price)
        high = max(high, open_price, close_price)
        row = {
            "date": date,
            "open": open_price,
            "close": close_price,
            "high": high,
            "low": low,
            "volume": int(volume),
        }
        if not daily:
            row["ts"] = int(timestamp)
        rows.append(row)
    # 个别异常 K 线跳过；异常过多说明整体数据不可信
    if invalid > (invalid + len(rows)) * MAX_BAD_BAR_RATIO:
        raise ValueError("Invalid OHLCV data")
    if invalid:
        logger.warning("%s 跳过 %d 根异常 K 线", symbol, invalid)
    rows = sorted({row["date"]: row for row in rows}.values(), key=lambda row: row["date"])
    if daily:
        today = datetime.now(market_zone).date()
        rows = [row for row in rows if row["date"] <= today.isoformat()]
        if period in ("1d", "5d"):
            rows = rows[-(1 if period == "1d" else 5):]
        else:
            start = _period_start(period, today)
            rows = [row for row in rows if row["date"] >= start]
    if not rows:
        raise ValueError("No market data returned")
    return rows, metadata


async def get_fund_performance(period: str, start: date | None, end: date | None):
    form = {"fundCode": FUND_SYMBOL}
    if start is not None or end is not None:
        if not start or not end or start >= end:
            raise ValueError("请选择完整日期，且开始日期须早于结束日期")
        form.update(startDate=start.strftime("%Y%m%d"), endDate=end.strftime("%Y%m%d"))
    else:
        # 南方基金的 months 参数是区间编号，不是月数。
        periods = {"1mo": "2", "3mo": "3", "6mo": "4", "1y": "5", "max": "7"}
        if period not in periods:
            raise ValueError("不支持的基金收益区间")
        form["months"] = periods[period]

    def series(points):
        values = {}
        for point in points:
            if point["upratio"] in ("", None):
                continue
            day = datetime.strptime(point["fdate"], "%Y%m%d").date().isoformat()
            value = float(point["upratio"])
            if not math.isfinite(value):
                raise ValueError("收益率无效")
            values[day] = value
        if not values:
            raise ValueError("缺少收益数据")
        return [{"time": day, "value": values[day]} for day in sorted(values)]

    try:
        response = await _client.post(
            "https://www.nffund.com/nfwebApi/fund/earningsMovements", data=form
        )
        response.raise_for_status()
        payload = response.json()
        if payload["code"] != "ETS-5BP00000" or payload["data"]["jzzscode"] != "000300.SH":
            raise ValueError("南方基金未返回预期的对比数据")
        data = payload["data"]
        return {
            "fund": series(data["thisfundlist"]),
            "benchmark": series(data["brList"]),
            "csi300": series(data["jzlist"]),
            "drawdown": data.get("maxDrawdown"),
            "days": data.get("maxDrawdownDay"),
        }
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        logger.warning("南方基金收益走势请求失败: %s", exc)
        raise RuntimeError("未能获取南方基金收益走势，请检查日期范围或稍后重试") from exc


async def _csi_points(symbol: str, period: str):
    code = symbol.split(".")[0]
    today = datetime.now(ZoneInfo("Asia/Shanghai")).date()
    # 非交易日起点可能被填入首个交易日的行情，多取一天并裁掉起点。
    start = date.fromisoformat(_period_start(period, today)) - timedelta(days=1)
    response = await _client.get(CSI_URL, params={
        "indexCode": code, "startDate": start.strftime("%Y%m%d"), "endDate": today.strftime("%Y%m%d"),
    })
    response.raise_for_status()
    payload = response.json()
    if payload["code"] != "200" or not payload["data"]:
        raise ValueError("中证指数未返回行情")
    for point in payload["data"]:
        if point["indexCode"] != code:
            raise ValueError("中证指数返回了其他指数")
        day = datetime.strptime(point["tradeDate"], "%Y%m%d").date()
        if not start < day <= today:
            continue
        yield day, point


async def _shared_request(key, fetch, *args):
    pending = _pending_requests.get(key)
    if pending is None or pending.done():
        pending = asyncio.create_task(fetch(*args))
        _pending_requests[key] = pending

        def finish(request):
            if _pending_requests.get(key) is request:
                _pending_requests.pop(key, None)
            if not request.cancelled():
                request.exception()

        pending.add_done_callback(finish)
    return await asyncio.shield(pending)


async def get_csi_pe(symbol: str):
    if symbol not in CSI_SYMBOLS:
        raise ValueError("该标的不支持中证指数估值")
    key = f"csi:pe:10y:{symbol}"
    return await _shared_request(key, _load_csi_pe, symbol, key)


async def _load_csi_pe(symbol, key):
    cached = await cache.get(key)
    if cached:
        return cached
    values = {}
    try:
        async for day, point in _csi_points(symbol, "max"):
            if point.get("peg") is None:
                continue
            pe = float(point["peg"])
            if 0 < pe < math.inf:
                values[day] = pe
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        raise RuntimeError("中证指数 PE 数据获取失败") from exc
    if not values:
        raise RuntimeError("中证指数暂无有效 PE 数据")

    days = sorted(values)
    window = []
    first = 0
    result = {}
    for day in days:
        cutoff = (day.year - 10, day.month, day.day)
        while (days[first].year, days[first].month, days[first].day) <= cutoff:
            window.pop(bisect_left(window, values[days[first]]))
            first += 1
        pe = values[day]
        insort(window, pe)
        result[day.isoformat()] = {
            "pe": pe, "percentile": 100 * bisect_right(window, pe) / len(window),
        }
    await cache.set(key, result, 300)
    return result


INDEX_ETFS = {
    "^NDX": ("united-states", "etf/qqq"),
    "^GSPC": ("united-states", "etf/spy"),
    "^IXIC": ("united-states", "etf/oneq"),
    "^DJI": ("united-states", "etf/dia"),
    "^RUT": ("united-states", "etf/iwm"),
    "^FTSE": ("united-kingdom", "quote/lon/isf"),
    "^N225": ("japan", "quote/tyo/1321"),
    "^KS11": ("south-korea", "quote/krx/226490"),
}
STOCK_EXCHANGES = {
    "KS": ("south-korea", "krx"), "KQ": ("south-korea", "kosdaq"),
    "T": ("japan", "tyo"), "L": ("united-kingdom", "lon"),
    "SS": ("china", "sha"), "SZ": ("china", "she"),
}


async def _valuation_number(url, pattern):
    key = f"valuation:{url}"
    return await _shared_request(key, _load_valuation_number, key, url, pattern)


async def _load_valuation_number(key, url, pattern):
    cached = await cache.get(key)
    if cached is not None:
        return cached
    try:
        response = await _client.get(url, headers={"User-Agent": "AssetWise/1.0"}, follow_redirects=True)
        response.raise_for_status()
        match = re.search(pattern, response.text)
        if not match:
            raise ValueError("缺少估值字段")
        value = float(match[1].replace(",", ""))
        if not math.isfinite(value):
            raise ValueError("无效估值")
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("估值数据获取失败 %s: %s", url, exc)
        return None
    await cache.set(key, value, 900)
    return value


def _valuation_market(symbol: str):
    if not _valid_symbol(symbol):
        raise ValueError("无效标的")
    if symbol in INDEX_ETFS:
        return INDEX_ETFS[symbol]
    elif symbol in CSI_SYMBOLS:
        return "china", None
    elif "." in symbol and symbol.rpartition(".")[2] in STOCK_EXCHANGES:
        code, _, suffix = symbol.rpartition(".")
        market, exchange = STOCK_EXCHANGES[suffix]
        return market, f"quote/{exchange}/{code.lower()}"
    elif re.fullmatch(r"[A-Z]+(?:[.-][AB])?", symbol):
        return "united-states", f"stocks/{symbol.lower().replace('.', '-')}"
    else:
        raise ValueError("暂无该市场估值")

async def get_valuation(symbol: str):
    market, path = _valuation_market(symbol)
    proxy = path.split("/")[-1].upper() if symbol in INDEX_ETFS else None
    bond = _valuation_number(
        f"https://tradingeconomics.com/{market}/government-bond-yield",
        r'"last":(-?[\d.]+),"type":"Bond","name":"[^"]*10Y"',
    )
    pe = None
    if path:
        pe, rate = await asyncio.gather(
            _valuation_number(
                f"https://stockanalysis.com/{path}/",
                r'>PE Ratio</td>\s*<td[^>]*>(-?[\d,.]+)</td>',
            ),
            bond,
        )
    else:
        rate = await bond
    return {"pe": pe, "proxy": proxy, "yield10y": rate, "market": market}


async def _china_yields():
    async def page(n):
        response = await _client.get("https://datacenter-web.eastmoney.com/api/data/v1/get", params={
            "reportName": "RPTA_WEB_TREASURYYIELD", "columns": "SOLAR_DATE,EMM00166466",
            "sortColumns": "SOLAR_DATE", "sortTypes": -1, "pageSize": 500, "pageNumber": n,
        })
        response.raise_for_status()
        return response.json()["result"]

    first = await page(1)
    values = {}
    total = int(first["pages"])
    if not 1 <= total <= 50:
        raise ValueError("国债收益率分页异常")
    for start in range(1, total + 1, 4):
        pages = await asyncio.gather(*(page(n) for n in range(max(2, start), min(start + 4, total + 1))))
        if start == 1:
            pages.insert(0, first)
        for result in pages:
            for row in result["data"]:
                values[row["SOLAR_DATE"][:10]] = row["EMM00166466"]
    return values


async def _international_yields(market):
    code = {"united-kingdom": "GBR", "japan": "JPN", "south-korea": "KOR"}[market]
    response = await _client.get(
        "https://sdmx.oecd.org/public/rest/data/OECD.SDD.STES,DSD_STES@DF_FINMARK,/"
        f"{code}.M.IRLT.PA.....", params={"startPeriod": "1990-01", "format": "csvfile"},
        follow_redirects=True, timeout=25,
    )
    response.raise_for_status()
    values = {}
    for row in csv.DictReader(StringIO(response.text)):
        if row["REF_AREA"] != code or not row["OBS_VALUE"]:
            continue
        start = date.fromisoformat(row["TIME_PERIOD"] + "-01")
        end = (start + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        if end < date.today():
            values[end.isoformat()] = float(row["OBS_VALUE"])
    return values


async def _load_bond_history(key, market):
    try:
        if market == "united-states":
            rows, metadata = await _history("^TNX", "max")
            values = {row["date"]: row["close"] for row in rows}
            source = metadata.get("source") or SOURCE
        elif market == "china":
            values = await _china_yields()
            source = "东方财富"
        else:
            values = await _international_yields(market)
            source = "OECD 月均"
        series = [{"date": day, "value": value} for day, value in sorted(values.items())
                  if isinstance(value, (int, float)) and math.isfinite(value)]
        if not series:
            raise ValueError("未返回有效利率")
    except (httpx.HTTPError, ValueError, KeyError, TypeError, RuntimeError, csv.Error) as exc:
        logger.warning("%s 历史国债收益率获取失败: %s", market, exc)
        raise RuntimeError("无法获取对应市场的历史国债收益率") from exc
    result = {"market": market, "source": source, "series": series,
              "monthly": market not in ("china", "united-states")}
    await cache.set(key, result, 3600)
    return result


async def get_bond_history(symbol: str):
    market, _ = _valuation_market(symbol)
    key = f"valuation:10y:{market}"
    cached = await cache.get(key)
    if cached:
        return cached
    return await _shared_request(key, _load_bond_history, key, market)


INDEX_PE_PAGES = {
    "^NDX": "nasdaq-100", "^GSPC": "sp-500", "^DJI": "dow-jones", "^RUT": "russell-2000",
}


def _annual_income(html):
    periods = re.search(r'overviewPeriods:\{[^}]*?fiscalYear:(\[[^]]+\])', html)
    income = re.search(r'\bnetinccmn:(\[[^]]+\])', html)
    if not periods or not income:
        raise ValueError("缺少财报年度或净利润")
    years = json.loads(periods[1])
    amounts = json.loads(income[1])
    if len(years) != len(amounts):
        raise ValueError("财报年度与净利润不匹配")
    prior = re.search(r'prior:\{[^}]*?\bnetinccmn:\[(-?\d+(?:\.\d+)?)\][^}]*\},priorFiscalYear:\["(\d{4})"\]', html)
    if prior and prior[2] not in years:
        years.append(prior[2])
        amounts.append(float(prior[1]))
    return {
        str(year): amount for year, amount in zip(years, amounts)
        if re.fullmatch(r"\d{4}", str(year)) and type(amount) in (int, float) and math.isfinite(amount)
    }


def _financial_pe(html):
    dates = re.search(r'overviewPeriods:\{datekey:(\[[^]]+\])', html)
    ratios = re.search(r'\bdata:\{pe:(\[[^]]+\])', html)
    if not dates or not ratios:
        return {}
    days = json.loads(dates[1])
    values = json.loads(ratios[1])
    if len(days) != len(values):
        raise ValueError("财报日期与 PE 不匹配")
    result = {
        day: pe for day, pe in zip(days, values)
        if isinstance(day, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day)
        and type(pe) in (int, float) and 0 < pe < math.inf
    }
    latest = re.search(r'ttm:\{datekey:"(\d{4}-\d{2}-\d{2})",pe:([\d.]+),', html)
    if latest and 0 < float(latest[2]) < math.inf:
        result[latest[1]] = float(latest[2])
    return result


def _monthly_pe(html):
    series = re.search(r'\bdetailPE_data\s*=\s*\[([^;]+)\]\s*;', html)
    if not series:
        raise ValueError("缺少月度 PE 序列")
    # Date.UTC 的月份从 0 开始。
    points = re.findall(r'Date\.UTC\((\d{4}),\s*(1[01]|\d),\s*1\),\s*([\d.]+)\]', series[1])
    return {f"{year}-{int(month) + 1:02d}": float(pe)
            for year, month, pe in points if 0 < float(pe) < math.inf}


async def get_annual_earnings(symbol: str):
    _, path = _valuation_market(symbol)
    if symbol in INDEX_PE_PAGES:
        url = f"https://worldperatio.com/index/{INDEX_PE_PAGES[symbol]}/"
        source = f"World PE Ratio（{path.split('/')[-1].upper()}）"
        kind = "pe"
    elif symbol in INDEX_ETFS or symbol in CSI_SYMBOLS:
        raise ValueError("暂无该指数的历史盈利来源")
    else:
        url = f"https://stockanalysis.com/{path}/financials/"
        source = "Stock Analysis 年度财报"
        kind = "income"
    key = f"earnings:annual:v3:{symbol}"
    return await _shared_request(key, _load_annual_earnings, key, url, source, kind)


async def _load_annual_earnings(key, url, source, kind):
    cached = await cache.get(key)
    if cached:
        return cached
    try:
        response = await _client.get(url, headers={"User-Agent": "AssetWise/1.0"}, follow_redirects=True)
        response.raise_for_status()
        if kind == "pe":
            history = _monthly_pe(response.text)
            values = {month[:4]: pe for month, pe in history.items() if month.endswith("-12")}
        else:
            values = _annual_income(response.text)
            try:
                history = _financial_pe(response.text)
            except (ValueError, OverflowError) as exc:
                logger.warning("历史 PE 解析失败 %s: %s", url, exc)
                history = {}
        if not values:
            raise ValueError("无有效年度数据")
    except (httpx.HTTPError, ValueError, OverflowError) as exc:
        logger.warning("年度盈利数据获取失败 %s: %s", url, exc)
        raise RuntimeError("暂时无法获取年度盈利数据") from exc
    result = {"kind": kind, "source": source, "values": values, "peHistory": history}
    if kind == "income":
        currency = re.search(r'details:\{[^}]*?\bcurrency:"([A-Z]{3})"', response.text)
        result["currency"] = currency[1] if currency else None
    await cache.set(key, result, 6 * 3600)
    return result


async def _load_index_profit(key, symbol, last_year):
    try:
        result = await build_index_profit(_client, symbol, last_year, get_annual_earnings)
    except RuntimeError as exc:
        # 汇总任务可能在两次轮询之间失败，下一次请求也要能读到失败原因。
        await cache.set(key, {"error": str(exc)}, 60)
        raise
    ttl = 300 if result.get("warning") else (6 * 3600 if result["points"] else 1800)
    await cache.set(key, result, ttl)
    return result


async def get_index_profit(symbol: str, *, cached_only=False):
    if symbol not in INDEX_ETFS and symbol not in CSI_SYMBOLS:
        raise ValueError("暂无该指数历史成分名单")
    last_year = date.today().year - 1
    key = f"profit:members:v3:{symbol}:{last_year}"
    cached = await cache.get(key)
    if cached and cached.get("error"):
        raise RuntimeError(cached["error"])
    if cached is not None or cached_only:
        return cached
    # 首次汇总可能超过单次 HTTP 请求时限，后续轮询共享同一任务。
    try:
        return await asyncio.wait_for(
            _shared_request(key, _load_index_profit, key, symbol, last_year), timeout=5,
        )
    except asyncio.TimeoutError:
        return {"pending": True}


async def _fetch_csi(symbol: str, period: str):
    rows = {}
    incomplete = []
    async for day, point in _csi_points(symbol, period):
        if point["open"] is None:
            if point["tradingVol"]:
                incomplete.append(day)
            continue
        opening, high, low, close, volume = (
            float(point[field]) for field in ("open", "high", "low", "close", "tradingVol")
        )
        if not (0 < low <= opening <= high < math.inf and low <= close <= high and 0 <= volume < math.inf):
            raise ValueError(f"{day} 指数行情无效")
        rows[day] = {"date": day.isoformat(), "open": opening, "high": high, "low": low,
                     "close": close, "volume": int(volume)}
    if not rows:
        raise ValueError("所选范围内没有指数日线")
    metadata = {"source": CSI_SOURCE}
    if incomplete:
        metadata["history_warning"] = f"{min(incomplete)} 至 {max(incomplete)} 部分日期缺少完整日线，已跳过"
    return _clip([rows[day] for day in sorted(rows)], period, symbol), metadata


async def _fetch_fund_nav(period: str):
    response = await _client.get(FUND_URL)
    response.raise_for_status()
    match = re.search(r"\bData_netWorthTrend\s*=\s*(\[.*?\])\s*;", response.text, re.S)
    if not match:
        raise ValueError("天天基金未返回单位净值")
    zone = ZoneInfo("Asia/Shanghai")
    today = datetime.now(zone).date().isoformat()
    values = {}
    for point in json.loads(match[1]):
        date = datetime.fromtimestamp(point["x"] / 1000, zone).date().isoformat()
        nav = point["y"]
        if not math.isfinite(nav) or nav <= 0:
            raise ValueError(f"{date} 单位净值无效")
        if date <= today:
            values[date] = nav
    # 场外基金每天仅有一个净值，沿用行情行结构供缓存和周期聚合使用。
    rows = [
        {"date": date, "open": nav, "high": nav, "low": nav, "close": nav, "volume": 0}
        for date, nav in sorted(values.items())
    ]
    rows = _clip(rows, period, FUND_SYMBOL)
    if not rows:
        raise ValueError("所选范围内没有基金净值")
    return rows, {"source": FUND_SOURCE}


def _clip(rows: list[dict], period: str, symbol: str = "") -> list[dict]:
    """按标的所在时区裁剪日线"""
    if period in ("1d", "5d"):
        return rows[-(1 if period == "1d" else 5):]
    zone = ZoneInfo("Asia/Shanghai" if symbol in DAILY_SOURCES else "America/New_York")
    start = _period_start(period, datetime.now(zone).date())
    return [row for row in rows if row["date"] >= start]


def _market_cache_entry(rows, metadata, is_live):
    return {
        "rows": rows,
        "metadata": metadata,
        "fetched_at": datetime.now(timezone.utc).timestamp(),
        "date": datetime.now(ZoneInfo("America/New_York")).date().isoformat(),
        "live": is_live,
    }


def _read_market_cache(entry, ttl, is_live):
    if not isinstance(entry, dict) or entry.get("live") != is_live:
        return None
    if entry.get("date") != datetime.now(ZoneInfo("America/New_York")).date().isoformat():
        return None
    rows = entry.get("rows")
    fetched_at = entry.get("fetched_at")
    if not isinstance(rows, list) or not rows or not isinstance(fetched_at, (int, float)):
        return None
    age = datetime.now(timezone.utc).timestamp() - fetched_at
    if not math.isfinite(age) or age < 0 or age >= ttl:
        return None
    return rows, entry.get("metadata")


async def _history(symbol: str, period: str, interval: str = "1d", *, force_refresh=False):
    """带 Redis + 数据库缓存的行情读取"""
    if period not in PERIOD_DAYS:
        raise ValueError("Unsupported period")
    symbol = symbol.upper()
    if not _valid_symbol(symbol):
        raise ValueError("Invalid symbol")
    if symbol == FUND_SYMBOL and interval != "1d":
        raise ValueError("场外基金仅提供每日单位净值")
    if symbol in CSI_SYMBOLS and interval != "1d":
        raise ValueError("中证指数仅提供日线")

    is_live = _is_live(symbol)
    ttl_short = LIVE_TTL if is_live else min(settings.redis_ttl_short, MAX_CLOSED_TTL)
    ttl_long = LIVE_TTL if is_live else min(settings.redis_ttl_long, MAX_CLOSED_TTL)
    ttl = ttl_short if period in SHORT_PERIODS else ttl_long
    cached = _read_market_cache(
        await cache.get(kline_key(symbol, period, interval)), ttl, is_live,
    )
    if cached and not force_refresh and not _freshness_warning(symbol, *cached) and not _older_than_known(symbol, *cached):
        if interval == "1d":
            _remember_observation(symbol, *cached)
        return cached
    key = kline_key(symbol, period, interval)
    return await _shared_request(key, _load_history, symbol, period, interval, ttl, is_live)


async def _load_history(symbol, period, interval, ttl, is_live):
    key = kline_key(symbol, period, interval)
    failure = _history_failures.get(key)
    if failure and monotonic() < failure["retry_at"]:
        return await _history_fallback(symbol, period, interval, failure)

    source = DAILY_SOURCES.get(symbol, SOURCE)
    error = RuntimeError(f"{source} 暂时无法提供该标的行情，请稍后重试")
    candidate = (failure or {}).get("candidate")
    urls = (KLINE_URL, BACKUP_KLINE_URL)
    if symbol in DAILY_SOURCES:
        urls = (FUND_URL if symbol == FUND_SYMBOL else CSI_URL,)
    for base_url in urls:
        try:
            if base_url == FUND_URL:
                request = _fetch_fund_nav(period)
            elif base_url == CSI_URL:
                request = _fetch_csi(symbol, period)
            elif base_url == KLINE_URL:
                request = _fetch_yahoo(symbol, period, interval)
            else:
                request = _fetch_yahoo(symbol, period, interval, base_url=base_url)
            rows, metadata = await asyncio.wait_for(request, timeout=6)
        except (
            asyncio.TimeoutError,
            httpx.HTTPError,
            ValueError,
            TypeError,
            KeyError,
            IndexError,
            AttributeError,
            OverflowError,
            OSError,
        ) as exc:
            # Python 3.10 中 asyncio.TimeoutError 不属于 OSError，且 str() 为空
            if isinstance(exc, asyncio.TimeoutError):
                exc = RuntimeError(f"{source} 请求超时")
            error = exc
            logger.warning("%s request failed for %s: %s", source, symbol, _format_error(exc))
            if isinstance(exc, ProviderCooldown):
                break
            continue
        metadata = {**(metadata or {}), "fetched_at": datetime.now(timezone.utc).isoformat()}
        warning = _freshness_warning(symbol, rows, metadata)
        if interval == "1d" and _older_than_known(symbol, rows, metadata):
            warning = "数据源返回了早于已确认行情的记录"
        if warning:
            error = RuntimeError(warning)
            metadata["freshness_warning"] = warning
            if candidate is None or _observation_key(rows, metadata) >= _observation_key(*candidate):
                candidate = rows, metadata
            continue
        if interval == "1d":
            _remember_observation(symbol, rows, metadata)
            try:
                await asyncio.wait_for(upsert_rows(symbol, rows), timeout=3)
            except Exception:
                logger.exception("行情已获取但数据库保存失败: %s", symbol)
                metadata["persistence_warning"] = "行情已更新，但本地保存失败"
        _history_failures.pop(key, None)
        await cache.set(key, _market_cache_entry(rows, metadata, is_live), ttl)
        return rows, metadata

    attempts = (failure or {}).get("attempts", 0) + 1
    delay = min(60, 5 * 2 ** min(attempts - 1, 4))
    failure = {
        "retry_at": max(monotonic() + delay, 0 if symbol in DAILY_SOURCES else _provider_retry_at),
        "attempts": attempts,
        "error": _format_error(error),
        "candidate": candidate,
    }
    _history_failures[key] = failure
    return await _history_fallback(symbol, period, interval, failure)


async def _history_fallback(symbol, period, interval, failure):
    fallback = []
    if interval == "1d":
        today = datetime.now(ZoneInfo("America/New_York")).date()
        try:
            if period in LONG_PERIODS:
                request = load_rows(symbol, start=_period_start(period, today))
            else:
                request = load_latest(symbol, 2600)
            fallback = await asyncio.wait_for(request, timeout=3)
        except Exception:
            logger.exception("行情回退读取数据库失败: %s", symbol)
        fallback = _clip(fallback, period, symbol) if fallback else []
    metadata = {"database_fallback": True}
    candidate = failure.get("candidate")
    if candidate and (not fallback or candidate[0][-1]["date"] > fallback[-1]["date"]):
        fallback, candidate_metadata = candidate
        metadata = {**candidate_metadata, "provider_stale": True}
    known = _latest_observations.get(symbol) if interval == "1d" else None
    if known and (not fallback or known[1]["date"] >= fallback[-1]["date"]):
        merged = {row["date"]: row for row in fallback}
        merged[known[1]["date"]] = known[1]
        fallback = _clip([merged[date] for date in sorted(merged)], period, symbol)
        metadata = {**(known[2] or {}), "last_success_fallback": True}
    if fallback:
        return fallback, {
            **metadata,
            "retry_after": max(1, math.ceil(failure["retry_at"] - monotonic())),
            "failure_reason": failure["error"],
        }
    if "429" in failure["error"]:
        raise RuntimeError(failure["error"])
    source = DAILY_SOURCES.get(symbol, SOURCE)
    raise RuntimeError(f"{source} 暂时无法提供该标的行情，请稍后重试")


def _data_status(rows, metadata, symbol):
    metadata = metadata or {}
    is_fallback = bool(metadata.get("database_fallback") or metadata.get("last_success_fallback") or metadata.get("provider_stale"))
    data_date = rows[-1]["date"]
    market_time = metadata.get("regularMarketTime")
    freshness_warning = metadata.get("freshness_warning") or _freshness_warning(symbol, rows, metadata)
    warning = freshness_warning
    if metadata.get("database_fallback"):
        source = "Database cache"
        warning = f"行情源暂不可用，显示本地历史数据（截至 {data_date}）"
    elif metadata.get("last_success_fallback"):
        source = "Last known good"
        warning = f"行情更新失败，保留上次成功行情（截至 {data_date}）"
    else:
        source = metadata.get("source", SOURCE)
    warning = warning or metadata.get("persistence_warning") or metadata.get("history_warning")
    return {
        "source": source,
        "data_date": data_date,
        "market_time": datetime.fromtimestamp(market_time, timezone.utc).isoformat() if market_time is not None else None,
        "is_fallback": is_fallback,
        "is_stale": is_fallback or bool(freshness_warning),
        "expected_date": _expected_data_date(symbol),
        "checked_at": metadata.get("fetched_at"),
        "retry_after": metadata.get("retry_after", 0),
        "warning": warning,
    }


async def get_latest_nas100_data():
    rows, metadata = await _history(settings.nas100_symbol, "5d")
    latest = rows[-1]
    return {
        "symbol": settings.nas100_symbol,
        "price": latest["close"],
        "high": latest["high"],
        "low": latest["low"],
        "open": latest["open"],
        "volume": latest["volume"],
        "date": latest["date"],
        **_data_status(rows, metadata, settings.nas100_symbol),
        "interval": "1d",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


async def get_stock_data(symbol: str, period: str = "1mo", interval: str = "1d"):
    rows, _ = await _history(symbol, period, interval)
    return rows


async def get_stock_snapshot(symbol: str, period: str = "1mo", interval: str = "1d", *, force_refresh=False):
    rows, metadata = await _history(symbol, period, interval, force_refresh=force_refresh)
    return {
        "symbol": symbol.upper(),
        "period": period,
        "data": rows,
        "count": len(rows),
        **_data_status(rows, metadata, symbol.upper()),
    }


async def get_correlation_history():
    global _correlation_pending
    cached = await cache.get(CORRELATION_CACHE_KEY)
    if cached:
        return cached
    if _correlation_pending is None or _correlation_pending.done():
        _correlation_pending = asyncio.create_task(_load_correlation_history())
    return await asyncio.shield(_correlation_pending)


async def _load_correlation_history():
    start = (
        datetime.now(ZoneInfo("America/New_York")).date()
        - timedelta(days=PERIOD_DAYS["20y"] + 7)
    ).isoformat()
    results = await asyncio.gather(
        *(get_stock_data(symbol, "max") for symbol in CORRELATION_SYMBOLS),
        return_exceptions=True,
    )
    history = {}
    errors = {}
    for symbol, result in zip(CORRELATION_SYMBOLS, results):
        if isinstance(result, BaseException):
            errors[symbol] = str(result) or "行情请求失败"
            continue
        rows = [
            {"date": row["date"], "close": row["close"]}
            for row in result if row["date"] >= start
        ]
        if rows:
            history[symbol] = rows
        else:
            errors[symbol] = "暂无可用日线数据"
    response = {
        "status": "success",
        "history": history,
        "errors": errors,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }
    if history and not errors:
        await cache.set(CORRELATION_CACHE_KEY, response, CORRELATION_TTL)
    return response


async def _fetch_spark(symbols: list[str], period: str) -> dict[str, tuple[list[dict], dict]]:
    """一次请求获取多个标的的日线收盘价（行只含 date/close）"""
    response = await _request_yahoo(
        SPARK_URL,
        {"symbols": ",".join(symbols), "range": period, "interval": "1d"},
    )
    wanted = set(symbols)
    result = {}
    for item in response.json()["spark"]["result"] or []:
        data = item["response"][0]
        meta = data["meta"]
        symbol = str(item.get("symbol", "")).upper()
        if symbol not in wanted or meta.get("dataGranularity") != "1d":
            continue
        zone = ZoneInfo(meta.get("exchangeTimezoneName") or "America/New_York")
        today = datetime.now(zone).date().isoformat()
        closes = data["indicators"]["quote"][0].get("close") or []
        floor = -math.inf if symbol in YIELD_INDICES else 0
        rows = {}
        for timestamp, close in zip(data.get("timestamp") or [], closes):
            if timestamp is None or close is None or not math.isfinite(close) or close <= floor:
                continue
            date = datetime.fromtimestamp(timestamp, zone).date().isoformat()
            if date <= today:
                rows[date] = {"date": date, "close": float(close)}
        if rows:
            result[symbol] = [rows[date] for date in sorted(rows)], {
                **meta, "fetched_at": datetime.now(timezone.utc).isoformat(),
            }
    return result


async def get_quotes_batch(symbols: list[str], period: str = "5d"):
    """批量获取多只股票最近行情，返回 {symbol: rows}"""
    symbols = list(dict.fromkeys(filter(_valid_symbol, symbols)))
    quotes = {}
    if period in SHORT_PERIODS:
        missing = []
        candidates = [s for s in symbols if s not in DAILY_SOURCES]
        entries = await cache.get_many([quote_key(s, period) for s in candidates]) if candidates else []
        for symbol, entry in zip(candidates, entries):
            is_live = _is_live(symbol)
            ttl = LIVE_TTL if is_live else min(settings.redis_ttl_short, MAX_CLOSED_TTL)
            cached = _read_market_cache(entry, ttl, is_live)
            if cached and not _freshness_warning(symbol, *cached) and not _older_than_known(symbol, *cached):
                quotes[symbol] = cached
            else:
                missing.append(symbol)
        for start in range(0, len(missing), SPARK_BATCH):
            try:
                fetched = await _fetch_spark(missing[start:start + SPARK_BATCH], period)
            except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, OSError) as exc:
                logger.warning("Yahoo 批量行情失败，改为逐个获取: %s", _format_error(exc))
                continue
            for symbol, (rows, metadata) in fetched.items():
                if _freshness_warning(symbol, rows, metadata) or _older_than_known(symbol, rows, metadata):
                    continue
                quotes[symbol] = rows, metadata
                is_live = _is_live(symbol)
                ttl = LIVE_TTL if is_live else min(settings.redis_ttl_short, MAX_CLOSED_TTL)
                await cache.set(quote_key(symbol, period), _market_cache_entry(rows, metadata, is_live), ttl)

    semaphore = asyncio.Semaphore(8)

    async def worker(symbol):
        async with semaphore:
            try:
                snapshot = await _history(symbol, period)
                return symbol, snapshot
            except Exception as exc:
                logger.warning("批量行情获取失败 %s: %s", symbol, exc)
                return symbol, None

    rest = [symbol for symbol in symbols if symbol not in quotes]
    results = await asyncio.gather(*(worker(s) for s in rest))
    quotes.update({s: r for s, r in results if r})
    return {
        symbol: [*rows[:-1], {**rows[-1], **_data_status(rows, metadata, symbol)}]
        for symbol, (rows, metadata) in quotes.items()
    }


async def refresh_nas100_snapshot():
    try:
        snapshot = await get_stock_snapshot(settings.nas100_symbol, "5d", force_refresh=True)
        if snapshot["warning"]:
            logger.warning("NAS100 定时核验异常: %s", snapshot["warning"])
        return snapshot
    except RuntimeError as exc:
        logger.warning("NAS100 定时核验失败: %s", exc)
        return None


async def fetch_nas100_data_task():
    try:
        index = await get_latest_nas100_data()
        stocks = {}
        errors = {}
        for symbol in settings.nas100_stocks:
            try:
                stocks[symbol] = (await get_stock_data(symbol, "1d"))[-1]
            except (RuntimeError, ValueError) as exc:
                errors[symbol] = str(exc)
        return {
            "status": "partial" if errors else "success",
            "source": SOURCE,
            "nas100": index,
            "stocks": stocks,
            "errors": errors,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    except (RuntimeError, ValueError) as exc:
        logger.error("Scheduled market data fetch failed: %s", exc)
        return {
            "status": "error",
            "source": SOURCE,
            "message": str(exc),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
