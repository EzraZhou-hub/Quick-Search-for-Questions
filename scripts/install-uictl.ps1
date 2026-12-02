# scripts/install-uictl.ps1 -- 注册 Native Messaging 宿主（HKCU，无需管理员）
# 用法：pwsh -File scripts\install-uictl.ps1 -ExtensionId <你的扩展ID>
param(
  [Parameter(Mandatory = $true)][string]$ExtensionId
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$nativeDir = Join-Path $root 'native'
$bat = Join-Path $nativeDir 'uictl-host.bat'
$manifestPath = Join-Path $nativeDir 'com.zhuyao.uictl.json'
$hostName = 'com.zhuyao.uictl'

if (-not (Test-Path $bat)) { throw "缺文件: $bat" }

$obj = @{
  name            = $hostName
  description     = 'AI 搜题助手 - 真实鼠标键盘注入宿主 (UI control host)'
  path            = $bat
  type            = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
$obj | ConvertTo-Json -Depth 5 | Set-Content -Path $manifestPath -Encoding UTF8

$key = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
New-Item -Path $key -Force | Out-Null
Set-ItemProperty -Path $key -Name '(Default)' -Value $manifestPath

Write-Host "OK  host : $hostName"
Write-Host "    manifest : $manifestPath"
Write-Host "    origin   : chrome-extension://$ExtensionId/"
Write-Host "    验证     : 扩展控制台执行 __aisAuto.ping()"
