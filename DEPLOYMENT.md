# 项目配置和部署指南

## 环境要求

### 开发环境

- **操作系统**: Windows 10+, macOS, Linux
- **Python**: 3.8+ (后端)
- **Node.js**: 16+ (前端)
- **npm/yarn**: 最新版本
- **Git**: 用于版本控制

### 生产环境

- **Docker**: 19.03+
- **Docker Compose**: 1.29+
- 或者单独的服务器部署

## 开发环境设置

### 1. 克隆或下载项目

```bash
cd nas100_strategy
```

### 2. 后端设置

#### 2.1 创建虚拟环境

```bash
cd backend
python -m venv venv
```

#### 2.2 激活虚拟环境

**Windows:**

```bash
.\venv\Scripts\activate
```

**Linux/Mac:**

```bash
source venv/bin/activate
```

#### 2.3 安装依赖

```bash
pip install -r requirements.txt
```

#### 2.4 配置环境变量

复制 `.env.example` 为 `.env` 并根据需要修改：

```bash
cp .env.example .env
```

编辑 `.env`:

```
APP_NAME=AssetWise
DEBUG=True
DATABASE_URL=sqlite+aiosqlite:///./AssetWise.db
API_HOST=0.0.0.0
API_PORT=8000
FRONTEND_URL=http://localhost:5173
NAS100_SYMBOL=^NDX
```

#### 2.5 启动后端服务

```bash
python main.py
```

或使用 uvicorn:

```bash
python -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

后端会在 http://localhost:8000 运行

### 3. 前端设置

#### 3.1 安装依赖

```bash
cd frontend
npm install
```

#### 3.2 配置环境变量

复制 `.env.example` 为 `.env`:

```bash
cp .env.example .env
```

编辑 `.env`:

```
VITE_API_URL=http://localhost:8000
```

#### 3.3 启动开发服务器

```bash
npm run dev
```

前端会在 http://localhost:5173 运行

### 4. 访问应用

- 前端: http://localhost:5173
- 后端 API: http://localhost:8000
- API 文档: http://localhost:8000/docs

## 使用快速启动脚本

### Windows

```bash
start.bat
```

### Linux/Mac

```bash
chmod +x start.sh
./start.sh
```

## Docker 部署

### 前置条件

- Docker 19.03+
- Docker Compose 1.29+

### 使用 Docker Compose

#### 1. 启动服务

```bash
docker-compose up -d
```

#### 2. 查看日志

```bash
docker-compose logs -f
```

#### 3. 停止服务

```bash
docker-compose down
```

#### 4. 重启服务

```bash
docker-compose restart
```

#### 5. 删除容器并清理

```bash
docker-compose down -v
```

### 访问 Docker 部署的应用

- 前端: http://localhost:5173
- 后端: http://localhost:8000
- API 文档: http://localhost:8000/docs

## 生产环境部署

### 使用 Nginx 反向代理

#### 1. 构建生产版本

**前端:**

```bash
cd frontend
npm run build
```

**后端:**

```bash
cd backend
pip install -r requirements.txt
```

#### 2. Nginx 配置示例

```nginx
upstream backend {
    server 127.0.0.1:8000;
}

server {
    listen 80;
    server_name your-domain.com;

    # 前端
    location / {
        root /path/to/frontend/dist;
        try_files $uri $uri/ /index.html;
    }

    # 后端 API
    location /api/ {
        proxy_pass http://backend;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

#### 3. 启动后端 (使用 Gunicorn)

```bash
pip install gunicorn
cd backend
gunicorn -w 4 -b 127.0.0.1:8000 "app.main:app" --timeout 120
```

或使用 systemd 服务：

创建 `/etc/systemd/system/nas100-backend.service`:

```ini
[Unit]
Description=AssetWise Backend Service
After=network.target

[Service]
Type=notify
User=www-data
WorkingDirectory=/path/to/nas100_strategy/backend
ExecStart=/path/to/nas100_strategy/backend/venv/bin/gunicorn -w 4 -b 127.0.0.1:8000 "app.main:app"
Restart=always

[Install]
WantedBy=multi-user.target
```

启动服务：

```bash
sudo systemctl start nas100-backend
sudo systemctl enable nas100-backend
```

## 环境变量配置

### 后端环境变量

| 变量名          | 说明        | 默认值                          |
| --------------- | ----------- | ------------------------------- |
| `APP_NAME`      | 应用名称    | AssetWise             |
| `DEBUG`         | 调试模式    | True                            |
| `DATABASE_URL`  | 数据库连接  | sqlite+aiosqlite:///./AssetWise.db |
| `API_HOST`      | API监听地址 | 0.0.0.0                         |
| `API_PORT`      | API端口     | 8000                            |
| `FRONTEND_URL`  | 前端URL     | http://localhost:5173           |
| `NAS100_SYMBOL` | NAS100代码  | ^NDX                            |

### 前端环境变量

| 变量名         | 说明        | 默认值                |
| -------------- | ----------- | --------------------- |
| `VITE_API_URL` | 后端API地址 | http://localhost:8000 |

## 数据库

### SQLite (默认)

- 位置: `backend/AssetWise.db`
- 无需额外配置

### PostgreSQL

修改 `.env`:

```
DATABASE_URL=postgresql://user:password@localhost:5432/nas100
```

## 定时任务

系统使用 APScheduler 实现定时任务：

- 每 30 分钟自动获取数据（启动时立即执行一次）
- 可以在 `backend/app/main.py` 中修改时间

## 日志

### 后端日志

- 位置: 控制台输出
- 级别: INFO

### 查看日志

```bash
# 开发环境
python main.py  # 直接查看输出

# 生产环境（systemd）
sudo journalctl -u nas100-backend -f

# Docker
docker-compose logs -f backend
```

## 故障排除

### 1. 后端无法启动

```bash
# 检查端口是否被占用
lsof -i :8000  # Linux/Mac
netstat -ano | findstr :8000  # Windows

# 更改端口
# 编辑 .env 文件中的 API_PORT
```

### 2. 前端无法连接到后端

```bash
# 检查 .env 中的 VITE_API_URL
# 检查后端是否正常运行
curl http://localhost:8000/health
```

### 3. 定时任务不执行

```bash
# 检查时区设置
# 查看后端日志
# 检查 APScheduler 是否正确启动
```

### 4. CORS 错误

- 检查 `backend/app/main.py` 中的 CORS 配置
- 确保 `allow_origins` 包含前端 URL

## 性能优化

### 后端优化

1. 使用数据库缓存
2. 实现 Redis 缓存
3. 增加 Gunicorn worker 数量

### 前端优化

1. 启用 Gzip 压缩
2. 使用 CDN 加速
3. 代码分割和懒加载

## 监控和告警

推荐工具：

- Prometheus（指标收集）
- Grafana（可视化）
- Alert Manager（告警）
- ELK Stack（日志）

## 安全建议

1. 生产环境设置 `DEBUG=False`
2. 使用强密码和 API Key
3. 启用 HTTPS/SSL
4. 定期更新依赖
5. 设置防火墙规则
6. 使用 CORS 白名单
7. 隐藏 API 文档（生产环境）

## 常用命令速查

```bash
# 后端
cd backend
source venv/bin/activate  # Linux/Mac
.\venv\Scripts\activate   # Windows
pip install -r requirements.txt
python main.py
python -m uvicorn app.main:app --reload

# 前端
cd frontend
npm install
npm run dev
npm run build
npm run preview

# Docker
docker-compose up -d
docker-compose down
docker-compose logs -f
docker-compose ps

# Git
git init
git add .
git commit -m "Initial commit"
git push origin main
```
