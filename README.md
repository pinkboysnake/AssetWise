# 🚀 AssetWise 资产策略分析系统

一个全栈应用，用于自动获取和实时监控纳斯达克100指数及其成份股的价格数据。

## 📋 项目概述

该系统由两部分组成：

### 前端 (Vue 3 + Vite)

- 实时数据仪表盘
- 纳斯达克100指数展示
- 成份股列表和详细数据
- 响应式设计

### 后端 (FastAPI + Python)

- RESTful API服务
- 定时自动数据获取
- 数据缓存管理
- CORS跨域支持

## 📁 项目结构

```
nas100_strategy/
├── frontend/               # Vue 3前端应用
│   ├── src/
│   │   ├── api/           # API服务层
│   │   ├── components/    # Vue组件
│   │   ├── App.vue
│   │   └── main.js
│   ├── package.json
│   └── vite.config.js
├── backend/                # FastAPI后端应用
│   ├── app/
│   │   ├── main.py        # 主应用文件
│   │   ├── config.py      # 配置文件
│   │   ├── models.py      # 数据模型
│   │   ├── tasks.py       # 异步任务
│   │   └── routers/       # API路由
│   ├── venv/              # Python虚拟环境
│   ├── requirements.txt
│   └── main.py
└── README.md
```

## 🚀 快速开始

### 前提条件

- Node.js 16+
- Python 3.8+
- npm 或 yarn

### 后端设置

1. **进入后端目录**

```bash
cd backend
```

2. **创建虚拟环境**

```bash
python -m venv venv
```

3. **激活虚拟环境**

- Windows:

```bash
.\venv\Scripts\activate
```

- Linux/Mac:

```bash
source venv/bin/activate
```

4. **安装依赖**

```bash
pip install -r requirements.txt
```

5. **启动后端服务**

```bash
python main.py
```

服务器将在 `http://localhost:8000` 运行

### 前端设置

在新的终端窗口中：

1. **进入前端目录**

```bash
cd frontend
```

2. **安装依赖**

```bash
npm install
```

3. **启动开发服务器**

```bash
npm run dev
```

应用将在 `http://localhost:5173` 打开

## 🔗 API文档

启动后端后，访问以下地址查看API文档：

- Swagger UI: http://localhost:8000/docs
- ReDoc: http://localhost:8000/redoc

### 主要API端点

| 方法 | 端点                   | 描述               |
| ---- | ---------------------- | ------------------ |
| GET  | `/api/data/nas100`     | 获取最新NAS100数据 |
| GET  | `/api/data/status`     | 获取系统状态       |
| GET  | `/api/stocks/list`     | 获取成份股列表     |
| GET  | `/api/stocks/{symbol}` | 获取股票历史数据   |
| POST | `/api/stocks/fetch`    | 手动触发数据获取   |

## ⏰ 定时任务

系统内置定时任务：

- **执行时间**: 每天美国东部时间 9:30 AM（纳斯达克开盘）
- **任务**: 自动获取纳斯达克100指数和成份股最新数据

## 🛠️ 技术栈

### 前端

- Vue 3 - 渐进式JavaScript框架
- Vite - 下一代前端构建工具
- Fetch API - 数据请求

### 后端

- FastAPI - 现代化Python Web框架
- Uvicorn - ASGI服务器
- APScheduler - 定时任务调度
- yfinance - Yahoo Finance数据获取
- Pydantic - 数据验证

## 📊 数据源

所有股票和指数数据来自 [Yahoo Finance](https://finance.yahoo.com/)

## 🔧 配置

### 后端配置

编辑 `backend/.env` 文件：

```
APP_NAME="AssetWise"
DEBUG=True
API_HOST="0.0.0.0"
API_PORT=8000
FRONTEND_URL="http://localhost:5173"
NAS100_SYMBOL="^NDX"
```

### 前端配置

编辑 `frontend/.env` 文件：

```
VITE_API_URL=http://localhost:8000
```

## 📈 功能特性

- ✅ 实时数据展示
- ✅ 定时自动获取
- ✅ 股票搜索过滤
- ✅ 多时间周期数据查询
- ✅ 响应式设计
- ✅ RESTful API
- ✅ 完整的错误处理
- ✅ CORS跨域支持

## 🚧 待开发功能

- [ ] 数据库持久化
- [ ] 数据分析和统计
- [ ] 图表展示
- [ ] 用户认证系统
- [ ] 数据导出功能
- [ ] 深色模式
- [ ] 国际化支持
- [ ] WebSocket实时推送

## 🐛 故障排除

### 前后端无法连接

- 检查后端服务是否运行在 http://localhost:8000
- 检查前端 `.env` 文件中的 `VITE_API_URL` 配置
- 检查浏览器控制台是否有CORS错误

### 数据无法获取

- 检查网络连接
- 检查 yfinance 是否正确安装
- 查看后端日志是否有错误信息

### 定时任务未执行

- 检查后端是否正常运行
- 检查系统时区设置
- 查看后端日志获取详细信息

## 📝 许可证

MIT License

## 👨‍💻 开发者

Created with ❤️ for stock market data enthusiasts

## 📧 反馈和支持

如有问题或建议，欢迎提交Issue或Pull Request。
