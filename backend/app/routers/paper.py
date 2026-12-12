from datetime import datetime
import math

from fastapi import APIRouter, Depends, HTTPException

from app.database import (
    adjust_paper_cash,
    execute_paper_order,
    load_paper_state,
    reset_paper_account,
)
from app.models import PaperCashPayload, PaperOrderPayload, PaperResetPayload
from app.security import get_current_user
from app.tasks import YIELD_INDICES, _valid_symbol, get_quotes_batch

router = APIRouter(
    prefix="/api/paper",
    tags=["paper"],
)


@router.get("/account")
async def get_paper_account(username: str = Depends(get_current_user)):
    """获取当前用户的模拟盘账户、持仓与成交记录"""
    state = await load_paper_state(username)
    return {
        "status": "success",
        **state,
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/orders")
async def create_paper_order(
    payload: PaperOrderPayload,
    username: str = Depends(get_current_user),
):
    """提交模拟盘买入/卖出订单"""
    symbol = payload.symbol.strip().upper()
    if not _valid_symbol(symbol):
        raise HTTPException(status_code=400, detail="无效的标的代码")
    if symbol in YIELD_INDICES:
        raise HTTPException(status_code=400, detail="美债收益率指数不是可交易标的")
    if not math.isfinite(payload.quantity) or payload.quantity <= 0:
        raise HTTPException(status_code=400, detail="交易数量必须为大于 0 的有效数值")

    exec_price = payload.price
    if exec_price is None:
        quotes = await get_quotes_batch([symbol], "5d")
        rows = quotes.get(symbol) or []
        if not rows:
            raise HTTPException(
                status_code=400,
                detail=f"暂无法获取 {symbol} 最新行情，请稍后重试或手动输入成交价",
            )
        exec_price = float(rows[-1]["close"])

    if not math.isfinite(exec_price) or exec_price <= 0:
        raise HTTPException(status_code=400, detail="成交价格必须为大于 0 的有效数值")

    try:
        result = await execute_paper_order(
            username=username,
            symbol=symbol,
            side=payload.side,
            quantity=float(payload.quantity),
            price=float(exec_price),
            note=payload.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "status": "success",
        "message": f"{'买入' if payload.side == 'BUY' else '卖出'} {symbol} 成功",
        **result,
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/reset")
async def reset_paper(
    payload: PaperResetPayload,
    username: str = Depends(get_current_user),
):
    """重置当前用户的模拟盘账户"""
    if not math.isfinite(payload.initial_cash) or not math.isfinite(payload.commission_rate):
        raise HTTPException(status_code=400, detail="参数必须为有效数值")
    state = await reset_paper_account(
        username=username,
        initial_cash=float(payload.initial_cash),
        commission_rate=float(payload.commission_rate),
    )
    return {
        "status": "success",
        "message": "模拟盘账户已重置",
        **state,
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/cash")
async def adjust_cash(
    payload: PaperCashPayload,
    username: str = Depends(get_current_user),
):
    """追加或转出模拟盘资金"""
    if not math.isfinite(payload.amount):
        raise HTTPException(status_code=400, detail="调整金额必须为有效数值")
    try:
        state = await adjust_paper_cash(username=username, amount=float(payload.amount))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "status": "success",
        "message": "模拟资金已更新",
        **state,
        "timestamp": datetime.now().isoformat(),
    }
