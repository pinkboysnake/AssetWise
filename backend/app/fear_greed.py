"""市场贪婪恐慌指数：美股（CNN Fear & Greed）与加密货币（Alternative.me）"""
import asyncio
import time
from datetime import datetime, timezone

import httpx

CNN_FEAR_GREED_URL = "https://production.dataviz.cnn.io/index/fearandgreed/graphdata"
CRYPTO_FEAR_GREED_URL = "https://api.alternative.me/fng/"
CACHE_SECONDS = 900  # 缓存 15 分钟

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json",
    "Referer": "https://edition.cnn.com/",
}

_RATING_LABELS = {
    "extreme fear": "极度恐慌",
    "fear": "恐慌",
    "neutral": "中性",
    "greed": "贪婪",
    "extreme greed": "极度贪婪",
}

_cache: dict[str, dict] = {
    "stock": {"at": 0.0, "data": None},
    "crypto": {"at": 0.0, "data": None},
}
_client: httpx.AsyncClient | None = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=12.0, headers=_HEADERS, follow_redirects=True)
    return _client


async def close_http() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def _rating_from_score(score: float) -> str:
    if score < 25:
        return "extreme fear"
    if score < 45:
        return "fear"
    if score <= 55:
        return "neutral"
    if score <= 75:
        return "greed"
    return "extreme greed"


def _normalize_rating(raw: str | None, score: float) -> tuple[str, str]:
    key = (raw or "").strip().lower()
    if key not in _RATING_LABELS:
        key = _rating_from_score(score)
    return key, _RATING_LABELS[key]


def _round_optional(value) -> float | None:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    return round(num, 1)


async def _fetch_cnn_stock() -> dict:
    response = await _get_client().get(CNN_FEAR_GREED_URL)
    response.raise_for_status()
    payload = response.json()

    fg = payload.get("fear_and_greed") if isinstance(payload, dict) else None
    if not isinstance(fg, dict) or fg.get("score") is None:
        raise ValueError("CNN 未返回有效的贪婪恐慌数据")

    score = round(float(fg["score"]), 1)
    rating, label = _normalize_rating(fg.get("rating"), score)
    return {
        "score": score,
        "rating": rating,
        "label": label,
        "previous_close": _round_optional(fg.get("previous_close")),
        "previous_1_week": _round_optional(fg.get("previous_1_week")),
        "previous_1_month": _round_optional(fg.get("previous_1_month")),
        "previous_1_year": _round_optional(fg.get("previous_1_year")),
        "updated_at": fg.get("timestamp") or datetime.now(timezone.utc).isoformat(),
        "source": "CNN Fear & Greed",
    }


async def _fetch_alternative_crypto() -> dict:
    response = await _get_client().get(CRYPTO_FEAR_GREED_URL, params={"limit": 2})
    response.raise_for_status()
    payload = response.json()

    items = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(items, list) or not items or items[0].get("value") is None:
        raise ValueError("Alternative.me 未返回有效的加密贪婪恐慌数据")

    latest = items[0]
    previous = items[1] if len(items) > 1 and isinstance(items[1], dict) else {}
    score = round(float(latest["value"]), 1)
    rating, label = _normalize_rating(latest.get("value_classification"), score)

    raw_ts = latest.get("timestamp")
    updated_at = datetime.now(timezone.utc).isoformat()
    if raw_ts is not None:
        try:
            updated_at = datetime.fromtimestamp(int(raw_ts), tz=timezone.utc).isoformat()
        except (TypeError, ValueError, OSError):
            pass

    return {
        "score": score,
        "rating": rating,
        "label": label,
        "previous_close": _round_optional(previous.get("value")),
        "previous_1_week": None,
        "previous_1_month": None,
        "previous_1_year": None,
        "updated_at": updated_at,
        "source": "Alternative.me",
    }


async def _get_cached(key: str, fetcher, force: bool = False) -> dict:
    now = time.monotonic()
    entry = _cache[key]
    if not force and entry["data"] and now - entry["at"] < CACHE_SECONDS:
        return entry["data"]
    try:
        entry["data"] = await fetcher()
        entry["at"] = now
    except Exception:
        if not entry["data"]:
            raise
    return entry["data"]


async def get_fear_greed_index(force: bool = False) -> dict[str, dict | None]:
    """并行获取美股与加密货币贪婪恐慌指数，单项失败不影响另一项"""
    stock_result, crypto_result = await asyncio.gather(
        _get_cached("stock", _fetch_cnn_stock, force=force),
        _get_cached("crypto", _fetch_alternative_crypto, force=force),
        return_exceptions=True,
    )
    stock_data = None if isinstance(stock_result, Exception) else stock_result
    crypto_data = None if isinstance(crypto_result, Exception) else crypto_result
    if stock_data is None and crypto_data is None:
        raise stock_result if isinstance(stock_result, Exception) else RuntimeError("无法获取贪婪恐慌指数")
    return {"stock": stock_data, "crypto": crypto_data}
