import logging
import math
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import httpx

from app.config import settings

logger = logging.getLogger(__name__)
SOURCE = "Tencent Finance"
KLINE_URL = "https://web.ifzq.gtimg.cn/appstock/app/usfqkline/get"
PERIOD_DAYS = {
    "1d": 10, "5d": 20, "1mo": 31, "3mo": 93, "6mo": 186,
    "1y": 366, "2y": 732, "5y": 1830, "10y": 3660,
    "ytd": 366, "max": 36500,
}


async def _history(symbol: str, period: str):
    if period not in PERIOD_DAYS:
        raise ValueError("Unsupported period")
    symbol = symbol.upper()
    if symbol == "^NDX":
        provider_symbol = "usNDX"
    elif re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", symbol):
        provider_symbol = f"us{symbol}.OQ"
    else:
        raise ValueError("Invalid symbol")

    count = min(PERIOD_DAYS[period] + 10, 10000)
    try:
        async with httpx.AsyncClient(timeout=12.0) as client:
            response = await client.get(
                KLINE_URL,
                params={"param": f"{provider_symbol},day,,,{count},qfq"},
            )
            response.raise_for_status()
            payload = response.json()
        if payload.get("code") != 0:
            raise ValueError("Provider returned an error")
        instrument = payload.get("data", {}).get(provider_symbol, {})
        raw_rows = instrument.get("qfqday") or instrument.get("day") or []
        rows = []
        for raw in raw_rows:
            date = datetime.strptime(raw[0], "%Y-%m-%d").date()
            prices = [float(value) for value in raw[1:5]]
            volume = float(raw[5])
            if not all(math.isfinite(value) for value in [*prices, volume]):
                raise ValueError("Non-finite market data")
            open_price, close_price, high, low = prices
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
        return rows, instrument.get("qt", {}).get(provider_symbol, [])
    except (httpx.HTTPError, ValueError, TypeError, KeyError, IndexError, AttributeError) as exc:
        logger.warning("Tencent Finance request failed for %s: %s", symbol, exc)
        raise RuntimeError("腾讯财经暂时无法提供该标的行情，请稍后重试") from exc


async def get_latest_nas100_data():
    rows, quote = await _history(settings.nas100_symbol, "5d")
    latest = rows[-1]
    return {
        "symbol": settings.nas100_symbol,
        "price": latest["close"],
        "high": latest["high"],
        "low": latest["low"],
        "open": latest["open"],
        "volume": latest["volume"],
        "date": latest["date"],
        "market_time": quote[30] if len(quote) > 30 else None,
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
