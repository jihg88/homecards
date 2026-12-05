$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if (-not $root) { $root = Split-Path -Parent $MyInvocation.MyCommand.Path }
$tools  = Join-Path $root '.syncthing'
$vault  = Join-Path $root 'vault'
$exe    = Join-Path $tools 'syncthing.exe'
$cfgDir = Join-Path $tools 'config'
$cfg    = Join-Path $cfgDir 'config.xml'
$version = 'v1.29.4'
$zipName = "syncthing-windows-amd64-$version.zip"

New-Item -ItemType Directory -Force -Path $tools | Out-Null
New-Item -ItemType Directory -Force -Path $vault | Out-Null

if (-not (Test-Path $exe)) {
  Write-Host "[1/4] 下载 Syncthing $version ..." -ForegroundColor Cyan
  $urls = @(
    "https://github.com/syncthing/syncthing/releases/download/v$version/$zipName",
    "https://gh-proxy.com/https://github.com/syncthing/syncthing/releases/download/v$version/$zipName"
  )
  $zip = Join-Path $tools 'syncthing.zip'
  $ok = $false
  foreach ($u in $urls) {
    try {
      Write-Host "      -> $u" -ForegroundColor DarkGray
      Invoke-WebRequest -Uri $u -OutFile $zip -UseBasicParsing -TimeoutSec 300
      if ((Get-Item $zip).Length -gt 1MB) { $ok = $true; break }
    } catch {
      Write-Host "      该地址不可用，换下一个。" -ForegroundColor Yellow
    }
  }
  if (-not $ok) {
    Write-Host "[错误] 下载失败。请手动下载 $zipName 并解压出 syncthing.exe，放到 $tools" -ForegroundColor Red
    exit 1
  }
  Expand-Archive -Path $zip -DestinationPath $tools -Force
  $inner = Get-ChildItem -Path $tools -Filter 'syncthing.exe' -Recurse | Where-Object { $_.FullName -ne $exe } | Select-Object -First 1
  if ($inner) { Copy-Item $inner.FullName $exe -Force }
  Remove-Item $zip -Force -ErrorAction SilentlyContinue
} else {
  Write-Host "[1/4] Syncthing 已存在，跳过下载。" -ForegroundColor Cyan
}

Write-Host "[2/4] 生成设备身份与配置 ..." -ForegroundColor Cyan
if (-not (Test-Path $cfg)) {
  & $exe generate --home $cfgDir | Out-Null
}
if (-not (Test-Path $cfg)) {
  Write-Host "[错误] 配置生成失败：$cfg" -ForegroundColor Red
  exit 1
}

Write-Host "[3/4] 把知识库设为共享文件夹 ..." -ForegroundColor Cyan
[xml]$x = Get-Content -Path $cfg -Encoding UTF8
# 设备 ID：取 configuration 直属的 device（不是文件夹里的那个）
$localDev = $x.configuration.SelectSingleNode('/configuration/device')
if (-not $localDev) { $localDev = $x.configuration.device | Select-Object -First 1 }
$deviceId = $localDev.id
# API Key：从 gui 节点取；缺失则生成一个随机 key 补上
$guiNode = $x.configuration.SelectSingleNode('/configuration/gui')
if (-not $guiNode) {
  $guiNode = $x.CreateElement('gui')
  $guiNode.SetAttribute('enabled', 'true')
  $guiNode.SetAttribute('tls', 'false')
  $guiAddr = $x.CreateElement('address'); $guiAddr.InnerText = '127.0.0.1:8384'; $guiNode.AppendChild($guiAddr) | Out-Null
  $x.configuration.AppendChild($guiNode) | Out-Null
}
$apiKey = $guiNode.apikey
if (-not $apiKey) {
  $apiKey = ([System.Guid]::NewGuid().ToString('N') + [System.Guid]::NewGuid().ToString('N')).Substring(0, 32)
  $guiNode.SetAttribute('apikey', $apiKey)
  $x.Save($cfg)
}

$folder = $x.configuration.folder | Where-Object { $_.id -eq 'homecards' }
if (-not $folder) {
  $folder = $x.configuration.folder | Select-Object -First 1
  if ($folder) {
    $folder.SetAttribute('id', 'homecards')
    $folder.SetAttribute('label', 'HomeCards 知识库')
    $folder.SetAttribute('path', $vault)
    $folder.SetAttribute('type', 'sendreceive')
  } else {
    $node = $x.CreateElement('folder')
    $node.SetAttribute('id', 'homecards')
    $node.SetAttribute('label', 'HomeCards 知识库')
    $node.SetAttribute('path', $vault)
    $node.SetAttribute('type', 'sendreceive')
    $node.SetAttribute('rescanIntervalS', '60')
    $node.SetAttribute('fsWatcherEnabled', 'true')
    $dev = $x.CreateElement('device')
    $dev.SetAttribute('id', $deviceId)
    $node.AppendChild($dev) | Out-Null
    $x.configuration.AppendChild($node) | Out-Null
    $folder = $node
  }
}
if (-not ($folder.device | Where-Object { $_.id -eq $deviceId })) {
  $dev = $x.CreateElement('device')
  $dev.SetAttribute('id', $deviceId)
  $folder.AppendChild($dev) | Out-Null
}
$x.Save($cfg)

Write-Host "[4/4] 启动 Syncthing ..." -ForegroundColor Cyan
$running = $false
try { $null = Invoke-WebRequest -Uri 'http://127.0.0.1:8384/rest/noauth/health' -UseBasicParsing -TimeoutSec 3; $running = $true } catch { }
if (-not $running) {
  # 用独立进程启动，脱离本脚本窗口，关闭窗口后仍常驻后台
  Start-Process -FilePath $exe -ArgumentList @('serve', "--home=$cfgDir", '--no-browser') -WorkingDirectory $tools -WindowStyle Hidden
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Seconds 1
    try {
      $null = Invoke-WebRequest -Uri 'http://127.0.0.1:8384/rest/noauth/health' -UseBasicParsing -TimeoutSec 2
      $running = $true; break
    } catch { }
  }
}
if (-not $running) {
  Write-Host "[警告] Syncthing 似乎没起来，可手动双击 $exe" -ForegroundColor Yellow
} else {
  Write-Host "       Syncthing 已在后台运行（关闭本窗口不影响）。" -ForegroundColor Green
}

$info = @"
========== HomeCards 同步信息 ==========
电脑设备 ID（复制这行给手机配对）：
  $deviceId

本机 API Key（填到 App 顶栏「同步」面板，即可在 App 里点同步并看进度）：
  $apiKey

共享文件夹（vault）：
  $vault

网页管理界面（也可用它手动配对）：
  http://127.0.0.1:8384

【手机端 · 家长一次性配对，孩子以后只点同步】
  1) 孩子手机上装 Syncthing-Fork（或官方 Syncthing APK），打开
  2) 手机里「设备」-> 添加设备 -> 粘贴上面「电脑设备 ID」
  3) 回到电脑，网页里会弹出「发现新设备」，点「添加」
  4) 电脑网页「HomeCards 知识库」-> 选项 -> 共享 -> 勾选孩子手机
  5) 手机上接受共享，文件夹路径选 App 的知识库目录（vault）
  6) 之后孩子打开 App 点「同步」即可；不需要再配
=======================================
"@
Write-Host $info -ForegroundColor Green
Set-Content -Path (Join-Path $root 'syncthing-info.txt') -Value $info -Encoding UTF8
# 设备 ID 单独存一份，方便复制
Set-Content -Path (Join-Path $root 'syncthing-device-id.txt') -Value $deviceId -Encoding ASCII

if ($running) { Start-Process 'http://127.0.0.1:8384' }
