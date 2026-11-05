# AssetWise - 后端

FastAPI 后端，用于获取和管理纳斯达克100指数和成份股数据。

## 项目结构

```
backend/
├── app/
│   ├── __init__.py
│   ├── config.py           # 配置文件
│   ├── models.py           # Pydantic模型定义
│   ├── tasks.py            # 异步任务和数据获取
│   ├── routers/
│   │   ├── __init__.py
│   │   ├── data.py         # 数据接口路由
│   │   └── stocks.py       # 股票接口路由
│   └── main.py             # FastAPI应用入口
├── venv/                   # Python虚拟环境
├── main.py                 # 应用启动文件
├── requirements.txt        # 项目依赖
└── .env                    # 环境变量（需自行创建）
```

## 安装和运行

### 1. 创建虚拟环境

```bash
python -m venv venv
```

### 2. 激活虚拟环境

- Windows:

```bash
.\venv\Scripts\activate
```

- Linux/Mac:

```bash
source venv/bin/activate
```

### 3. 安装依赖

```bash
pip install -r requirements.txt
```

### 4. 创建 .env 文件

复制 `.env.example` 并创建 `.env` 文件，配置必要的环境变量。

### 5. 运行服务器

```bash
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

或者直接运行：

```bash
python main.py
```

服务器将在 `http://localhost:8000` 启动

## API 文档

访问以下URL查看交互式API文档：

- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`

## 主要API端点

### 数据接口

- `GET /api/data/nas100` - 获取最新纳斯达克100指数数据
- `GET /api/data/status` - 获取系统状态

### 股票接口

- `GET /api/stocks/list` - 获取NAS100成份股列表
- `GET /api/stocks/quotes` - 批量获取多只股票最新行情
- `GET /api/stocks/correlations` - 批量获取7类资产的相关性历史快照，仅返回20年窗口所需的日期与收盘价（含窗口前参考日），缓存5分钟，并发查询共享取数；失败资产单独返回错误，部分失败结果不缓存
- `GET /api/stocks/{symbol}` - 获取指定股票的历史数据
- `POST /api/stocks/fetch` - 手动触发数据获取

### 持仓接口

- `GET /api/holdings` - 获取已保存的持仓数据
- `PUT /api/holdings` - 保存持仓数据（覆盖式，跨设备可用）

## 定时任务

系统内置定时任务，每天美国东部时间 9:30 AM（开盘时间）自动获取最新数据。

## 环境变量

创建 `.env` 文件，配置以下变量：

```
APP_NAME="AssetWise"
DEBUG=True
DATABASE_URL="sqlite+aiosqlite:///./AssetWise.db"
API_HOST="0.0.0.0"
API_PORT=8000
FRONTEND_URL="http://localhost:5173"
NAS100_SYMBOL="^NDX"
```

## 依赖库说明

- **fastapi**: Web框架
- **uvicorn**: ASGI服务器
- **pydantic**: 数据验证
- **yfinance**: 获取股票数据
- **apscheduler**: 定时任务调度
- **sqlalchemy**: ORM（可选，用于数据持久化）

## 开发笔记

- 使用 yfinance 库获取实时股票数据
- 支持异步编程
- CORS已配置，允许来自前端的跨域请求
- 定时任务使用 APScheduler

## 需要实现的功能

- [ ] 数据库集成（SQLite/PostgreSQL）
- [ ] 数据持久化
- [ ] 用户认证（可选）
- [ ] 数据缓存
- [ ] 错误日志记录
- [ ] 性能监控
