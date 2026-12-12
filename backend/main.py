from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from contextlib import asynccontextmanager
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from datetime import datetime, timezone
import logging

# 配置日志
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# 全局调度器
scheduler = AsyncIOScheduler()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # 启动事件
    logger.info("应用启动，初始化任务调度器...")

    from app.cache import cache
    from app.config import settings
    from app.database import backup_to_sqlite, init_db, close_db, ensure_default_user
    from app.fear_greed import close_http as close_fear_greed_http
    from app.tasks import init_http, close_http
    from app.treasury import close_http as close_treasury_http

    await init_db()
    await cache.connect()
    init_http()
    await ensure_default_user()

    scheduler.start()

    # 导入任务
    from app.tasks import fetch_nas100_data_task, refresh_nas100_snapshot

    scheduler.add_job(
        refresh_nas100_snapshot,
        "interval",
        seconds=60,
        id="nas100-freshness",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=30,
        next_run_time=datetime.now(timezone.utc),
    )

    # 每 30 分钟抓取一次纳斯达克100指数及成分股全量数据
    scheduler.add_job(
        fetch_nas100_data_task,
        "interval",
        minutes=30,
        id="nas100-full-fetch",
        max_instances=1,
        coalesce=True,
        misfire_grace_time=300,
        next_run_time=datetime.now(timezone.utc),
    )
    logger.info("纳斯达克100数据获取任务已添加")

    # 每天凌晨把 MySQL 全量备份到 backend/AssetWise.db（主库为 SQLite 时跳过）
    scheduler.add_job(backup_to_sqlite, "cron", hour=3, minute=30)

    yield

    # 关闭事件
    logger.info("应用关闭，停止任务调度器...")
    scheduler.shutdown()
    await close_http()
    await close_treasury_http()
    await close_fear_greed_http()
    await cache.close()
    await close_db()


# 创建FastAPI应用
app = FastAPI(
    title="AssetWise 资产策略分析系统",
    description="自动获取纳斯达克100指数数据的API",
    version="1.0.0",
    lifespan=lifespan
)

from app.config import settings as _settings

_cors_origins = list(
    dict.fromkeys(
        filter(
            None,
            [
                _settings.frontend_url,
                "http://localhost:5173",
                "http://localhost:3000",
                "http://127.0.0.1:5173",
            ],
        )
    )
)

# 配置CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# GZip 压缩响应（大行情数据传输提速）
app.add_middleware(GZipMiddleware, minimum_size=1024)


# 根路由
@app.get("/")
async def root():
    return {
        "message": "AssetWise 资产策略分析系统 API",
        "status": "running",
        "timestamp": datetime.now().isoformat()
    }


# 健康检查
@app.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "timestamp": datetime.now().isoformat()
    }


# 导入路由
from app.routers import auth, bills, data, paper, stocks, strategies, treasury
from app.security import get_current_user

app.include_router(auth.router)
app.include_router(data.router, dependencies=[Depends(get_current_user)])
app.include_router(stocks.router, dependencies=[Depends(get_current_user)])
app.include_router(strategies.router, dependencies=[Depends(get_current_user)])
app.include_router(bills.router, dependencies=[Depends(get_current_user)])
app.include_router(treasury.router, dependencies=[Depends(get_current_user)])
app.include_router(paper.router, dependencies=[Depends(get_current_user)])


if __name__ == "__main__":
    import uvicorn
    from app.config import settings

    uvicorn.run(
        "main:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=settings.debug
    )
