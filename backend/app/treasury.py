"""美国国债收益率：FRED 公开日度数据（财政部 CMT 收益率）"""
import csv
import io
import time
from datetime import date, timedelta

import httpx

FRED_URL = "https://fred.stlouisfed.org/graph/fredgraph.csv"
TENORS = [
    ("DGS1MO", "1个月"), ("DGS3MO", "3个月"), ("DGS6MO", "6个月"),
    ("DGS1", "1年"), ("DGS2", "2年"), ("DGS10", "10年"),
]
CACHE_SECONDS = 3600
HISTORY_YEARS = 10

_cache: dict = {"at": 0.0, "data": None}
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
