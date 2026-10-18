import logging
import math
import re
from datetime import datetime, timedelta, timezone
from urllib.parse import quote
from zoneinfo import ZoneInfo

import httpx

from app.config import settings

logger = logging.getLogger(__name__)
SOURCE = "Yahoo Finance"
KLINE_URL = "https://query1.finance.yahoo.com/v8/finance/chart"
PERIOD_DAYS = {
    "1d": 10, "5d": 20, "1mo": 31, "3mo": 93, "6mo": 186,
    "1y": 366, "2y": 732, "5y": 1830, "10y": 3660,
    "ytd": 366, "max": 36500,
}


async def _history(symbol: str, period: str):
    if period not in PERIOD_DAYS:
        raise ValueError("Unsupported period")
    symbol = symbol.upper()
    if symbol != "^NDX" and not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", symbol):
        raise ValueError("Invalid symbol")

    try:
        async with httpx.AsyncClient(
            timeout=12.0, headers={"User-Agent": "Mozilla/5.0"}
        ) as client:
            response = await client.get(
                f"{KLINE_URL}/{quote(symbol, safe='')}",
                params={"range": period, "interval": "1d"},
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
        market_zone = ZoneInfo(metadata.get("exchangeTimezoneName") or "America/New_York")
        timestamps = instrument.get("timestamp") or []
        values = instrument["indicators"]["quote"][0]
        rows = []
        for index, timestamp in enumerate(timestamps):
            raw_prices = [values[field][index] for field in ("open", "high", "low", "close")]
            raw_volume = values["volume"][index]
            if timestamp is None or raw_volume is None or any(value is None for value in raw_prices):
                continue
            date = datetime.fromtimestamp(timestamp, market_zone).date()
            prices = [float(value) for value in raw_prices]
            volume = float(raw_volume)
            if not all(math.isfinite(value) for value in [*prices, volume]):
                raise ValueError("Non-finite market data")
            open_price, high, low, close_price = prices
            if not (0 < low <= min(open_price, close_price) <= max(open_price, close_price) <= high) or volume < 0:
                raise ValueError("Invalid OHLCV data")
            rows.append({
                "date": date.isoformat(),
                "open": open_price,
                "close": close_price,
                "high": high,
                "low": low,
                "volume": int(volume),
            })
        rows = sorted({row["date"]: row for row in rows}.values(), key=lambda row: row["date"])
        today = datetime.now(ZoneInfo("America/New_York")).date()
        rows = [row for row in rows if row["date"] <= today.isoformat()]
        if period in ("1d", "5d"):
            rows = rows[-(1 if period == "1d" else 5):]
        else:
            start = today.replace(month=1, day=1) if period == "ytd" else today - timedelta(days=PERIOD_DAYS[period])
            rows = [row for row in rows if row["date"] >= start.isoformat()]
        if not rows:
            raise ValueError("No market data returned")
        return rows, metadata
    except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, OSError) as exc:
        logger.warning("Yahoo Finance request failed for %s: %s", symbol, exc)
        if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code == 429:
            raise RuntimeError("Yahoo Finance 请求过于频繁（429），请稍后重试") from exc
        raise RuntimeError("Yahoo Finance 暂时无法提供该标的行情，请稍后重试") from exc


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
        "market_time": (
            datetime.fromtimestamp(metadata["regularMarketTime"], timezone.utc).isoformat()
            if metadata.get("regularMarketTime") is not None else None
        ),
        "source": SOURCE,
        "interval": "1d",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


async def get_stock_data(symbol: str, period: str = "1mo"):
    rows, _ = await _history(symbol, period)
    return rows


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
