# AssetWise - 后端

FastAPI 后端，用于获取和管理纳斯达克100指数和成份股数据。

## 项目结构

```
backend/
├── app/
│   ├── __init__.py
│   ├── config.py           # 配置文件
│   ├── models.py           # Pydantic模型定义
│   ├── database.py         # 异步数据库与平滑迁移
│   ├── cache.py            # Redis 缓存（自动回退内存与重连）
│   ├── security.py         # 密码哈希与 JWT 认证
│   ├── tasks.py            # 异步行情抓取、校验与缓存
│   ├── treasury.py         # FRED 美债收益率与美联储联邦基金利率抓取
│   ├── fear_greed.py       # 贪婪恐慌指数抓取
│   ├── bill_ocr.py         # 账单截图 OCR 解析
│   ├── bill_excel.py       # 账单 Excel 导入导出
│   └── routers/
│       ├── __init__.py
│       ├── auth.py         # 认证与频控路由
│       ├── data.py         # 指数与情绪数据路由
│       ├── stocks.py       # 股票与相关系数路由
│       ├── strategies.py   # 策略存档路由（按用户隔离）
│       ├── bills.py        # 账单管理路由（按用户隔离）
│       └── treasury.py     # 美债收益率与美联储利率路由
├── venv/                   # Python虚拟环境
├── main.py                 # FastAPI 应用入口
├── schema.sql              # MySQL 建表脚本
├── migrate_to_mysql.py     # SQLite -> MySQL 数据迁移脚本
├── backup_db.py            # MySQL -> SQLite 备份脚本
├── set_password.py         # 命令行账号创建/改密工具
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
python -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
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
- `GET /api/data/fear-greed` - 获取美股 CNN / 加密货币 Alternative.me 恐慌指数、1天前 / 一周前 / 一个月前 / 一年前的历史数值，以及近一年最高值与最低值（含日期），缓存 15 分钟；支持 `refresh=true` 强制刷新。历史时间以来源最新数据日期为基准，月份按日历回溯，非交易日取目标日期之前最近的可用值，历史不足返回 `null`。

### 股票接口

- `GET /api/stocks/list` - 获取NAS100成份股列表
- `GET /api/stocks/quotes` - 批量获取多只股票最新行情
- `GET /api/stocks/correlations` - 批量获取12个资产的相关性历史快照，仅返回20年窗口所需的日期与收盘价（含窗口前参考日），缓存5分钟，并发查询共享取数；失败资产单独返回错误，部分失败结果不缓存
- `GET /api/stocks/{symbol}` - 获取指定股票的历史数据
- `POST /api/stocks/fetch` - 手动触发数据获取

### 策略与账单接口（按登录用户隔离）

- `GET /api/strategies` / `PUT /api/strategies` - 读取 / 保存当前用户的交易策略（单次最多 200 个）
- `GET /api/bills` / `GET /api/bills/daily` - 获取当前用户的月度账单与每日收支明细
- `POST /api/bills/upload` / `POST /api/bills/import` / `GET /api/bills/export` / `DELETE /api/bills/{month}` - 账单 OCR 上传、Excel 导入导出及按月删除（自动清理当月每日明细）

## 定时任务

系统内置定时任务，每 30 分钟自动获取最新数据（启动时立即执行一次）。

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

- **fastapi / uvicorn / pydantic**: Web 框架与参数校验
- **httpx**: 异步 HTTP 客户端（Yahoo Finance / FRED / CNN / Alternative.me）
- **apscheduler**: 定时任务调度
- **sqlalchemy / aiosqlite / aiomysql**: 异步 ORM（SQLite / MySQL）
- **redis**: 分布式缓存（自动回退内存缓存并支持断线自动重连）
- **rapidocr-onnxruntime / openpyxl**: 账单截图离线 OCR 与 Excel 导入导出
