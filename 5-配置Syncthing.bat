@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  ====================================
echo   配置 Syncthing 本地点对点同步（家长做一次）
echo  ====================================
echo.

powershell -ExecutionPolicy Bypass -File "%~dp0syncthing-setup.ps1"
pause
