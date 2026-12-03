@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  ====================================
echo   HomeCards 首次安装
echo  ====================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有检测到 Node.js。
  echo 请先到 https://nodejs.org 下载并安装 LTS 版本（18 或更高），然后重新运行本脚本。
  echo.
  pause
  exit /b 1
)

node --version
echo 正在安装依赖，请稍候（首次约需 1-3 分钟）...
echo.
call npm install --no-audit --no-fund --registry=https://registry.npmmirror.com
if errorlevel 1 (
  echo.
  echo [错误] 依赖安装失败，请检查网络后重试。
  pause
  exit /b 1
)

echo.
echo [完成] 依赖已安装。现在可以双击「2-启动HomeCards.bat」运行。
echo.
pause
