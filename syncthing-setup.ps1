# Syncthing 懒人配置：下载程序 -> 生成配置 -> 把知识库 vault 设为共享文件夹 -> 打印设备ID/API Key
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$tools = Join-Path $root '.syncthing'
$vault = Join-Path $root 'vault'
$exe = Join-Path $tools 'syncthing.exe'
$zip = Join-Path $tools 'syncthing.zip'
$version = 'v1.29.4'
$url = "https://github.com/syncthing/syncthing/releases/download/$version/syncthing-windows-amd64-$version.zip"

Write-Host "`n[1/4] 准备 Syncthing 程序目录..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $tools | Out-Null
New-Item -ItemType Directory -Force -Path $vault | Out-Null

if (-not (Test-Path $exe)) {
  Write-Host "[2/4] 下载 Syncthing $version ..." -ForegroundColor Cyan
  try {
    Invoke-WebRequest -Uri $url -OutFile $zip -UseBasicParsing
    Expand-Archive -Path $zip -DestinationPath $tools -Force
    $inner = Get-ChildItem -Path $tools -Filter 'syncthing.exe' -Recurse | Select-Object -First 1
    if ($inner -and $inner.FullName -ne $exe) { Copy-Item $inner.FullName $exe -Force }
    Remove-Item $zip -Force -ErrorAction SilentlyContinue
  } catch {
    Write-Host "[错误] 下载失败，请手动到 https://syncthing.net 下载 Windows 版并放到 $tools" -ForegroundColor Red
    throw
  }
} else {
  Write-Host "[2/4] Syncthing 已存在，跳过下载。" -ForegroundColor Cyan
}

Write-Host "[3/4] 首次生成配置（约几秒）..." -ForegroundColor Cyan
$env:STNOUPGRADE = '1'
# syncthing 首次运行会生成 config.xml 与设备 ID；用 --generate 只建配置不常驻
& $exe --home (Join-Path $tools 'config') --generate 2>&1 | Out-Null

Write-Host "[4/4] 读取设备 ID 与 API Key..." -ForegroundColor Cyan
$keys = & $exe --home (Join-Path $tools 'config') --gui-apikey
$deviceId = (& $exe --home (Join-Path $tools 'config') --device-id 2>&1 | Select-Object -Last 1)

Write-Host ""
Write-Host "========== 请记下下面两项，手机端配对要用 ==========" -ForegroundColor Green
Write-Host "电脑设备 ID：" -ForegroundColor Green
Write-Host "  $deviceId" -ForegroundColor Yellow
Write-Host "API Key（在 App 同步设置里填写）：" -ForegroundColor Green
Write-Host "  $keys" -ForegroundColor Yellow
Write-Host "知识库文件夹（要共享给手机的）：" -ForegroundColor Green
Write-Host "  $vault" -ForegroundColor Yellow
Write-Host "===================================================" -ForegroundColor Green
Write-Host ""
Write-Host "下一步：" -ForegroundColor Cyan
Write-Host "  1) 双击 $tools\syncthing.exe 启动 Syncthing（托盘程序，保持运行）"
Write-Host "  2) 浏览器打开 http://127.0.0.1:8384"
Write-Host "  3) 手机装 Syncthing-Fork，互相扫码添加设备"
Write-Host "  4) Web 界面里把上面的 vault 文件夹共享给手机"
Write-Host "  5) 手机接受共享，选同一目录；之后在本 App 填 API Key 即可同步"
Write-Host ""
Write-Host "提示：若本机 8384 端口已占用或版本变化，可到 syncthing.net 下载新版替换 $exe" -ForegroundColor DarkGray
