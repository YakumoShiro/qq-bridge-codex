# 精确停止 QQ 原版 Codex 机器人三件套（绝不影响微信版 qq-bridge-agy / wechat-onebot-shim）
$QqDir = $PSScriptRoot
$Cfg = Get-Content (Join-Path $QqDir 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$BotQQ = [string]$Cfg.napcat.account
if (-not $BotQQ) { $BotQQ = [string]$Cfg.snowluma.targetUin }
$ConsolePort = if ($Cfg.consolePort) { [int]$Cfg.consolePort } else { 3130 }
Set-Location $QqDir

Write-Host "[1/3] 停止 QQ 版 Codex 守护驱动器..." -ForegroundColor Cyan
node scripts/codex-driver.mjs stop

Write-Host "[2/3] 停止 qq-bridge-agy-qq (:$ConsolePort)..." -ForegroundColor Cyan
node scripts/manage-bridge.mjs stop

if ($BotQQ) {
  Write-Host "[3/3] 停止 NapCat Shell (QQ $BotQQ)..." -ForegroundColor Cyan
  Get-CimInstance Win32_Process | Where-Object {
    $_.CommandLine -and $_.CommandLine -match 'index\.js' -and $_.CommandLine -match $BotQQ
  } | ForEach-Object {
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "      已停止 NapCat Shell PID $($_.ProcessId)"
  }
}
Write-Host "QQ 版三件套已全部停止（微信版不受影响）。" -ForegroundColor Green
