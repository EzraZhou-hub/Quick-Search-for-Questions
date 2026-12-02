<#
  launch-exam.ps1 — 以「可远程接管」的方式启动 Chrome（真实窗口，非无头）
  要点：--remote-debugging-port 不会设置 navigator.webdriver，不出现"受自动测试软件控制"提示条
#>
param(
  [string]$Url = 'about:blank',
  [int]$Port = 9333,
  [string]$ProfileDir = "$env:LOCALAPPDATA\Google\Chrome\User Data",
  [string]$ProfileName = 'Default',
  [switch]$Kill
)
$chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (-not (Test-Path $chrome)) { $chrome = 'C:\Program Files (x86)\Google\Chrome\Application\chrome.exe' }

$running = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
if ($running -and -not $Kill) {
  "检测到已运行的 Chrome 窗口（同一 user-data-dir 无法二次加载调试端口）。"
  "如需接管请加 -Kill 参数，脚本会先完全退出 Chrome 再带调试端口重启。"
  $running | Select-Object Id, MainWindowTitle | Format-Table -AutoSize | Out-String
  exit 1
}
if ($Kill) { Get-Process chrome -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep -Milliseconds 1500 }

$args = @(
  "--remote-debugging-port=$Port",
  "--user-data-dir=$ProfileDir",
  "--profile-directory=$ProfileName",
  '--no-first-run','--no-default-browser-check',
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--window-position=40,20','--window-size=1360,900',
  $Url
)
Start-Process -FilePath $chrome -ArgumentList $args
Start-Sleep -Seconds 3
try {
  $v = Invoke-RestMethod "http://127.0.0.1:$Port/json/version" -TimeoutSec 5
  "CDP 就绪: $($v.webSocketDebuggerUrl)"
  "页面列表:"
  (Invoke-RestMethod "http://127.0.0.1:$Port/json/list" -TimeoutSec 5) | Where-Object type -eq 'page' | ForEach-Object { "  $($_.title)  <-  $($_.url)" }
} catch { "CDP 未就绪，请检查端口 $Port 是否被占用。" }
