$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$secure = Read-Host 'Пароль камер (не отображается)' -AsSecureString
$plain = [System.Net.NetworkCredential]::new('', $secure).Password
# Спецсимволы пароля кодируются, чтобы не сломать адрес камеры.
$env:CAMERA_PASSWORD = [Uri]::EscapeDataString($plain)
try { .\go2rtc.exe -config go2rtc.yaml } finally { Remove-Item Env:CAMERA_PASSWORD }
