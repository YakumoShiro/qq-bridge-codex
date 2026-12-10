# QQ 原版 Codex 机器人一键启动：NapCat Shell + qq-bridge-agy-qq + Codex 驱动器 (物理零终端安全沙箱)
# 账号与端口均从 config.json 动态读取，与微信版 qq-bridge-agy 完全独立并行，互不干扰。
$ErrorActionPreference = 'Stop'
$QqDir = $PSScriptRoot
$Cfg = Get-Content (Join-Path $QqDir 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$BotQQ = [string]$Cfg.napcat.account
if (-not $BotQQ) { $BotQQ = [string]$Cfg.snowluma.targetUin }
if (-not $BotQQ) { throw "请在 config.json 中填写 napcat.account 或 snowluma.targetUin" }
$ConsolePort = if ($Cfg.consolePort) { [int]$Cfg.consolePort } else { 3130 }
$HttpPort = ([uri]$Cfg.snowluma.httpUrl).Port
$WsPort = ([uri]$Cfg.snowluma.wsUrl).Port
$Model = if ($Cfg.dsh.model) { [string]$Cfg.dsh.model } else { 'gpt-6.2-sol' }
$Effort = if ($Cfg.dsh.reasoningEffort) { [string]$Cfg.dsh.reasoningEffort } else { 'low' }
$NapCatRoot = if ($env:NAPCAT_SHELL_DIR) { $env:NAPCAT_SHELL_DIR } elseif ($Cfg.napcat.shellDir) { [string]$Cfg.napcat.shellDir } else { Join-Path (Split-Path $QqDir -Parent) 'NapCat' }
$NodeExe = (Get-Command node -ErrorAction Stop).Source

function Test-Port([int]$Port) {
  try {
    $tcp = New-Object System.Net.Sockets.TcpClient
    $iar = $tcp.BeginConnect('127.0.0.1', $Port, $null, $null)
    $ok = $iar.AsyncWaitHandle.WaitOne(500, $false)
    if ($ok -and $tcp.Connected) { $tcp.Close(); return $true }
    $tcp.Close(); return $false
  } catch { return $false }
}

function Wait-Port([int]$Port, [int]$TimeoutSec = 20) {
  for ($i = 0; $i -lt ($TimeoutSec * 2); $i++) {
    if (Test-Port $Port) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Start-HiddenDetached([string]$CmdLine, [string]$WorkDir) {
  $si = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
  $si.ShowWindow = 0
  $r = ([wmiclass]'Win32_Process').Create($CmdLine, $WorkDir, $si)
  if ($r.ReturnValue -ne 0) { throw "WMI 启动失败 ReturnValue=$($r.ReturnValue): $CmdLine" }
  return $r.ProcessId
}

# 1. 启动 NapCat Shell
$napProc = Get-CimInstance Win32_Process | Where-Object {
  $_.CommandLine -and $_.CommandLine -match 'index\.js' -and $_.CommandLine -match $BotQQ
}
if (-not $napProc -and -not (Test-Port $HttpPort)) {
  $napNode = Join-Path $NapCatRoot 'node.exe'
  $napEntry = Join-Path $NapCatRoot 'index.js'
  Write-Host "[1/3] 后台启动 NapCat Shell (QQ $BotQQ, :$HttpPort/:$WsPort)..." -ForegroundColor Cyan
  $napPid = Start-HiddenDetached "`"$napNode`" `"$napEntry`" -q $BotQQ" $NapCatRoot
  Write-Host "      NapCat Shell 已启动 PID $napPid，等待端口就绪..."
  for ($i = 0; $i -lt 30; $i++) {
    if ((Test-Port $HttpPort) -and (Test-Port $WsPort)) { break }
    if ($i -ge 8 -and (Test-Port 6099) -and -not (Test-Port $HttpPort)) {
      Write-Host "      NapCat WebUI (:6099) 已就绪，若未自动登录请打开 http://127.0.0.1:6099 扫码。" -ForegroundColor Yellow
      break
    }
    Start-Sleep -Milliseconds 500
  }
} else {
  Write-Host "[1/3] NapCat Shell (QQ $BotQQ) 已在运行" -ForegroundColor Green
}

# 2. 启动 qq-bridge-agy-qq
if (-not (Test-Port $ConsolePort)) {
  Write-Host "[2/3] 后台启动 qq-bridge-agy-qq (:$ConsolePort)..." -ForegroundColor Cyan
  $bPid = Start-HiddenDetached "`"$NodeExe`" src/bridge.js" $QqDir
  if (-not (Wait-Port $ConsolePort 15)) {
    throw "qq-bridge-agy-qq 启动超时，请查看 $QqDir\state\bridge.log"
  }
  Write-Host "      qq-bridge-agy-qq 已就绪 PID $bPid" -ForegroundColor Green
} else {
  Write-Host "[2/3] qq-bridge-agy-qq (:$ConsolePort) 已在运行" -ForegroundColor Green
}

# 3. 启动 QQ 版 Codex 守护驱动器
Write-Host "[3/3] 启动 QQ 版 Codex 守护驱动器 ($Model / $Effort)..." -ForegroundColor Cyan
Set-Location $QqDir
node scripts/codex-driver.mjs start --model $Model --effort $Effort

$tokFile = Join-Path $QqDir 'state\console-token'
$tok = if (Test-Path $tokFile) { (Get-Content $tokFile -Raw).Trim() } else { '(见 state\console-token)' }
Write-Host ""
Write-Host "=== QQ 原版 Codex 机器人已就绪 ===" -ForegroundColor Green
Write-Host "QQ 账号    : $BotQQ (OneBot :$HttpPort / :$WsPort)"
Write-Host "NapCat UI  : http://127.0.0.1:6099 (如需扫码登录请打开此地址)"
Write-Host "Web 控制台 : http://127.0.0.1:$ConsolePort"
Write-Host "控制台令牌 : $tok"
