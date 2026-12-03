@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo  ====================================
echo   构建 Android APK
echo  ====================================
echo.

where java >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有检测到 Java JDK 17。请先安装并配置 JAVA_HOME。
  pause
  exit /b 1
)

if "%ANDROID_HOME%"=="" (
  echo [错误] 未设置 ANDROID_HOME，请先安装 Android SDK 并配置环境变量。
  pause
  exit /b 1
)

if not exist "android" (
  echo [提示] 首次构建，正在创建 Android 项目...
  call npx cap add android
  if errorlevel 1 (
    echo [错误] 创建 Android 项目失败。
    pause
    exit /b 1
  )
)

call npm run apk:build
if errorlevel 1 (
  echo.
  echo [错误] APK 构建失败，详见上方日志。
) else (
  echo.
  echo [完成] APK 在 android\app\build\outputs\apk\debug 文件夹里。
)
echo.
pause
