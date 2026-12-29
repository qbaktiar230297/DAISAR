# Запуск камер: находит сетевой порт с камерами, добавляет ноутбуку адреса в их сетях, проверяет связь и включает мост.
# Проще всего открыть двойным щелчком start-cameras.cmd рядом.
#   start-cameras.cmd -Check    только показать порт, адреса и связь, ничего не менять
#   start-cameras.cmd -Forget   забыть сохранённый пароль и убрать запуск вместе с Windows
param(
  [string]$Adapter = '',           # имя сетевого порта; пусто — порт с камерами находится сам
  [int]$HostNumber = 241,          # последнее число адреса ноутбука в сетях камер
  [string]$CameraMac = 'E8-B7-23', # начало MAC-адресов камер SUNQAR: по нему узнаётся порт
  [switch]$Auto,                   # запуск вместе с Windows: сразу включает мост и ничего не спрашивает
  [switch]$Check,
  [switch]$Forget
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$secretFile = Join-Path $env:LOCALAPPDATA 'DAISAR\camera-password.txt'
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'; $runName = 'DAISAR cameras'

if ($Forget) {
  if (Test-Path -LiteralPath $secretFile) { Remove-Item -LiteralPath $secretFile }
  Remove-ItemProperty -Path $runKey -Name $runName -ErrorAction SilentlyContinue
  Write-Host 'Пароль забыт, запуск вместе с Windows выключен.'
  exit 0
}

# Мост может уже работать, а адресов нет (например, подключили другой адаптер): тогда нужно добавить только адреса.
$bridgeRunning = [bool](Get-NetTCPConnection -LocalPort 1984 -State Listen -ErrorAction SilentlyContinue)

# При запуске вместе с Windows сеть и камеры могут быть ещё не готовы. Мост их не ждёт: он подключается к камере, когда её открывают на сайте.
if ($Auto) { Write-Host 'Мост включается вместе с Windows. Камеры подключатся сами, как только появятся в сети.' }
else {
  # Кабель от коммутатора могут переставить в другой порт. На общий запрос отзываются все устройства сети, камеры видно по MAC-адресу.
  function Find-CameraAdapter {
    $wired = @(Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' -and $_.MediaType -eq '802.3' })
    foreach ($port in $wired) {
      ping.exe -6 -n 2 -w 600 "ff02::1%$($port.ifIndex)" | Out-Null
      $near = Get-NetNeighbor -InterfaceIndex $port.ifIndex -AddressFamily IPv6 -ErrorAction SilentlyContinue |
        Where-Object { $_.LinkLayerAddress -like "$CameraMac*" -and "$($_.State)" -notin 'Unreachable', 'Incomplete' }
      if ($near) { $script:camerasSeen = $true; return $port.Name }
    }
    if ($wired.Count -eq 1) { return $wired[0].Name } # камеры ещё включаются или у них другой производитель
  }
  $camerasSeen = $false
  if (-not $Adapter) { $Adapter = Find-CameraAdapter }
  if (-not $Adapter -or (Get-NetAdapter -Name $Adapter -ErrorAction SilentlyContinue).Status -ne 'Up') {
    Write-Host 'Камеры не найдены ни на одном сетевом порту. Проверьте питание камер и кабель от коммутатора.' -ForegroundColor Red
    exit 1
  }
  Write-Host $(if ($camerasSeen) { "Камеры подключены через порт «$Adapter»." } else { "Камер на порту «$Adapter» пока не видно, проверяю по адресам." })

  # Адреса камер берутся из go2rtc.yaml; закомментированные строки не учитываются.
  $cameras = @(Get-Content -LiteralPath 'go2rtc.yaml' -Encoding UTF8 | ForEach-Object {
    if ($_ -match '^\s*([\w-]+):\s*\w+://\S*@(\d+\.\d+\.\d+)\.(\d+)') {
      [pscustomobject]@{ Name = $Matches[1]; Net = $Matches[2]; Address = "$($Matches[2]).$($Matches[3])" }
    }
  })

  function Get-LocalAddress { @(Get-NetIPAddress -InterfaceAlias $Adapter -AddressFamily IPv4 -ErrorAction SilentlyContinue) }

  $local = Get-LocalAddress
  $missing = @($cameras.Net | Sort-Object -Unique | Where-Object { $net = $_; -not ($local | Where-Object { $_.IPAddress -like "$net.*" }) })
  if ($missing -and $Check) {
    Write-Host "Не хватает адресов: $(($missing | ForEach-Object { "$_.$HostNumber" }) -join ', '). Их добавит обычный запуск."
  }
  elseif ($missing) {
    Write-Host 'Добавляю постоянные адреса для сети камер. Подтвердите запрос Windows.'
    # Адреса постоянные: временные пропадали при каждом обрыве связи адаптера. Основной адрес и интернет не меняются.
    $name = $Adapter.Replace("'", "''")
    $commands = @()
    if ("$((Get-NetIPInterface -InterfaceAlias $Adapter -AddressFamily IPv4).Dhcp)" -eq 'Enabled') {
      # Без этой настройки постоянный адрес отключил бы DHCP и рабочую сеть, поэтому при её ошибке адреса не добавляются.
      $commands += "netsh interface ipv4 set interface '$name' dhcpstaticipcoexistence=enabled store=persistent", 'if ($LASTEXITCODE) { exit 1 }'
      $commands += "netsh interface ipv4 set interface '$name' dhcpstaticipcoexistence=enabled store=active"
    }
    $commands += $missing | ForEach-Object { "netsh interface ipv4 add address '$name' $_.$HostNumber 255.255.255.0 store=persistent" }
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

  if ($Check -and $missing) { Write-Host 'Связь с камерами проверится после добавления адресов.'; exit 0 }
  $probes = @($cameras | ForEach-Object {
    $client = New-Object Net.Sockets.TcpClient
    [pscustomobject]@{ Camera = $_; Client = $client; Task = $client.ConnectAsync($_.Address, 554) }
  })
  $until = (Get-Date).AddSeconds(4)
  while (@($probes | Where-Object { -not $_.Task.IsCompleted }) -and (Get-Date) -lt $until) { Start-Sleep -Milliseconds 100 }
  foreach ($probe in $probes) {
    $label = "$($probe.Camera.Name) ($($probe.Camera.Address))"
    if ($probe.Task.Status -eq 'RanToCompletion') { Write-Host "Камера на связи: $label" -ForegroundColor Green }
    else { Write-Host "Камера не отвечает: $label" -ForegroundColor Yellow }
    $probe.Client.Close()
  }
  if ($cameras -and -not ($probes | Where-Object { $_.Task.Status -eq 'RanToCompletion' })) {
    Write-Host 'Не отвечает ни одна камера. Проверьте, что коммутатор камер включён в розетку и кабель от ноутбука вставлен именно в него.' -ForegroundColor Red
  }
  if ($Check) { exit 0 }
}

if ($bridgeRunning) {
  Write-Host 'Мост уже работает в другом окне. Обновите страницу тренера. Чтобы сменить пароль, нажмите в окне моста Ctrl+C и откройте этот файл снова.'
  exit 0
}

# Сохранённый пароль зашифрован средствами Windows: его прочитает только эта учётная запись на этом компьютере.
$secure = $null
if (Test-Path -LiteralPath $secretFile) { try { $secure = Get-Content -LiteralPath $secretFile | ConvertTo-SecureString } catch { } }
if ($secure) { Write-Host 'Пароль взят из памяти этого компьютера. Чтобы ввести другой, закройте окно и запустите start-cameras.cmd -Forget.' }
elseif ($Auto) { Write-Host 'Пароль не сохранён. Откройте start-cameras.cmd двойным щелчком.' -ForegroundColor Yellow; exit 1 }
else {
  $secure = Read-Host 'Пароль камер (не отображается)' -AsSecureString
  Write-Host 'Можно запомнить пароль и включать камеры вместе с Windows. Пароль сохранится зашифрованным на этом компьютере.'
  if ((Read-Host 'Запомнить? Введите Д или Н') -match '^\s*(д|да|y|yes)\s*$') {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $secretFile) | Out-Null
    ConvertFrom-SecureString $secure | Set-Content -LiteralPath $secretFile -Encoding ASCII
    Set-ItemProperty -Path $runKey -Name $runName -Value "cmd /c start `"DAISAR`" /min `"$PSScriptRoot\start-cameras.cmd`" -Auto"
    Write-Host 'Запомнил. Отменить можно командой start-cameras.cmd -Forget.' -ForegroundColor Green
  }
}
$plain = [System.Net.NetworkCredential]::new('', $secure).Password
# Спецсимволы пароля кодируются, чтобы не сломать адрес камеры.
$env:CAMERA_PASSWORD = [Uri]::EscapeDataString($plain)
Write-Host 'Мост работает. Не закрывайте это окно, пока пользуетесь камерами.' -ForegroundColor Green
try { .\go2rtc.exe -config go2rtc.yaml } finally { Remove-Item Env:CAMERA_PASSWORD }
