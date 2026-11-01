from fastapi import APIRouter
from datetime import datetime

from app.database import load_holdings, save_holdings
from app.models import HoldingsPayload
from app.tasks import _valid_symbol

router = APIRouter(
    prefix="/api/holdings",
    tags=["holdings"]
)

CURRENCIES = {"USD", "CNY"}


def _clean(values: dict) -> dict:
    """过滤无效代码、无效或非正数的持仓值"""
    result = {}
    for symbol, value in values.items():
        if not _valid_symbol(symbol):
            continue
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
    quantities, additions, currencies = await load_holdings()
    return {
        "status": "success",
        "data": {
            "quantities": quantities,
            "additions": additions,
            "currencies": currencies,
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
    currencies = {
        symbol: currency
        for symbol, currency in payload.currencies.items()
        if _valid_symbol(symbol) and currency in CURRENCIES
    }
    await save_holdings(quantities, additions, currencies)
    return {
        "status": "success",
        "message": "持仓数据已保存",
        "timestamp": datetime.now().isoformat(),
    }
