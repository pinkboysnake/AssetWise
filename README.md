# 📈 AssetWise 资产策略分析系统

一个基于 **Vue 3 + FastAPI** 的全栈行情工作台：自动抓取纳斯达克100、标普500、成份股、主流加密货币与全球指数行情，提供 K 线图表、技术指标、交易策略回测、资产相关系数、汇率换算、美债收益率、美联储利率双轴走势和个人账单分析。

## ✨ 功能特性

### 行情工作台（前端）

- **专业 K 线图表**（lightweight-charts）
  - 行情和策略图表工具栏的「TradingView ↗」可在新标签页查看当前标的，并携带所选日、周或月线周期。
  - 日 / 周 / 月线切换，支持 1个月 / 3个月 / 6个月 / 1年 / 3年 / 5年 / 10年 / 15年 / 20年 / 25年 / 30年历史范围；历史不足时显示可用数据
  - 十字光标、缩放、自适应、全屏、图表截图、K 线 CSV 导出
  - 区间测量工具（点选两点查看涨跌幅）
- **技术指标**
  - 均线 MA(20, 60, 120)、MACD(12, 26, 9)、成交量
  - “指标”菜单可开启 RSI(14) 相对强弱指数，在行情和策略图表底部显示曲线、30/70 参考线与悬停数值；按完整日线历史计算并对应到当前日/周/月 K 线（周/月线取该周期最后一个交易日的日线 RSI），与 RSI 策略信号口径一致；使用 Wilder 平滑算法（零平均跌幅时为 100），不改变策略原本的日线回测周期；“RSI超买超卖”策略在图上标出区间内每个 RSI<30 / >70 的交易日，收益仍按实际成交计算
  - RSI 曲线区占绘图区约 25%，采用 3px 曲线和加粗 16px 数值；启用时成交量和 MACD 区域随之上移，关闭后恢复原布局
  - “指标”菜单可开启 KDJ(9,3,3) 随机指标，按当前显示的日/周/月 K 线计算（与 MACD 一致）：RSV = (收盘 − 9 期最低) / (9 期最高 − 9 期最低) × 100（最高等于最低时取 50），K、D 以 50 为初值做 1/3 平滑，J = 3K − 2D；在图表最底部显示 K/D/J 三条曲线、80/20 参考线与悬停数值，坐标至少覆盖 0–100 并随 J 值扩展
  - “指标”菜单可开启 DMI(14) 趋向指标，显示 +DI（绿）、−DI（红）、ADX（金）三条曲线、ADX 25 参考线与悬停数值；与“ADX趋势跟踪”策略同口径，按完整日线历史以 Wilder 平滑计算并对应到当前日/周/月 K 线（周/月线取该周期最后一个交易日的日线值）；+DI/−DI 需 15 根、ADX 需 28 根日线预热；坐标从 0 起、至少覆盖到 50
  - 底部指标区自下而上依次为 KDJ、RSI、DMI：开启 1 个时占约 30% 高度，2 个各约 20%，3 个各约 15%，K 线、成交量和 MACD 区域相应上移
  - “指标”菜单可直接修改各曲线指标参数（MA 三条周期、MACD 快/慢/信号周期、RSI 周期、KDJ 的 N/M1/M2、DMI 周期），本地持久化并支持一键“恢复默认”；自定义参数仅作用于图表显示，不改变内置策略固定回测规则
  - 买卖点标记与策略区间色带叠加
  - 图表成交标记使用加粗小写 `b`（买入/回补，在 K 线下方）、`s`（卖出/开空，在 K 线上方），坐标轴字体保持不变；`stop` 表示停止定投而非卖出，标记不代表纵轴成交价，悬停明细保留实际成交价和中文说明
- **交易策略回测**（内置策略卡片，点击可在图上查看买卖标记）
  - 在「行情摘要与策略说明」查看当前策略的历史模拟明细：按交易日列出标的收盘价、信号、执行操作及扣费后的账户资产。默认显示最近 10 条，可翻页或仅看操作日。定投按持仓市值展示，已取回资金不计入账户；轮动和配对策略的价格列仍为当前图表标的，资产列为整个组合。
  - 我的策略 · 均线梯度定投（每日 100 元 ± 25× 低于/高于 MA20·60·120）
  - 我的策略 · 均线分档定投（差值 10~100 共 10 个版本：每日按 MA20 → MA60 → MA120 顺序判断，不低于 MA20 投 100 元，MA20~MA60 投 100+差值，MA60~MA120 投 100+2×差值，跌破 MA120 投 100+3×差值；如差值 20 为 100/120/140/160 元，只买不卖）
  - 我的策略 · RSI超卖加码定投（日线 RSI(14) 严格低于 30 时，每个交易日投入 10000 元；其余交易日含 RSI 预热期投 100 元，加码日不叠加 100 元；连续超卖连续加码，只买不卖，不判定事后最低点，无累计投入上限）
  - 普通定投 · 每日 / 每周一 / 每月 1 号 100 元（周一或 1 号休市时顺延至本周/本月首个交易日；回测范围从周期中途开始时该周期不补买）
  - MA20 / MA60 / MA120 跌破日定投、涨回停止
  - KDJ(9,3,3) 金叉死叉：K 上穿 D 买入、下穿卖出；超买超卖过滤版要求交叉当天 K、D 均低于 20 才买入，均高于 80 才卖出。
  - DMI(14) 金叉死叉：+DI 上穿 −DI 买入、下穿卖出；ADX 过滤版仅在金叉当天 ADX > 25 才买入，卖出不限 ADX。这四条策略按日线全仓买卖，不补做被过滤的信号。
  - BTC · 156 周均线倍数定投（倍数 ≤1 日投 100 元，进入顶部区停止）
  - 趋势 / 动量 / 突破 / 均值回归 / 网格 / 轮动 / 配对 / 价值平均等策略，可按类型筛选，按年化收益或总收益排序；具备完整开平仓或轮动段的策略展示**盈亏比**
  - 回测口径：每笔成交 0.1% 手续费；闲置现金按 13 周美债收益率（^IRX）计息；非美元资产按汇率折算美元；年化收益按资金流 XIRR 计算（不足 90 天不年化）；行情页与策略回测的夏普比率统一使用下文公式
  - 策略页与行情图表共用 1个月至30年的范围选项；指标使用完整历史预热，参考指数和汇率不再受10年上限限制；策略结果可按登录用户隔离保存到数据库并读取展示存档状态
  - 策略页行情摘要下方的「资金与仓位」列出当前策略的本金、每次买卖比例或金额、现金计息、手续费及止盈止损规则。点击卡片的“在上方图表显示买卖点”时，仓位说明、模拟明细与图表同步切换。
  - 买卖点图表顶部提供“收起图表 / 展开图表”按钮并记忆折叠状态；底边仍可拖动调整高度、向上拖到底收起，双击恢复默认
  - 策略页底部行情摘要与详细说明共用可拖动面板：向上拖动增高（最高可拖到顶部，完全占用上方策略区域），向下拖至最小高度可折叠；双击拖动条恢复默认高度，并与图表页高度分别记忆
  - 说明按实际算法区分“停止定投”和“卖出”，并注明网格每格为固定份数等与简短标签容易混淆的细节
  - 历史回测存在过拟合风险，结果仅供参考
- **资产相关系数**
  - 黄金（GLD）、标普500、纳斯达克100、比特币、美国13周美债收益率、美元指数、布伦特原油（BZ=F，显示代码 BRN1!）7类基准资产，切换至比特币时额外展示与 ETH、SOL、HYPE、PEPE、DOGE 的加密货币相关性（共12个标的）
  - 支持 1个月 / 3个月 / 6个月 / 1年 / 3年 / 5年 / 10年 / 20年共8个窗口，提供两两相关矩阵、按所选窗口降序排列的比较表、散点图与回归线
  - 使用共同交易日的日收益率计算 Pearson 相关系数；美债使用收益率日变动（基点），不是债券价格回报
  - 数据不足20年的资产按实际重叠区间计算，可查看样本数和起止日期；不补造历史数据
  - 一次批量请求获取所需历史，服务端缓存快照5分钟并合并并发查询；前端复用收益率序列和各窗口计算结果，切换年限无需重新取数
- **汇率**
  - 支持 USD、EUR、HKD、TWD、JPY、KRW、AUD、SGD 对人民币交叉汇率及涨跌幅展示，30 秒自动刷新并本地缓存上次结果
- **账单分析**
  - 上传 ICOST 月度账单截图，本地 OCR（rapidocr，免费、离线）自动识别收支与类别明细并存入数据库；同时支持卡片版报告和长图版报告（Expense & Income / Claims / Transfer / Expense Categories / Monthly Summary），长图版额外识别结余、日均支出、退款、优惠、手续费、报销、还款、收款、各类别较上月变化，并把每日汇总表写入当月每日收支（覆盖该月原有每日数据）；英文类别名自动转为中文
  - 支出构成环形图、类别明细（含较上月变化）、花费分析（含环比、单日最高支出、类别增减）、每月收支趋势图、当月每日收支图
  - Excel 导入 / 导出：工作簿含月度汇总、类别明细、类别对比、图表分析（每月折线图、类别饼图）、每日明细（每日折线图）；在「每日明细」表填写的每日收支导入后同样入库
- **美债收益率**
  - 数据来自美国财政部 CMT 收益率（FRED 公开数据）：1个月 / 3个月 / 6个月 / 1年 / 2年 / 10年
  - 收益率曲线（最新 / 1个月前 / 1年前）、历史走势、期限利差（10Y-2Y、10Y-3M，倒挂标识）
- **美联储利率**：横坐标为时间，左纵坐标为资产收盘价（Yahoo Finance 日线，支持切换纳斯达克100、标普500、黄金 ETF `GLD`、美元指数 `DX-Y.NYB`、比特币 `BTC-USD`，默认纳斯达克100），右纵坐标为美联储联邦基金目标利率阶梯线（FRED `DFEDTARU`/`DFEDTARL`/`DFEDTAR` 与有效利率 `DFF`），支持 1年 / 3年 / 5年 / 10年 / 20年 历史范围切换与十字光标联动查看当日价格及目标利率区间。
- **板块地图**：提供 Finviz 标普500 板块热力图（按市值分块、按当日涨跌着色）的入口；Finviz 禁止被嵌入其他网站，点击后在新窗口打开。
- **其它**
  - 自选列表（localStorage 持久化）、标的搜索（可添加任意 Yahoo 代码到自选），右侧自选栏可拖拽调宽（向左最多拖到图表工具栏）、向右拖到底完全折叠，详情面板高度可拖拽；图表页底部行情指标面板可向上拖到顶部（完全占用图表区域），双击恢复默认
  - 护眼 / 深色 / 浅色主题、实时时钟
  - 覆盖 NAS100 成份股、BTC / ETH / SOL / HYPE / DOGE / PEPE / RWUSD 等加密货币、标普500、美债收益率指数（^IRX / ^FVX / ^TNX / ^TYX）、富时100（UK100）、日经225、KOSPI
  - 搜索“3个月美债”或 `IRX` 可查看美国 13 周（约 3 个月）短期国债的年化收益率（%），不是债券价格。

### 夏普比率口径

行情页与提供夏普指标的策略回测复用同一计算函数：

$$
	ext{夏普比率}=\frac{\text{XIRR 年化收益}-\text{区间平均无风险利率}}{\text{曲线估计的年化波动率}}
$$

- **收益曲线**：行情页将所选区间的日收盘价归一化为初始 10,000 的持有曲线，不扣交易费用、不含分红；策略回测使用包含手续费和闲置现金利息的模拟账户曲线。因此计算口径一致，不代表两者结果相同。
- **年化收益**：夏普计算使用区间起始本金与期末价值的 XIRR，按实际天数、每年 365 天折算，不使用日超额收益的算术平均。
- **无风险利率**：美国 13 周美债收益率 `^IRX`，按每个曲线日期对齐当日或之前最新的已知收益率，取区间内可用值的算术平均并除以 100；不使用未来数据。完全缺失时按 0% 处理，部分缺失时仅平均可用值。
- **波动率分母**：相邻曲线收益率 `V[t] / V[t-1] - 1` 的总体标准差，乘以 `sqrt(n / T)`；`n` 为有效收益样本数，`T` 为区间实际天数除以 365。不固定使用每年 252 或 365 个样本。
- **不计算的情况**：区间不足 90 天、有效收益样本少于 20 个、XIRR 无解或波动率为零时显示不可用；美债收益率指数不是投资价格，不适用行情夏普指标。不是所有策略都提供夏普比率。
- **与旁列指标的区别**：行情页单独展示的年化收益率仍为价格复合年化，年化波动率仍为日收益样本标准差乘以 `sqrt(252)`（股票、指数等）或 `sqrt(365)`（加密资产）。它们没有随夏普口径统一而更改，不能直接用旁列数值相除复算夏普率。

### API 服务（后端）

- FastAPI 异步 RESTful 接口，GZip 压缩响应，JWT + 验证码登录（含频控保护）；行情、相关系数、策略、账单等业务接口均需登录，策略与账单数据按登录用户严格隔离
- **安全默认值**：默认只监听 127.0.0.1；`DEBUG` 与注册默认关闭；JWT 密钥与管理员密码不再写死在代码里；密码统一要求 8~64 位
- **多级缓存**：Redis（默认），连接失败自动回退进程内内存缓存并定期自动重连
- **相关系数快照**：批量返回12个资产（7类宏观基准 + 5个加密资产）的日期与收盘价，只传输20年窗口及起点前参考日所需的数据；部分资产失败单独报告错误，失败快照不缓存
- **数据持久化**：SQLAlchemy Async，主库由 `DATABASE_URL` 决定（MySQL / SQLite，连接失败自动回退 SQLite）；行情、策略、账单每日明细均采用批量 SQL 写入；旧版单用户表结构启动时自动平滑迁移为多用户隔离表结构
- **自动备份**：主库为 MySQL 时每天 3:30 全量备份到 `backend/AssetWise.db`（手动：`python backup_db.py`）
- **美韩个股自选**：行情图表默认加入 SpaceX、特斯拉、英伟达、Anthropic、谷歌、Meta、Circle、Robinhood、SK 海力士、美光和 Palantir。SK 海力士（`000660.KS`）以韩元报价，其余以美元报价。可按名称或代码搜索，也可取消收藏。
- **A股红利指数**：行情图表自选默认加入中证红利（`000922.CSI`）、红利低波（`H30269.CSI`）和上证红利（`000015.SH`）。按名称或代码搜索，使用[中证指数](https://www.csindex.com.cn/)的价格指数日线，周线和月线由日线聚合，不含分红再投资。
- **场外基金行情**：自选默认加入南方标普红利低波50ETF联接A（`008163`），可按代码或名称搜索。行情图使用[南方基金](https://www.nffund.com/new/personal-financing/detail.html?fundCode=008163)的复权收益走势（红利再投资），对比业绩基准和沪深300，展示区间最大回撤及回撤时间。默认近1年，可选近1月、近3月、近6月、成立以来或自定义日期。顶部报价、自选和历史明细仍使用[天天基金](https://fund.eastmoney.com/008163.html)公布的人民币单位净值，非盘中报价；报价涨跌和策略回测不含现金分红。
- **上游降级**：Yahoo Finance 不可用时自动回退数据库存量数据
- **数据校验**：OHLCV 合法性、有限数值、标的符号格式与一致性校验；少量异常 K 线跳过或在 1% 误差内修正，异常过多则拒绝整批数据
- **定时任务**：APScheduler 每 30 分钟自动抓取全量数据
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
│           ├── data.py         # /api/data/*        指数、贪婪恐慌与系统状态
│           ├── stocks.py       # /api/stocks/*      列表、批量行情、相关性快照、历史K线
│           ├── strategies.py   # /api/strategies    交易策略读写（按用户隔离）
│           ├── bills.py        # /api/bills/*       账单上传、导入导出（按用户隔离）
│           └── treasury.py     # /api/treasury      美债收益率
├── frontend/                   # Vue 3 + Vite 前端
│   ├── src/
│   │   ├── App.vue
│   │   ├── api/stockService.js # API 服务层（统一请求封装、超时处理）
│   │   ├── strategies.js       # 策略回测引擎（手续费、现金利息、XIRR、夏普、盈亏比）
│   │   ├── correlations.js     # 相关系数、收益率预处理、窗口结果复用
│   │   ├── referenceStore.js   # 回测参考序列（美债、汇率等）缓存
│   │   ├── format.js / symbols.js  # 数字格式化 / 标的名称与代码校验
│   │   └── components/
│   │       ├── MarketWorkspace.vue  # 行情工作台主界面（图表/自选/数据视图）
│   │       ├── StrategyView.vue     # 策略回测页
│   │       ├── CorrelationView.vue  # 资产相关矩阵、窗口比较与散点图
│   │       ├── BillAnalysis.vue     # 账单分析（OCR 上传、Excel 导入导出、趋势图）
│   │       ├── TreasuryYields.vue   # 美债收益率（曲线、走势、利差）
│   │       ├── FxRates.vue          # 外币对人民币汇率看板
│   │       ├── FedImpact.vue        # 美联储利率与资产价格双坐标走势图
│   │       ├── FinvizMap.vue        # 标普500 板块热力图入口
│   │       ├── CandleChart.vue      # K线图表（K线、均线、MACD、RSI、KDJ、DMI、量、标记）
│   │       └── ClockLabel.vue       # 实时时钟
│   ├── package.json
│   ├── tests/                  # 策略、相关系数、行情刷新与主题测试（node --test）
│   └── Dockerfile
├── data/                       # 数据目录
├── docker-compose.yml          # MySQL + Redis + 前后端一键编排
├── start.bat / start.sh        # 快速启动脚本
├── DEPLOYMENT.md               # 详细部署指南
└── README.md
```

## 🚀 快速开始

### 前提条件

- Python 3.10+（推荐 3.11 / 3.12；固定版本依赖在更新的 Python 上可能存在安装兼容问题）
- Node.js 22.12+，或 Node.js 20.x 的 20.19+ 版本（Vite 8 要求）
- （可选）Redis / MySQL，未安装时自动回退内存缓存与 SQLite

### 方式一：一键启动脚本

```bash
# Windows
start.bat

# Linux / Mac
chmod +x start.sh && ./start.sh
```

### 方式二：手动启动

**后端（Windows PowerShell，首次安装）：**

```powershell
cd backend
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
.\venv\Scripts\python.exe main.py
```

已有 `backend/venv` 时，以后从项目根目录启动只需：

```powershell
cd backend
.\venv\Scripts\python.exe main.py
```

无需先激活虚拟环境。如果已经在 `backend` 目录，直接执行第二行。项目根目录的 `venv` 与 `backend/venv` 是不同环境，请使用后端环境，避免 `ModuleNotFoundError: No module named 'fastapi'`。

**后端（Linux / macOS，首次安装）：**

```bash
cd backend
python3 -m venv venv
./venv/bin/python -m pip install -r requirements.txt
./venv/bin/python main.py
```

首次启动前按下文配置后端 `.env`；如果没有账号，使用账号管理命令创建。后端由 Uvicorn 运行 FastAPI，默认地址为 `http://127.0.0.1:8000`，保持终端打开，按 `Ctrl+C` 停止。

**前端（从项目根目录另开终端）：**

```bash
cd frontend
npm install
npm run dev                    # http://localhost:5173
```

如果 PowerShell 阻止运行 `npm.ps1`，使用 `npm.cmd install` 和 `npm.cmd run dev`。后续启动无需重复安装依赖。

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
| GET    | `/api/stocks/correlations`                       | 12个资产相关性历史快照，缓存5分钟    |
| GET    | `/api/stocks/{symbol}?period=1mo`                | 单标的历史 K 线数据                  |
| POST   | `/api/stocks/fetch`                              | 手动触发全量数据抓取                 |
| GET    | `/api/strategies`                                | 获取当前用户已保存的交易策略         |
| PUT    | `/api/strategies`                                | 保存当前用户的交易策略（最多200个）  |
| GET    | `/api/bills`                                     | 当前用户的月度账单列表               |
| GET    | `/api/bills/daily`                               | 当前用户的每日收支明细               |
| POST   | `/api/bills/upload`                              | 上传账单截图，OCR 解析并保存         |
| POST   | `/api/bills/import`                              | 导入 Excel 账单                      |
| GET    | `/api/bills/export`                              | 导出 Excel（含图表）                 |
| DELETE | `/api/bills/{month}`                             | 删除某月账单（同步清理当月每日明细） |
| GET    | `/api/treasury`                                  | 美债收益率日度历史（FRED）           |
| GET    | `/api/auth/captcha` / `/me` / `/options`         | 验证码 / 当前用户 / 是否开放注册     |
| POST   | `/api/auth/login` / `/register`                  | 登录 / 注册（默认关闭）              |

**period 支持**：`1d` `5d` `1mo` `3mo` `6mo` `1y` `2y` `3y` `5y` `10y` `15y` `20y` `25y` `30y` `ytd` `max`。这是历史行情 API 的范围，前端行情及策略按钮使用上文列出的范围。

**相关性快照**：`/api/stocks/correlations` 返回 `history`、`errors` 和 `timestamp`。`history` 按资产代码存放 `{date, close}` 日线，`errors` 按资产代码报告失败原因；20年窗口之前保留参考价格以计算首日收益率。页面展示的是快照时间，缓存有效期内不会因重复查询而伪装成新数据。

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

账号管理：在 `backend` 目录执行 `.\venv\Scripts\python.exe set_password.py <用户名>` 创建账号或修改密码；Linux / macOS 使用 `./venv/bin/python set_password.py <用户名>`。所有账号共享同一份持仓、策略和账单数据。

### 前端 `frontend/.env`

```env
VITE_API_URL=http://localhost:8000
```

## ⏰ 定时任务与缓存策略

- **定时任务**：每 30 分钟自动抓取指数 + 全部成份股最新数据（启动时立即执行一次）；每天本地 3:30 备份 MySQL 到 SQLite
- **行情缓存 TTL**：盘中（美东 9:30–16:00）及加密货币、外汇、期货行情 2 秒；其他情况下短周期 300 秒、长周期 6 小时
- **相关性快照**：独立缓存5分钟，同一轮并发请求共享取数；只缓存全部资产成功的快照。首次查询耗时仍取决于行情源，5分钟缓存不代表实时行情。
- **前端刷新**：当前图表盘中每 3 秒增量刷新最近 5 天（加密货币全天刷新），侧栏报价每 10 秒刷新，每批最多 50 个标的；后台标签页暂停，回到页面立即刷新，慢请求不重叠。刷新频率不代表数据源实时性，Yahoo 行情仍可能延迟，失败时可能使用数据库旧数据。
- **降级链路**：优先读取缓存；满足覆盖范围与收盘确认条件时可使用数据库，否则请求 Yahoo Finance，失败时尝试数据库存量数据。完整历史 `max` 不再仅凭数据库记录条数判断完整，避免把10年数据误用于20年分析。

## 🧪 测试

从项目根目录运行（Windows PowerShell）：

```powershell
Push-Location backend
.\venv\Scripts\python.exe -m unittest test_tasks test_bill_excel
Pop-Location

Push-Location frontend
npm.cmd test
npm.cmd run build
Pop-Location
```

Linux / macOS 可分别在 `backend`、`frontend` 目录使用 `./venv/bin/python -m unittest test_tasks test_bill_excel`、`npm test` 和 `npm run build`。测试覆盖行情校验与缓存、相关性快照与并发合并、20年计算窗口、策略回测、账单 Excel 和主题等功能。

## 🛠️ 技术栈

| 层     | 技术                                                                                                      |
| ------ | --------------------------------------------------------------------------------------------------------- |
| 前端   | Vue 3（组合式 API）、Vite 8、lightweight-charts、lucide-vue-next、simple-statistics                       |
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
