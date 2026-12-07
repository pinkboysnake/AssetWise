# AssetWise - 前端

Vue 3 + Vite 构建的纳斯达克100实时数据监控仪表盘。

## 项目结构

```
frontend/
├── public/                 # 静态资源
├── src/
│   ├── api/
│   │   └── stockService.js # API服务接口
│   ├── components/
│   │   └── Dashboard.vue   # 主仪表盘组件
│   ├── assets/
│   ├── App.vue             # 根组件
│   ├── main.js             # 应用入口
│   └── style.css           # 全局样式
├── index.html
├── vite.config.js          # Vite配置
├── package.json
└── .env                    # 环境变量
```

## 安装和运行

### 1. 安装依赖

```bash
npm install
```

### 2. 配置环境变量

创建 `.env` 文件，配置API地址：

```
VITE_API_URL=http://localhost:8000
```

### 3. 启动开发服务器

```bash
npm run dev
```

应用将在 `http://localhost:5173` 启动

### 4. 构建生产版本

```bash
npm run build
```

## 功能特性

- 📊 实时显示纳斯达克100指数
- 📈 展示NAS100成份股（前30支）
- 🔍 搜索和过滤股票
- 📉 查看股票历史数据（多个时间周期）
- 🔄 手动刷新数据
- 恐惧和贪婪指数仪表盘：采用分段圆角半圆弧与圆点游标样式，展示 1天前、一周前、一个月前、一年前的历史情绪标签与分值，以及年度最高值与最低值；随美股 / 加密货币切换来源，缺失历史值显示 `—`。
- 🎨 响应式设计，支持移动设备
- ⚡ 高性能，基于Vue 3和Vite

## 主要组件

### Dashboard.vue

主仪表盘组件，包含：

- 纳斯达克100指数卡片
- 成份股列表
- 股票详细数据视图
- 数据刷新控制

### stockService.js

API服务模块，提供以下函数：

- `fetchNAS100Data()` - 获取NAS100指数
- `fetchSystemStatus()` - 获取系统状态
- `fetchStocksList()` - 获取成份股列表
- `fetchStockData(symbol, period)` - 获取股票数据
- `triggerDataFetch()` - 手动触发数据获取

## API地址

确保后端服务运行在 `http://localhost:8000`

如需更改，编辑 `.env` 文件中的 `VITE_API_URL`

## 浏览器支持

- Chrome (latest)
- Firefox (latest)
- Safari (latest)
- Edge (latest)

## 开发模式

开发时使用热模块替换 (HMR)，文件改动会自动刷新。

## 需要实现的功能

- [ ] 数据缓存
- [ ] 离线支持
- [ ] 数据导出（CSV/Excel）
- [ ] 图表展示（ECharts/Chart.js）
- [ ] 用户偏好设置
- [ ] 深色模式支持
- [ ] 国际化 (i18n)
