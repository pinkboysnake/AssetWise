from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException

from app.database import load_strategies, save_strategies
from app.models import StrategiesPayload
from app.security import get_current_user
from app.tasks import PERIOD_DAYS, _valid_symbol

router = APIRouter(
    prefix="/api/strategies",
    tags=["strategies"]
)


@router.get("")
async def get_strategies(
    symbol: str | None = None,
    period: str | None = None,
    username: str = Depends(get_current_user),
):
    """
    获取当前用户已保存的交易策略，可按标的 / 区间过滤
    """
    symbol = symbol.upper() if symbol else None
    data = await load_strategies(username, symbol, period)
    return {
        "status": "success",
        "total": len(data),
        "data": data,
        "timestamp": datetime.now().isoformat(),
    }


@router.put("")
async def update_strategies(
    payload: StrategiesPayload,
    username: str = Depends(get_current_user),
):
    """
    保存当前用户在某标的、某区间下的交易策略（覆盖式）
    """
    symbol = payload.symbol.upper()
    if not _valid_symbol(symbol):
        raise HTTPException(status_code=400, detail="Invalid symbol")
    if payload.period not in PERIOD_DAYS:
        raise HTTPException(status_code=400, detail="Unsupported period")
    names = [item.name for item in payload.strategies]
    if len(set(names)) != len(names):
        raise HTTPException(status_code=400, detail="策略名称重复")
    await save_strategies(
        username,
        symbol,
        payload.period,
        [item.model_dump() for item in payload.strategies],
    )
    return {
        "status": "success",
        "message": f"已保存 {len(names)} 个策略",
        "timestamp": datetime.now().isoformat(),
    }
