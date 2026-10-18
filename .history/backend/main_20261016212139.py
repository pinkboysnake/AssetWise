from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from datetime import datetime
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
    scheduler.start()
    
    # 导入任务
    from app.tasks import fetch_nas100_data_task
    
    # 添加定时任务 - 每天早上9:30执行（美国东部时间开盘）
    scheduler.add_job(
        fetch_nas100_data_task,
        'cron',
        hour=9,
        minute=30,
        timezone='US/Eastern'
    )
    logger.info("纳斯达克100数据获取任务已添加")
    
    yield
    
    # 关闭事件
    logger.info("应用关闭，停止任务调度器...")
    scheduler.shutdown()


# 创建FastAPI应用
app = FastAPI(
    title="NAS100 数据获取系统",
    description="自动获取纳斯达克100指数数据的API",
    version="1.0.0",
    lifespan=lifespan
)

# 配置CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# 根路由
@app.get("/")
async def root():
    return {
        "message": "NAS100 数据获取系统 API",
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
from app.routers import data, stocks

app.include_router(data.router)
app.include_router(stocks.router)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=8000,
        reload=True
    )
