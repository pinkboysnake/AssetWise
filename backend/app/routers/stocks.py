import logging
from datetime import date, datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from app.config import settings
from app.models import DataResponse
from app.tasks import (
    FUND_SYMBOL, get_annual_earnings, get_bond_history, get_correlation_history, get_csi_pe,
    get_fund_performance, get_index_profit, get_quotes_batch, get_stock_snapshot, get_valuation,
)

logger = logging.getLogger(__name__)


async def disable_market_cache(response: Response):
    response.headers["Cache-Control"] = "no-store"


router = APIRouter(
    prefix="/api/stocks",
    tags=["stocks"],
    dependencies=[Depends(disable_market_cache)],
)


@router.get("/list")
async def get_stocks_list():
    """
    获取纳斯达克100成份股列表
    """
    return {
        "total": len(settings.nas100_stocks),
        "stocks": settings.nas100_stocks,
        "timestamp": datetime.now().isoformat()
    }


@router.get("/quotes")
async def get_stock_quotes(
    symbols: str = Query(..., description="逗号分隔的股票代码，例如: AAPL,MSFT,NVDA"),
    period: str = Query("5d", description="时间周期，用于计算涨跌幅"),
):
    """
    批量获取多只股票的最新行情（一次请求替代多次单独请求）
    """
    symbol_list = [s.strip().upper() for s in symbols.split(",") if s.strip()][:50]
    if not symbol_list:
        return {"status": "error", "message": "未提供有效的股票代码"}
    quotes = await get_quotes_batch(symbol_list, period)
    result = {}
    for symbol, rows in quotes.items():
        last = rows[-1]
        previous = rows[-2] if len(rows) > 1 else None
        result[symbol] = {
            **last,
            "change": last["close"] - previous["close"] if previous else None,
            "percent": (last["close"] / previous["close"] - 1) * 100 if previous and previous["close"] else None,
        }
    return {
        "status": "success",
        "total": len(result),
        "quotes": result,
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/correlations")
async def get_correlations():
    return await get_correlation_history()


@router.get(f"/{FUND_SYMBOL}/performance")
async def fund_performance(period: str = "1y", start: date | None = None, end: date | None = None):
    try:
        return await get_fund_performance(period, start, end)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/{symbol}/bond-history")
async def stock_bond_history(symbol: str):
    try:
        return await get_bond_history(symbol.upper())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/{symbol}/profit-index")
async def stock_profit_index(symbol: str, cached_only: bool = False):
    try:
        result = await get_index_profit(symbol.upper(), cached_only=cached_only)
        return result if result is not None else {"cached": False}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/{symbol}/earnings")
async def stock_earnings(symbol: str):
    try:
        return await get_annual_earnings(symbol.upper())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/{symbol}/valuation")
async def stock_valuation(symbol: str):
    try:
        return await get_valuation(symbol.upper())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/{symbol}/pe")
async def stock_pe(symbol: str):
    try:
        return await get_csi_pe(symbol.upper())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/{symbol}", response_model=DataResponse)
async def get_stock(
    symbol: str,
    period: str = Query("1mo", description="时间周期: 1d, 5d, 1mo, 3mo, 6mo, 1y, 2y, 3y, 5y, 10y, 15y, 20y, 25y, 30y, ytd, max"),
    interval: str = Query("1d", pattern="^(1d|1h)$", description="K线周期: 1d(日线) 或 1h(小时线)"),
    refresh: bool = Query(False, description="跳过行情缓存重新核验，不绕过数据源限流"),
):
    """
    获取指定股票的历史数据
    
    参数:
    - symbol: 股票代码 (例如: AAPL)
    - period: 时间周期 (默认: 1mo)
    - interval: K线周期 (默认: 1d)
    """
    try:
        snapshot = await get_stock_snapshot(symbol.upper(), period, interval, force_refresh=refresh)
        if snapshot["data"]:
            return DataResponse(
                status="success",
                message=snapshot["warning"] or f"获取 {symbol} 数据成功",
                data=snapshot,
                timestamp=datetime.now()
            )
        else:
            return DataResponse(
                status="error",
                message=f"无法获取 {symbol} 数据",
                timestamp=datetime.now()
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("获取股票行情发生未预期异常: %s", symbol)
        raise HTTPException(status_code=500, detail="行情服务内部异常，请稍后重试") from exc


@router.post("/fetch")
async def fetch_stocks():
    """
    手动触发纳斯达克100成份股数据获取
    """
    try:
        from app.tasks import fetch_nas100_data_task
        result = await fetch_nas100_data_task()
        return result
    except Exception as exc:
        logger.exception("手动触发行情抓取失败")
        raise HTTPException(status_code=500, detail="触发行情更新失败，请稍后重试") from exc
