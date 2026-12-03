@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_OPTIONS="
echo.
echo  ====================================
echo   打包 Windows 安装包
echo  ====================================
echo.

if not exist "node_modules" (
  echo [错误] 请先运行「1-安装依赖.bat」。
  pause
  exit /b 1
)

call npm run pack:win
if errorlevel 1 (
  echo.
  echo [错误] 打包失败，详见上方日志。
) else (
  echo.
  echo [完成] 安装包在 release 文件夹里。
)
echo.
pause
