# Останавливает старый сервер DAISAR (и туннель), если он ещё работает: иначе новая версия не запустится или откроется старая.
$port = if ($env:PORT) { [int]$env:PORT } else { 3001 }
$conn = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
foreach ($p in ($conn | Select-Object -ExpandProperty OwningProcess -Unique)) {
  $proc = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $p) -ErrorAction SilentlyContinue
  if ($proc -and ($proc.CommandLine -match 'server[\\/]index\.js')) {
    $parent = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $proc.ParentProcessId) -ErrorAction SilentlyContinue
    if ($parent -and ($parent.CommandLine -match 'phone\.mjs')) { Stop-Process -Id $parent.ProcessId -Force -ErrorAction SilentlyContinue }
    Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
    Write-Host "Остановлен старый сервер DAISAR (процесс $p)"
  }
}
Get-Process cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 700
