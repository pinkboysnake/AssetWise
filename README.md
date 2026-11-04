# 📈 AssetWise 资产策略分析系统

一个基于 **Vue 3 + FastAPI** 的全栈行情工作台：自动抓取纳斯达克100、标普500、成份股、主流加密货币与全球指数行情，提供 K 线图表、技术指标、定投策略回测、持仓分析、美债收益率和个人账单分析。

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
  - 趋势 / 动量 / 突破 / 均值回归 / 网格 / 轮动 / 配对 / 价值平均等策略，可按类型筛选，按年化收益排序
  - 回测口径：每笔成交 0.1% 手续费；闲置现金按 13 周美债收益率（^IRX）计息；非美元资产按汇率折算美元；年化收益按资金流 XIRR 计算（不足 90 天不年化），夏普比率扣除无风险利率
  - 策略页可切换 1年 / 3年 / 5年 / 10年 回测区间，策略结果可保存到数据库（策略表）
  - 历史回测存在过拟合风险，结果仅供参考
- **持仓分析**
  - 输入各资产持仓数量或金额，按最新价与 USD/CNY 换算为人民币
  - 可添加任意 Yahoo 代码作为自定义资产（USD / CNY 计价），数量为 0 时可删除
  - 行情获取失败时使用本地缓存价格并提示数据时间
  - 持仓金额饼图、最大持仓、加仓金额管理（数据自动保存到服务器，换设备可见）
- **账单分析**
  - 上传 ICOST 月度账单截图，本地 OCR（rapidocr，免费、离线）自动识别收支与类别明细并存入数据库
  - 支出构成环形图、类别明细、花费分析（含环比）、每月收支趋势图、当月每日收支图
  - Excel 导入 / 导出：工作簿含月度汇总、类别明细、类别对比、图表分析（每月折线图、类别饼图）、每日明细（每日折线图）；在「每日明细」表填写的每日收支导入后同样入库
- **美债收益率**
  - 数据来自美国财政部 CMT 收益率（FRED 公开数据）：1个月 / 3个月 / 6个月 / 1年 / 2年 / 10年
  - 收益率曲线（最新 / 1个月前 / 1年前）、历史走势、期限利差（10Y-2Y、10Y-3M，倒挂标识）
- **其它**
  - 自选列表（localStorage 持久化）、标的搜索（可添加任意 Yahoo 代码到自选），左侧栏可拖拽调宽、向右拖到底完全折叠，详情面板高度可拖拽
  - 深色 / 浅色主题、实时时钟
  - 覆盖 NAS100 成份股、BTC / ETH / SOL / DOGE / PEPE / RWUSD 等加密货币、标普500、美债收益率指数（^IRX / ^FVX / ^TNX / ^TYX）、富时100（UK100）、日经225、KOSPI

### API 服务（后端）

- FastAPI 异步 RESTful 接口，GZip 压缩响应，JWT + 验证码登录（除登录注册外的接口均需登录）
- **安全默认值**：默认只监听 127.0.0.1；注册默认关闭；JWT 密钥与管理员密码不再写死在代码里
- **多级缓存**：Redis（默认），连接失败自动回退进程内内存缓存
- **数据持久化**：SQLAlchemy Async，主库由 `DATABASE_URL` 决定（MySQL / SQLite，连接失败自动回退 SQLite）；行情按日 upsert；持仓、策略、账单（含每日明细）均入库
- **自动备份**：主库为 MySQL 时每天 3:30 全量备份到 `backend/AssetWise.db`（手动：`python backup_db.py`）
- **上游降级**：Yahoo Finance 不可用时自动回退数据库存量数据
- **数据校验**：OHLCV 合法性、有限数值、标的符号格式与一致性校验；少量异常 K 线跳过或在 1% 误差内修正，异常过多则拒绝整批数据
- **定时任务**：APScheduler 每天美东 9:30（纳斯达克开盘）自动抓取全量数据
- CORS 跨域支持，Swagger / ReDoc 交互式文档

## 📁 项目结构

```
AssetWise/
├── backend/                    # FastAPI 后端
│   ├── main.py                 # 应用入口（CORS、GZip、APScheduler 调度）
│   ├── test_tasks.py           # 行情抓取单元测试
│   ├── test_bill_excel.py      # 账单 Excel 导入导出单元测试
│   ├── set_password.py         # 创建账号 / 修改密码
│   ├── backup_db.py            # 手动把 MySQL 备份到 AssetWise.db
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── .env.example
│   └── app/
│       ├── config.py           # 全局配置与标的列表（NAS100 + 加密货币）
│       ├── models.py           # Pydantic 数据模型
│       ├── tasks.py            # Yahoo 行情抓取、校验、缓存与降级逻辑
│       ├── treasury.py         # 美债收益率（FRED）抓取与缓存
│       ├── bill_ocr.py         # 账单截图 OCR 解析
│       ├── bill_excel.py       # 账单 Excel 导入 / 导出（含图表）
│       ├── cache.py            # Redis 缓存（内存回退）
│       ├── database.py         # 异步数据库（SQLite / MySQL）
│       └── routers/
│           ├── auth.py         # /api/auth/*        验证码、登录、注册
│           ├── data.py         # /api/data/*        指数与系统状态
│           ├── stocks.py       # /api/stocks/*      列表、批量行情、历史K线
│           ├── holdings.py     # /api/holdings      持仓数据读写（跨设备持久化）
│           ├── strategies.py   # /api/strategies    交易策略保存
│           ├── bills.py        # /api/bills/*       账单上传、导入导出
│           └── treasury.py     # /api/treasury      美债收益率
├── frontend/                   # Vue 3 + Vite 前端
│   ├── src/
│   │   ├── App.vue
│   │   ├── api/stockService.js # API 服务层（统一请求封装、超时处理）
│   │   ├── strategies.js       # 策略回测引擎（手续费、现金利息、XIRR、夏普）
│   │   ├── referenceStore.js   # 回测参考序列（美债、汇率等）缓存
│   │   ├── format.js / symbols.js  # 数字格式化 / 标的名称与代码校验
│   │   └── components/
│   │       ├── MarketWorkspace.vue  # 行情工作台主界面（图表/自选/数据视图）
│   │       ├── StrategyView.vue     # 策略回测页
│   │       ├── HoldingsView.vue     # 持仓分析页
│   │       ├── BillAnalysis.vue     # 账单分析（OCR 上传、Excel 导入导出、趋势图）
│   │       ├── TreasuryYields.vue   # 美债收益率（曲线、走势、利差）
│   │       ├── CandleChart.vue      # K线图表（K线、均线、MACD、量、标记）
│   │       ├── HoldingsPie.vue      # 持仓饼图
│   │       ├── ClockLabel.vue       # 实时时钟
│   │       └── Dashboard.vue        # 简易仪表盘组件
│   ├── package.json
│   ├── tests/                  # 策略引擎单元测试（node --test）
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

| 方法   | 端点                                             | 描述                                 |
| ------ | ------------------------------------------------ | ------------------------------------ |
| GET    | `/api/data/nas100`                               | 最新 NAS100 指数行情                 |
| GET    | `/api/data/status`                               | 系统运行状态                         |
| GET    | `/api/stocks/list`                               | 标的列表（成份股 + 加密货币 + 指数） |
| GET    | `/api/stocks/quotes?symbols=AAPL,MSFT&period=5d` | 批量最新行情（最多 50 个标的）       |
| GET    | `/api/stocks/{symbol}?period=1mo`                | 单标的历史 K 线数据                  |
| POST   | `/api/stocks/fetch`                              | 手动触发全量数据抓取                 |
| GET    | `/api/holdings`                                  | 获取持仓数据                         |
| PUT    | `/api/holdings`                                  | 保存持仓数据（覆盖式，跨设备）       |
| GET    | `/api/strategies`                                | 获取已保存的交易策略                 |
| PUT    | `/api/strategies`                                | 保存交易策略                         |
| GET    | `/api/bills`                                     | 月度账单列表                         |
| GET    | `/api/bills/daily`                               | 每日收支明细                         |
| POST   | `/api/bills/upload`                              | 上传账单截图，OCR 解析并保存         |
| POST   | `/api/bills/import`                              | 导入 Excel 账单                      |
| GET    | `/api/bills/export`                              | 导出 Excel（含图表）                 |
| DELETE | `/api/bills/{month}`                             | 删除某月账单                         |
| GET    | `/api/treasury`                                  | 美债收益率日度历史（FRED）           |
| GET    | `/api/auth/captcha` / `/me` / `/options`         | 验证码 / 当前用户 / 是否开放注册     |
| POST   | `/api/auth/login` / `/register`                  | 登录 / 注册（默认关闭）              |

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
API_HOST="127.0.0.1"   # 默认只允许本机访问
API_PORT=8000
FRONTEND_URL="http://localhost:5173"
NAS100_SYMBOL="^NDX"
JWT_SECRET=""         # 务必填随机字符串，留空则每次重启需重新登录
ALLOW_REGISTER=false   # 默认关闭注册
# ADMIN_PASSWORD=""   # 用户表为空时用它创建 admin；留空则不自动建号
```

账号管理：`cd backend && python set_password.py <用户名>` 创建账号或修改密码（所有账号共享同一份持仓/策略/账单数据）。

### 前端 `frontend/.env`

```env
VITE_API_URL=http://localhost:8000
```

## ⏰ 定时任务与缓存策略

- **定时任务**：每天美东时间 9:30 AM 自动抓取指数 + 全部成份股最新数据；每天本地 3:30 备份 MySQL 到 SQLite
- **缓存 TTL**：盘中（美东 9:30–16:00）及加密货币 2 秒；非盘中短周期 300 秒、长周期 6 小时
- **前端刷新**：当前图表盘中每 3 秒增量刷新最近 5 天（加密货币全天刷新），侧栏报价每 10 秒刷新，每批最多 50 个标的；后台标签页暂停，回到页面立即刷新，慢请求不重叠。刷新频率不代表数据源实时性，Yahoo 行情仍可能延迟，失败时可能使用数据库旧数据。
- **降级链路**：Redis 缓存 → 数据库存量数据 → Yahoo Finance 实时抓取（失败自动回退 DB）

## 🧪 测试

```bash
cd backend
python -m unittest test_tasks test_bill_excel

cd frontend
npm test
```

## 🛠️ 技术栈

| 层     | 技术                                                                                                      |
| ------ | --------------------------------------------------------------------------------------------------------- |
| 前端   | Vue 3（组合式 API）、Vite、lightweight-charts、lucide-vue-next                                            |
| 后端   | FastAPI、Uvicorn、httpx（异步）、APScheduler                                                              |
| 存储   | SQLAlchemy Async + SQLite / MySQL、Redis 缓存（内存回退）                                                 |
| 数据源 | [Yahoo Finance](https://finance.yahoo.com/) Chart API、[FRED](https://fred.stlouisfed.org/)（美债收益率） |
| 识别   | rapidocr-onnxruntime（本地 OCR）、openpyxl（Excel）                                                       |
| 部署   | Docker / Docker Compose                                                                                   |

## 📚 相关文档

- [DEPLOYMENT.md](./DEPLOYMENT.md) — 详细部署和配置指南
- [backend/README.md](./backend/README.md) — 后端说明
- [frontend/README.md](./frontend/README.md) — 前端说明

## 📝 许可证

MIT License
