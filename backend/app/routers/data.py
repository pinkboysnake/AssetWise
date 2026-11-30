from fastapi import APIRouter, HTTPException
from datetime import datetime
import logging
import httpx
from app.fear_greed import get_fear_greed_index
from app.tasks import get_latest_nas100_data
from app.models import DataResponse

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/data",
    tags=["data"]
)


@router.get("/nas100", response_model=DataResponse)
async def get_nas100():
    """
    获取最新的纳斯达克100指数数据
    """
    try:
        data = await get_latest_nas100_data()
        if data:
            return DataResponse(
                status="success",
                message="数据获取成功",
                data=data,
                timestamp=datetime.now()
            )
        raise HTTPException(status_code=502, detail="无法获取指数数据")
    except HTTPException:
        raise
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("获取 NAS100 数据发生未预期异常")
        raise HTTPException(status_code=500, detail="指数服务内部异常，请稍后重试") from exc


@router.get("/status")
async def get_status():
    """
    获取系统状态
    """
    return {
        "status": "running",
        "message": "系统正常运行",
        "timestamp": datetime.now().isoformat()
    }


@router.get("/fear-greed")
async def get_fear_greed(refresh: bool = False):
    """
    获取美股（CNN）与加密货币（Alternative.me）贪婪恐慌指数
    """
    try:
        data = await get_fear_greed_index(force=refresh)
    except (httpx.HTTPError, ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=502, detail=f"获取贪婪恐慌指数失败：{exc}") from exc
    return {
        "status": "success",
        "data": data,
        "timestamp": datetime.now().isoformat(),
    }
