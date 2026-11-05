import asyncio
import logging
import math
import re
from datetime import datetime, time, timedelta, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx

from app.cache import cache, kline_key, quote_key
from app.config import settings
from app.database import load_latest, load_rows, upsert_rows

logger = logging.getLogger(__name__)
SOURCE = "Yahoo Finance"
KLINE_URL = "https://query1.finance.yahoo.com/v8/finance/chart"
SPARK_URL = "https://query1.finance.yahoo.com/v7/finance/spark"
SPARK_BATCH = 20  # Yahoo spark 单次最多 20 个标的
LIVE_TTL = 2
CORRELATION_SYMBOLS = ("GLD", "^GSPC", "^NDX", "BTC-USD", "^IRX", "DX-Y.NYB", "BZ=F")
CORRELATION_TTL = 300
CORRELATION_CACHE_KEY = "correlation:history:20y:v1"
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
    "20y": 7320, "ytd": 366, "max": 36500,
}
SHORT_PERIODS = {"1d", "5d", "1mo"}
TINY_PERIODS = {"1d", "5d"}
_client = None
_correlation_pending = None
# 标的 -> 非盘中抓取所确认的最新日期；盘中写入库的末行只是快照，不是收盘价
_final_dates: dict[str, str] = {}


def init_http():
    global _client
    _client = httpx.AsyncClient(
        timeout=12.0,
        headers={"User-Agent": "Mozilla/5.0", "Accept-Encoding": "gzip"},
        limits=httpx.Limits(max_connections=24, max_keepalive_connections=12),
    )


async def close_http():
    global _client
    if _client:
        await _client.aclose()
        _client = None


def _period_start(period: str, today) -> str:
    if period == "ytd":
        start = today.replace(month=1, day=1)
    else:
        start = today - timedelta(days=PERIOD_DAYS[period])
    return start.isoformat()


def _market_open() -> bool:
    """美股交易时段: 周一至周五 9:30-16:00 (纽约时间)"""
    now = datetime.now(ZoneInfo("America/New_York"))
    if now.weekday() >= 5:
        return False
    return time(9, 30) <= now.time() <= time(16, 0)


def _is_live(symbol: str) -> bool:
    """美股盘中、加密货币、外汇与期货行情在持续变化"""
    return _market_open() or "-USD" in symbol or symbol.endswith(("=X", "=F"))


def _valid_symbol(symbol: str) -> bool:
    return len(symbol) <= MAX_SYMBOL_LENGTH and bool(SYMBOL_PATTERN.fullmatch(symbol))


async def _fetch_yahoo(symbol: str, period: str, interval: str = "1d"):
    """从 Yahoo 拉取原始数据（不落库）"""
    if period in ("20y", "max"):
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
    response = await _client.get(
        f"{KLINE_URL}/{quote(symbol, safe='')}",
        params=params,
    )
    response.raise_for_status()
    payload = response.json()
    chart = payload["chart"]
    if chart.get("error") or not chart.get("result"):
        raise ValueError("Provider returned an error")
    instrument = chart["result"][0]
    metadata = instrument["meta"]
    if metadata.get("symbol", "").upper() != symbol:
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


def _clip(rows: list[dict], period: str) -> list[dict]:
    """按周期裁剪数据库读出的行"""
    if period in ("1d", "5d"):
        return rows[-(1 if period == "1d" else 5):]
    start = _period_start(period, datetime.now(ZoneInfo("America/New_York")).date())
    return [row for row in rows if row["date"] >= start]


async def _history(symbol: str, period: str, interval: str = "1d"):
    """带 Redis + 数据库缓存的行情读取"""
    if period not in PERIOD_DAYS:
        raise ValueError("Unsupported period")
    symbol = symbol.upper()
    if not _valid_symbol(symbol):
        raise ValueError("Invalid symbol")

    cached = await cache.get(kline_key(symbol, period, interval))
    if cached:
        return cached, None

    today = datetime.now(ZoneInfo("America/New_York")).date()
    stale_limit = (today - timedelta(days=3)).isoformat()
    is_live = _is_live(symbol)
    ttl_short = LIVE_TTL if is_live else settings.redis_ttl_short
    ttl_long = LIVE_TTL if is_live else settings.redis_ttl_long
    daily = interval == "1d"

    if daily and not is_live and period in TINY_PERIODS:
        db_rows = await load_latest(symbol, 5)
        needed = 1 if period == "1d" else 5
        if (
            db_rows
            and db_rows[-1]["date"] >= stale_limit
            and _final_dates.get(symbol) == db_rows[-1]["date"]
            and len(db_rows) >= needed
        ):
            rows = _clip(db_rows, period)
            if rows:
                await cache.set(kline_key(symbol, period, interval), rows, ttl_short)
                return rows, None
    elif daily and not is_live and period != "max":
        start = _period_start(period, today)
        db_rows = await load_rows(symbol, start=start)
        covered = db_rows and db_rows[0]["date"] <= start
        if (
            db_rows
            and db_rows[-1]["date"] >= stale_limit
            and _final_dates.get(symbol) == db_rows[-1]["date"]
            and covered
        ):
            await cache.set(kline_key(symbol, period, interval), db_rows, ttl_long)
            return db_rows, None

    try:
        rows, metadata = await _fetch_yahoo(symbol, period, interval)
    except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, OSError) as exc:
        logger.warning("Yahoo Finance request failed for %s: %s", symbol, exc)
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429:
            raise RuntimeError("Yahoo Finance 请求过于频繁（429），请稍后重试") from exc
        if not daily:
            raise RuntimeError("Yahoo Finance 暂时无法提供该标的行情，请稍后重试") from exc
        if period in ("20y", "max"):
            fallback = await load_rows(symbol, start=_period_start(period, today))
        else:
            fallback = await load_latest(symbol, 2600)
        if fallback:
            fallback = _clip(fallback, period)
            if fallback:
                logger.info("Yahoo 失败，使用数据库存量数据: %s %s", symbol, period)
                return fallback, None
        raise RuntimeError("Yahoo Finance 暂时无法提供该标的行情，请稍后重试") from exc

    if daily:
        await upsert_rows(symbol, rows)
        if not is_live:
            _final_dates[symbol] = rows[-1]["date"]
    ttl = ttl_short if period in SHORT_PERIODS else ttl_long
    await cache.set(kline_key(symbol, period, interval), rows, ttl)
    return rows, metadata


async def get_latest_nas100_data():
    rows, metadata = await _history(settings.nas100_symbol, "5d")
    latest = rows[-1]
    market_time = None
    if metadata and metadata.get("regularMarketTime") is not None:
        market_time = datetime.fromtimestamp(metadata["regularMarketTime"], timezone.utc).isoformat()
    return {
        "symbol": settings.nas100_symbol,
        "price": latest["close"],
        "high": latest["high"],
        "low": latest["low"],
        "open": latest["open"],
        "volume": latest["volume"],
        "date": latest["date"],
        "market_time": market_time,
        "source": SOURCE,
        "interval": "1d",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


async def get_stock_data(symbol: str, period: str = "1mo", interval: str = "1d"):
    rows, _ = await _history(symbol, period, interval)
    return rows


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


async def _fetch_spark(symbols: list[str], period: str) -> dict[str, list[dict]]:
    """一次请求获取多个标的的日线收盘价（行只含 date/close）"""
    response = await _client.get(
        SPARK_URL,
        params={"symbols": ",".join(symbols), "range": period, "interval": "1d"},
    )
    response.raise_for_status()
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
        rows = {}
        for timestamp, close in zip(data.get("timestamp") or [], closes):
            if timestamp is None or close is None or not math.isfinite(close) or close <= 0:
                continue
            date = datetime.fromtimestamp(timestamp, zone).date().isoformat()
            if date <= today:
                rows[date] = {"date": date, "close": float(close)}
        if rows:
            result[symbol] = [rows[date] for date in sorted(rows)]
    return result


async def get_quotes_batch(symbols: list[str], period: str = "5d"):
    """批量获取多只股票最近行情，返回 {symbol: rows}"""
    quotes = {}
    if period in SHORT_PERIODS:
        missing = []
        for symbol in filter(_valid_symbol, symbols):
            cached = await cache.get(quote_key(symbol, period))
            if cached:
                quotes[symbol] = cached
            else:
                missing.append(symbol)
        for start in range(0, len(missing), SPARK_BATCH):
            try:
                fetched = await _fetch_spark(missing[start:start + SPARK_BATCH], period)
            except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, OSError) as exc:
                logger.warning("Yahoo 批量行情失败，改为逐个获取: %s", exc)
                continue
            for symbol, rows in fetched.items():
                quotes[symbol] = rows
                ttl = LIVE_TTL if _is_live(symbol) else settings.redis_ttl_short
                await cache.set(quote_key(symbol, period), rows, ttl)

    semaphore = asyncio.Semaphore(8)

    async def worker(symbol):
        async with semaphore:
            try:
                rows, _ = await _history(symbol, period)
                return symbol, rows
            except Exception as exc:
                logger.warning("批量行情获取失败 %s: %s", symbol, exc)
                return symbol, None

    rest = [symbol for symbol in symbols if symbol not in quotes]
    results = await asyncio.gather(*(worker(s) for s in rest))
    quotes.update({s: r for s, r in results if r})
    return quotes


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
