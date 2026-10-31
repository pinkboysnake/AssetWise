# 📈 AssetWise 资产策略分析系统

一个基于 **Vue 3 + FastAPI** 的全栈行情工作台：自动抓取纳斯达克100指数、成份股与主流加密货币行情，提供专业级 K 线图表、技术指标、定投策略回测与持仓分析。

## ✨ 功能特性

### 行情工作台（前端）

- **专业 K 线图表**（lightweight-charts）
  - 日 / 周 / 月线切换，多时间周期（1天 ~ 10年 / YTD / 全部）
  - 十字光标、缩放、自适应、全屏、图表截图、K 线 CSV 导出
  - 区间测量工具（点选两点查看涨跌幅）
- **技术指标**
  - 均线 MA(20, 60, 120)、MACD(12, 26, 9)、成交量
  - 买卖点标记与策略区间色带叠加
- **交易策略回测**（内置策略卡片，点击可在图上查看买卖标记）
  - 我的策略 · 均线梯度定投（每日 100 元 ± 25× 低于/高于 MA20·60·120）
  - MA20 / MA60 / MA120 跌破日定投、涨回停止
  - BTC · 156 周均线倍数定投（倍数 ≤1 日投 100 元，进入顶部区停止）
  - 统计定投收益、投入金额、定投天数等指标
- **持仓分析**
  - 输入各资产持仓数量或金额，按最新价与 USD/CNY 换算为人民币
  - 持仓金额饼图、最大持仓、加仓金额管理（数据自动保存到服务器，换设备可见）
- **其它**
  - 自选列表（localStorage 持久化）、标的搜索
  - 深色 / 浅色主题、实时时钟
  - 覆盖 NAS100 成份股及 BTC / ETH / SOL / DOGE / PEPE 等加密货币

### API 服务（后端）

- FastAPI 异步 RESTful 接口，GZip 压缩响应
- **多级缓存**：Redis（默认），连接失败自动回退进程内内存缓存
- **数据持久化**：SQLAlchemy Async + SQLite（默认）/ MySQL，行情按日 upsert
- **上游降级**：Yahoo Finance 不可用时自动回退数据库存量数据
- **数据校验**：OHLCV 合法性、有限数值、标的符号一致性校验
- **定时任务**：APScheduler 每天美东 9:30（纳斯达克开盘）自动抓取全量数据
- CORS 跨域支持，Swagger / ReDoc 交互式文档

## 📁 项目结构

```
AssetWise/
├── backend/                    # FastAPI 后端
│   ├── main.py                 # 应用入口（CORS、GZip、APScheduler 调度）
│   ├── test_tasks.py           # 行情抓取单元测试
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── .env.example
│   └── app/
│       ├── config.py           # 全局配置与标的列表（NAS100 + 加密货币）
│       ├── models.py           # Pydantic 数据模型
│       ├── tasks.py            # Yahoo 行情抓取、校验、缓存与降级逻辑
│       ├── cache.py            # Redis 缓存（内存回退）
│       ├── database.py         # 异步数据库（SQLite / MySQL）
│       └── routers/
│           ├── data.py         # /api/data/*        指数与系统状态
│           ├── stocks.py       # /api/stocks/*      列表、批量行情、历史K线
│           └── holdings.py     # /api/holdings      持仓数据读写（跨设备持久化）
├── frontend/                   # Vue 3 + Vite 前端
│   ├── src/
│   │   ├── App.vue
│   │   ├── api/stockService.js # API 服务层（统一请求封装、超时处理）
│   │   └── components/
│   │       ├── MarketWorkspace.vue  # 行情工作台主界面（图表/策略/持仓/数据视图）
│   │       ├── CandleChart.vue      # K线图表（K线、均线、MACD、量、标记）
│   │       ├── HoldingsPie.vue      # 持仓饼图
│   │       ├── ClockLabel.vue       # 实时时钟
│   │       └── Dashboard.vue        # 简易仪表盘组件
│   ├── package.json
│   └── Dockerfile
├── data/                       # 数据目录
├── docker-compose.yml          # MySQL + Redis + 前后端一键编排
├── start.bat / start.sh        # 快速启动脚本
├── DEPLOYMENT.md               # 详细部署指南
└── README.md
```

## 🚀 快速开始

### 前提条件

- Python 3.10+
- Node.js 20+
- （可选）Redis / MySQL，未安装时自动回退内存缓存与 SQLite

### 方式一：一键启动脚本

```bash
# Windows
start.bat

# Linux / Mac
chmod +x start.sh && ./start.sh
```

### 方式二：手动启动

**后端：**

```bash
cd backend
python -m venv venv
.\venv\Scripts\activate        # Windows
source venv/bin/activate       # Linux/Mac
pip install -r requirements.txt
python main.py                 # http://localhost:8000
```

**前端（新终端）：**

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

### 方式三：Docker Compose

```bash
docker-compose up -d
```

启动 MySQL(3306)、Redis(6379)、后端(8000)、前端(5173) 四个服务。

## 🌐 访问地址

| 服务     | 地址                         |
| -------- | ---------------------------- |
| 前端应用 | http://localhost:5173        |
| 后端 API | http://localhost:8000        |
| API 文档 | http://localhost:8000/docs   |
| ReDoc    | http://localhost:8000/redoc  |
| 健康检查 | http://localhost:8000/health |

## 🔗 API 端点

| 方法 | 端点                                             | 描述                           |
| ---- | ------------------------------------------------ | ------------------------------ |
| GET  | `/api/data/nas100`                               | 最新 NAS100 指数行情           |
| GET  | `/api/data/status`                               | 系统运行状态                   |
| GET  | `/api/stocks/list`                               | 标的列表（成份股 + 加密货币）  |
| GET  | `/api/stocks/quotes?symbols=AAPL,MSFT&period=5d` | 批量最新行情（最多 50 个标的） |
| GET  | `/api/stocks/{symbol}?period=1mo`                | 单标的历史 K 线数据            |
| POST | `/api/stocks/fetch`                              | 手动触发全量数据抓取           |
| GET  | `/api/holdings`                                  | 获取持仓数据                   |
| PUT  | `/api/holdings`                                  | 保存持仓数据（覆盖式，跨设备） |

**period 支持**：`1d` `5d` `1mo` `3mo` `6mo` `1y` `2y` `3y` `5y` `10y` `ytd` `max`

## ⚙️ 配置

### 后端 `backend/.env`（参考 `.env.example`）

```env
APP_NAME="AssetWise"
DEBUG=True
DATABASE_URL="sqlite+aiosqlite:///./AssetWise.db"   # MySQL: mysql+aiomysql://user:pass@host:3306/db
REDIS_URL="redis://localhost:6379/0"
REDIS_TTL_SHORT=300     # 短周期缓存秒数（1d/5d/1mo）
REDIS_TTL_LONG=21600    # 长周期缓存秒数（3mo+）
API_HOST="0.0.0.0"
API_PORT=8000
FRONTEND_URL="http://localhost:5173"
NAS100_SYMBOL="^NDX"
```

### 前端 `frontend/.env`

```env
VITE_API_URL=http://localhost:8000
```

## ⏰ 定时任务与缓存策略

- **定时任务**：每天美东时间 9:30 AM 自动抓取指数 + 全部成份股最新数据
- **缓存 TTL**：盘中（美东 9:30–16:00）及加密货币 5 秒；非盘中短周期 300 秒、长周期 6 小时
- **前端刷新**：每 10 秒刷新一次（加密货币全天刷新，页面在后台时暂停），自选行情每批最多 20 个标的一次请求
- **降级链路**：Redis 缓存 → 数据库存量数据 → Yahoo Finance 实时抓取（失败自动回退 DB）

## 🧪 测试

```bash
cd backend
python -m unittest test_tasks
```

## 🛠️ 技术栈

| 层     | 技术                                                           |
| ------ | -------------------------------------------------------------- |
| 前端   | Vue 3（组合式 API）、Vite、lightweight-charts、lucide-vue-next |
| 后端   | FastAPI、Uvicorn、httpx（异步）、APScheduler                   |
| 存储   | SQLAlchemy Async + SQLite / MySQL、Redis 缓存（内存回退）      |
| 数据源 | [Yahoo Finance](https://finance.yahoo.com/) Chart API          |
| 部署   | Docker / Docker Compose                                        |

## 📚 相关文档

- [DEPLOYMENT.md](./DEPLOYMENT.md) — 详细部署和配置指南
- [backend/README.md](./backend/README.md) — 后端说明
- [frontend/README.md](./frontend/README.md) — 前端说明

## 📝 许可证

MIT License
