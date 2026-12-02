from datetime import datetime

import httpx
from fastapi import APIRouter, HTTPException

from app.treasury import TENORS, get_fed_rates, get_treasury_yields

router = APIRouter(prefix="/api/treasury", tags=["treasury"])


@router.get("")
async def get_yields():
    """短期美债（1月~2年）及 10 年期收益率日度历史，单位 %"""
    try:
        series = await get_treasury_yields()
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"获取美债收益率失败：{exc}") from exc
    return {
        "status": "success",
        "tenors": [{"id": code, "label": label} for code, label in TENORS],
        "series": series,
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/fed-rate")
async def get_federal_funds_rate(refresh: bool = False):
    """美联储联邦基金目标利率（含 2008 年前单一目标利率与之后的目标区间）日度历史，单位 %"""
    try:
        data = await get_fed_rates(force=refresh)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=f"获取美联储利率失败：{exc}") from exc
    return {
        "status": "success",
        **data,
        "timestamp": datetime.now().isoformat(),
    }
