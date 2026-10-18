@echo off
REM AssetWise 系统快速启动脚本 (Windows)
REM 这个脚本会同时启动前端和后端

echo.
echo ========================================
echo   AssetWise 资产策略分析系统
echo ========================================
echo.

REM 检查Python是否安装
python --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到Python，请先安装Python 3.8+
    pause
    exit /b 1
)

REM 检查Node.js是否安装
node --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到Node.js，请先安装Node.js 16+
    pause
    exit /b 1
)

echo [✓] Python和Node.js已安装

REM 启动后端
echo.
echo 正在启动后端服务...
cd backend

if not exist venv (
    echo 创建Python虚拟环境...
    python -m venv venv
)

REM 激活虚拟环境
call venv\Scripts\activate.bat

REM 检查requirements.txt是否存在
if not exist requirements.txt (
    echo [错误] 后端目录中找不到requirements.txt
    pause
    exit /b 1
)

REM 安装依赖
pip install -r requirements.txt -q

REM 启动后端
echo 启动FastAPI服务器 (http://localhost:8000)...
start "AssetWise Backend" python main.py

cd ..

REM 启动前端
echo.
echo 正在启动前端应用...
cd frontend

REM 检查package.json是否存在
if not exist package.json (
    echo [错误] 前端目录中找不到package.json
    pause
    exit /b 1
)

REM 安装依赖
if not exist node_modules (
    echo 安装前端依赖...
    call npm install
)

REM 启动前端
echo 启动Vite开发服务器 (http://localhost:5173)...
start "AssetWise Frontend" cmd /k "npm run dev"

cd ..

echo.
echo ========================================
echo   启动完成！
echo ========================================
echo.
echo 后端服务: http://localhost:8000
echo API文档: http://localhost:8000/docs
echo.
echo 前端应用: http://localhost:5173
echo.
echo 按任意键关闭此窗口...
pause

REM 关闭后，可以在cmd窗口中分别关闭前端和后端服务
