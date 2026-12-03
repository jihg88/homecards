@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE_OPTIONS="
echo.
echo  ====================================
echo   构建 Android APK
echo  ====================================
echo.

rem Capacitor 8 需要 JDK 21 + Android SDK 36
if exist "D:\Android\jdk-21\jdk-21.0.13.1+2\bin\java.exe" (
  set "JAVA_HOME=D:\Android\jdk-21\jdk-21.0.13.1+2"
  echo [环境] 使用 JDK 21: %JAVA_HOME%
) else (
  echo [提示] 未找到 JDK 21，使用当前 JAVA_HOME=%JAVA_HOME%
)

where java >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有检测到 Java JDK。请先安装 JDK 21。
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
  echo 也可从 E:\AI工作区\03_产出 取用已构建版本。
)
echo.
pause
