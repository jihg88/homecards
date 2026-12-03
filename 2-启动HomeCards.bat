@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  ====================================
echo   HomeCards 启动中...
echo  ====================================
echo.

if not exist "node_modules" (
  echo [提示] 首次运行需要先安装依赖，正在为你执行...
  call "%~dp01-安装依赖.bat"
  if errorlevel 1 exit /b 1
)

call npm start
if errorlevel 1 (
  echo.
  echo [错误] 启动失败。请确认已运行过「1-安装依赖.bat」。
  pause
)
