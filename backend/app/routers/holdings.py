from fastapi import APIRouter
from datetime import datetime

from app.database import load_holdings, save_holdings
from app.models import HoldingsPayload

router = APIRouter(
    prefix="/api/holdings",
    tags=["holdings"]
)


def _clean(values: dict) -> dict:
    """过滤无效或非正数的持仓值"""
    result = {}
    for symbol, value in values.items():
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if number > 0:
            result[symbol] = number
    return result


@router.get("")
async def get_holdings():
    """
    获取已保存的持仓数据
    """
    quantities, additions = await load_holdings()
    return {
        "status": "success",
        "data": {
            "quantities": quantities,
            "additions": additions,
        },
        "timestamp": datetime.now().isoformat(),
    }


@router.put("")
async def update_holdings(payload: HoldingsPayload):
    """
    保存持仓数据（覆盖式，跨设备可用）
    """
    quantities = _clean(payload.quantities)
    additions = _clean(payload.additions)
    await save_holdings(quantities, additions)
    return {
        "status": "success",
        "message": "持仓数据已保存",
        "timestamp": datetime.now().isoformat(),
    }
