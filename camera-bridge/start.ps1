# Запуск камер: добавляет ноутбуку адреса в сетях камер, проверяет связь и включает мост.
# Проще всего открыть двойным щелчком start-cameras.cmd рядом.
param(
  [string]$Adapter = 'Ethernet 4', # сетевой адаптер, к которому подключён коммутатор с камерами
  [int]$HostNumber = 241           # последнее число адреса ноутбука в сетях камер
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

# Мост может уже работать, а адресов нет (например, подключили другой адаптер): тогда нужно добавить только адреса.
$bridgeRunning = [bool](Get-NetTCPConnection -LocalPort 1984 -State Listen -ErrorAction SilentlyContinue)
if ((Get-NetAdapter -Name $Adapter -ErrorAction SilentlyContinue).Status -ne 'Up') {
  Write-Host "Адаптер «$Adapter» не подключён. Проверьте кабель от коммутатора с камерами." -ForegroundColor Red
  exit 1
}

# Адреса камер берутся из go2rtc.yaml; закомментированные строки не учитываются.
$cameras = @(Get-Content -LiteralPath 'go2rtc.yaml' -Encoding UTF8 | ForEach-Object {
  if ($_ -match '^\s*([\w-]+):\s*\w+://\S*@(\d+\.\d+\.\d+)\.(\d+)') {
    [pscustomobject]@{ Name = $Matches[1]; Net = $Matches[2]; Address = "$($Matches[2]).$($Matches[3])" }
  }
})

function Get-LocalAddress { @(Get-NetIPAddress -InterfaceAlias $Adapter -AddressFamily IPv4 -ErrorAction SilentlyContinue) }

$local = Get-LocalAddress
$missing = @($cameras.Net | Sort-Object -Unique | Where-Object { $net = $_; -not ($local | Where-Object { $_.IPAddress -like "$net.*" }) })
if ($missing) {
  Write-Host 'Добавляю постоянные адреса для сети камер. Подтвердите запрос Windows.'
  # Адреса постоянные: временные пропадали при каждом обрыве связи адаптера.
  # Без первой настройки постоянный адрес отключил бы DHCP и рабочую сеть, поэтому при её ошибке адреса не добавляются.
  $commands = @("netsh interface ipv4 set interface '$Adapter' dhcpstaticipcoexistence=enabled store=persistent", 'if ($LASTEXITCODE) { exit 1 }')
  $commands += "netsh interface ipv4 set interface '$Adapter' dhcpstaticipcoexistence=enabled store=active"
  $commands += $missing | ForEach-Object { "netsh interface ipv4 add address '$Adapter' $_.$HostNumber 255.255.255.0 store=persistent" }
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($commands -join "`n"))
  try { Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile', '-EncodedCommand', $encoded }
  catch { Write-Host 'Запрос Windows отклонён, адреса не добавлены.' -ForegroundColor Red; exit 1 }
  Start-Sleep -Seconds 4 # Windows проверяет, не занят ли адрес
  $local = Get-LocalAddress
  foreach ($net in $missing) {
    if (-not ($local | Where-Object { $_.IPAddress -like "$net.*" -and $_.AddressState -eq 'Preferred' })) {
      Write-Host "Адрес $net.$HostNumber не заработал: возможно, он занят другим устройством." -ForegroundColor Yellow
    }
  }
}

$checks = @($cameras | ForEach-Object {
  $client = New-Object Net.Sockets.TcpClient
  [pscustomobject]@{ Camera = $_; Client = $client; Task = $client.ConnectAsync($_.Address, 554) }
})
$until = (Get-Date).AddSeconds(4)
while (@($checks | Where-Object { -not $_.Task.IsCompleted }) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 100 }
foreach ($check in $checks) {
  $label = "$($check.Camera.Name) ($($check.Camera.Address))"
  if ($check.Task.Status -eq 'RanToCompletion') { Write-Host "Камера на связи: $label" -ForegroundColor Green }
  else { Write-Host "Камера не отвечает: $label" -ForegroundColor Yellow }
  $check.Client.Close()
}

if ($bridgeRunning) {
  Write-Host 'Мост уже работает в другом окне. Обновите страницу тренера. Чтобы сменить пароль, нажмите в окне моста Ctrl+C и откройте этот файл снова.'
  exit 0
}

$secure = Read-Host 'Пароль камер (не отображается)' -AsSecureString
$plain = [System.Net.NetworkCredential]::new('', $secure).Password
# Спецсимволы пароля кодируются, чтобы не сломать адрес камеры.
$env:CAMERA_PASSWORD = [Uri]::EscapeDataString($plain)
Write-Host 'Не закрывайте это окно, пока пользуетесь камерами.'
try { .\go2rtc.exe -config go2rtc.yaml } finally { Remove-Item Env:CAMERA_PASSWORD }
