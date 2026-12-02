"""美国国债收益率与美联储联邦基金利率：FRED 公开日度数据"""
import csv
import io
import math
import time
from datetime import date, timedelta

import httpx

FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv"
TENORS = [
    ("DGS1MO", "1个月"), ("DGS3MO", "3个月"), ("DGS6MO", "6个月"),
    ("DGS1", "1年"), ("DGS2", "2年"), ("DGS10", "10年"),
]
FED_RATE_SERIES = ("DFEDTARU", "DFEDTARL", "DFEDTAR", "DFF")
CACHE_SECONDS = 3600
HISTORY_YEARS = 10
FED_HISTORY_YEARS = 21

_cache: dict = {"at": 0.0, "data": None}
_fed_cache: dict = {"at": 0.0, "data": None}
_client: httpx.AsyncClient | None = None


def _get_client() -> httpx.AsyncClient:
    global _client
    if _client is None:
        _client = httpx.AsyncClient(timeout=30, follow_redirects=True)
    return _client


async def close_http() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


async def _download() -> dict[str, list[dict]]:
    start = (date.today() - timedelta(days=365 * HISTORY_YEARS + 10)).isoformat()
    params = {"id": ",".join(code for code, _ in TENORS), "cosd": start}
    response = await _get_client().get(FRED_URL, params=params)
    response.raise_for_status()
    reader = csv.DictReader(io.StringIO(response.text))
    series: dict[str, list[dict]] = {code: [] for code, _ in TENORS}
    for row in reader:
        day = row.get("observation_date")
        if not day or day < start:
            continue
        for code in series:
            raw = (row.get(code) or "").strip()
            try:
                series[code].append({"date": day, "value": float(raw)})
            except ValueError:
                continue  # FRED 用空值表示休市日
    if not any(series.values()):
        raise ValueError("FRED 未返回收益率数据")
    return series


async def get_treasury_yields() -> dict[str, list[dict]]:
    """缓存 1 小时；刷新失败时退回旧缓存"""
    now = time.monotonic()
    if _cache["data"] and now - _cache["at"] < CACHE_SECONDS:
        return _cache["data"]
    try:
        _cache["data"] = await _download()
        _cache["at"] = now
    except Exception:
        if not _cache["data"]:
            raise
    return _cache["data"]


def _parse_rate(raw: str | None) -> float | None:
    text = (raw or "").strip()
    if not text or text == ".":
        return None
    try:
        value = float(text)
    except ValueError:
        return None
    return value if math.isfinite(value) else None


def _parse_fed_csv(csv_text: str, start: str) -> dict:
    reader = csv.DictReader(io.StringIO(csv_text))
    series: list[dict] = []
    latest_effr: float | None = None
    latest_effr_date: str | None = None
    for row in reader:
        day = (row.get("observation_date") or "").strip()
        if not day or day < start:
            continue
        upper = _parse_rate(row.get("DFEDTARU"))
        lower = _parse_rate(row.get("DFEDTARL"))
        single = _parse_rate(row.get("DFEDTAR"))
        effr = _parse_rate(row.get("DFF"))
        if effr is not None:
            latest_effr = effr
            latest_effr_date = day
        if upper is not None:
            target_upper = upper
            target_lower = lower if lower is not None else upper
        elif single is not None:
            target_upper = single
            target_lower = single
        else:
            continue
        series.append({
            "date": day,
            "value": target_upper,
            "lower": target_lower,
            "upper": target_upper,
            "effective": effr,
        })
    if not series:
        raise ValueError("FRED 未返回联邦基金利率数据")
    latest = series[-1]
    current = {
        **latest,
        "effective": latest["effective"] if latest["effective"] is not None else latest_effr,
        "effective_date": latest["date"] if latest["effective"] is not None else latest_effr_date,
    }
    return {"series": series, "current": current}


async def _download_fed_rates() -> dict:
    start = (date.today() - timedelta(days=365 * FED_HISTORY_YEARS + 15)).isoformat()
    params = {"id": ",".join(FED_RATE_SERIES), "cosd": start}
    response = await _get_client().get(FRED_URL, params=params)
    response.raise_for_status()
    return _parse_fed_csv(response.text, start)


async def get_fed_rates(force: bool = False) -> dict:
    """获取美联储联邦基金目标利率日度历史（缓存 1 小时，失败退回旧缓存）"""
    now = time.monotonic()
    if not force and _fed_cache["data"] and now - _fed_cache["at"] < CACHE_SECONDS:
        return _fed_cache["data"]
    try:
        _fed_cache["data"] = await _download_fed_rates()
        _fed_cache["at"] = now
    except Exception:
        if not _fed_cache["data"]:
            raise
    return _fed_cache["data"]
