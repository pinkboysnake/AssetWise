#!/bin/bash

# AssetWise 系统快速启动脚本 (Linux/Mac)
# 这个脚本会同时启动前端和后端

echo ""
echo "========================================"
echo "  AssetWise 资产策略分析系统"
echo "========================================"
echo ""

# 检查Python是否安装
if ! command -v python3 &> /dev/null; then
    echo "[错误] 未找到Python3，请先安装Python 3.8+"
    exit 1
fi

# 检查Node.js是否安装
if ! command -v node &> /dev/null; then
    echo "[错误] 未找到Node.js，请先安装Node.js 16+"
    exit 1
fi

echo "[✓] Python和Node.js已安装"

# 启动后端
echo ""
echo "正在启动后端服务..."
cd backend

if [ ! -d venv ]; then
    echo "创建Python虚拟环境..."
    python3 -m venv venv
fi

# 激活虚拟环境
source venv/bin/activate

# 安装依赖
pip install -q -r requirements.txt

# 启动后端
echo "启动FastAPI服务器 (http://localhost:8000)..."
python main.py &
BACKEND_PID=$!

cd ..

# 启动前端
echo ""
echo "正在启动前端应用..."
cd frontend

# 安装依赖
if [ ! -d node_modules ]; then
    echo "安装前端依赖..."
    npm install -q
fi

# 启动前端
echo "启动Vite开发服务器 (http://localhost:5173)..."
npm run dev &
FRONTEND_PID=$!

cd ..

echo ""
echo "========================================"
echo "  启动完成！"
echo "========================================"
echo ""
echo "后端服务: http://localhost:8000"
echo "API文档: http://localhost:8000/docs"
echo ""
echo "前端应用: http://localhost:5173"
echo ""
echo "按Ctrl+C停止所有服务..."
echo ""

# 等待进程
wait $BACKEND_PID $FRONTEND_PID
