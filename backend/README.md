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

NAS100 另有每 60 秒执行的独立核验任务，启动后立即执行，不依赖浏览器打开；同一任务不并发堆积。

## 行情时效保护

- 盘中缓存 2 秒，休市缓存最长 60 秒；开休市切换、跨日、无法核验抓取时间的旧缓存均重新获取，缓存保留原始行情时间。
- NAS100、标普500及列表内美股通过交易所日历核对预期交易日，包含节假日和提前收盘；为免费行情源保留 20 分钟延迟容忍。这不是实时行情保证。
- 主镜像失败或返回过期行情时尝试 Yahoo 的备用镜像，仍使用同一指数代码，不替换为期货或差价合约。两个镜像属于同一数据源，不能抵御数据源整体故障。
- 同一行情的并发请求共享取数；失败自动退避，429 遵守 `Retry-After`，强制刷新也不绕过限流。每个镜像等待最多 6 秒，数据库操作最多 3 秒，Redis 读取超时 1 秒。
- 无法更新时保留最后成功行情或明确标注历史回退；过期成功响应不会进入正常缓存，也不会覆盖已确认的较新报价。数据库写入失败不丢弃已取得的新行情。
- `GET /api/stocks/{symbol}?refresh=true` 跳过行情缓存重新核验；股票接口返回 `Cache-Control: no-store`。
- 响应包含 `data_date`、`market_time`、`checked_at`、`expected_date`、`is_stale`、`is_fallback`、`warning` 和 `retry_after`。`timestamp` 仅代表响应时间，不代表行情时间。
- 前端在休市时继续刷新，失败后自动退避；断网恢复、回到页面会立即补查。刷新按钮强制核验，不清空已有图表；后台返回更早的日期或行情时间时保留较新的价格。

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
