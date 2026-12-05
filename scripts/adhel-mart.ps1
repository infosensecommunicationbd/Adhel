# Adhel Mart local server toggle.
#
# Click the "Adhel Mart" desktop shortcut:
#   - if the server is not running -> starts it (hidden) on the port below and
#     opens the staff portal in the default browser
#   - if it is running             -> stops it and shows a small popup
#
# Written for Windows PowerShell 5.1. Logs: %TEMP%\adhel-mart-server.log

param([switch]$NoBrowser)

$Port = 41765
$Url  = "http://localhost:$Port/staff-portal"
$Log  = Join-Path $env:TEMP "adhel-mart-server.log"
$shell = New-Object -ComObject WScript.Shell

function Get-PortPids {
  $found = @()
  $lines = netstat -ano | Select-String "LISTENING" | Select-String ":$Port\s"
  foreach ($line in $lines) {
    $parts = ($line.ToString() -split "\s+") | Where-Object { $_ }
    $found += $parts[-1]
  }
  $found | Sort-Object -Unique
}

$pids = Get-PortPids
if ($pids) {
  # ---- turn OFF ----
  foreach ($p in $pids) { taskkill /F /T /PID $p 2>$null | Out-Null }
  # sweep any leftover server wrapper processes (only ones belonging to this repo)
  Get-CimInstance Win32_Process |
    Where-Object { $_.CommandLine -match "vinext|wrangler" -and $_.CommandLine -match "Adhel" } |
    ForEach-Object { taskkill /F /T /PID $_.ProcessId 2>$null | Out-Null }
  try { Stop-ScheduledTask -TaskName "AdhelMartServer" -ErrorAction Stop } catch {}
  $shell.Popup("Adhel Mart stopped.", 4, "Adhel Mart", 64) | Out-Null
  exit 0
}

# ---- turn ON ----
# Runs through the pre-registered "AdhelMartServer" scheduled task so the
# server is fully detached from this console and survives after we exit.
Start-ScheduledTask -TaskName "AdhelMartServer"

# ready when the port is listening on two consecutive checks (a single hit can
# be a dying socket from a previous run); the browser handles page loading itself
$up = $false
$hits = 0
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Seconds 1
  if (Get-PortPids) { $hits++ } else { $hits = 0 }
  if ($hits -ge 2) { $up = $true; break }
}

if ($up) {
  if (-not $NoBrowser) { Start-Process $Url }
  exit 0
} else {
  $shell.Popup("Adhel Mart failed to start. Check the log: $Log", 10, "Adhel Mart", 16) | Out-Null
  exit 1
}
