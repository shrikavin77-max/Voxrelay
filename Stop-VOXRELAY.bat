@echo off
setlocal
set "VOXRELAY_ROOT=%~dp0"
if "%VOXRELAY_ROOT:~-1%"=="\" set "VOXRELAY_ROOT=%VOXRELAY_ROOT:~0,-1%"
set "VOXRELAY_SELF=%~f0"
set "VOXRELAY_NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "VOXRELAY_NO_PAUSE=1"

title VOXRELAY Stopper
powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath $env:VOXRELAY_SELF; $idx = [Array]::IndexOf($lines, '::POWERSHELL_START::'); if ($idx -lt 0) { Write-Error 'Stopper script marker missing.'; exit 1 }; $code = ($lines[($idx+1)..($lines.Count-1)]) -join [Environment]::NewLine; & ([ScriptBlock]::Create($code))"
set "EXIT_CODE=%ERRORLEVEL%"

if "%VOXRELAY_NO_PAUSE%"=="0" (
  if not "%EXIT_CODE%"=="0" (
    pause
  ) else (
    timeout /t 2 /nobreak >nul
  )
)
exit /b %EXIT_CODE%

::POWERSHELL_START::
$ErrorActionPreference = 'Stop'

$rootDir = $env:VOXRELAY_ROOT
$pidFile = Join-Path $rootDir 'tmp\voxrelay_launcher_pids.json'

if (-not (Test-Path -LiteralPath $pidFile)) {
  Write-Host "[INFO] No active VOXRELAY launcher PID record found. Nothing to stop." -ForegroundColor Yellow
  exit 0
}

try {
  $record = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
} catch {
  Write-Host "[WARN] Could not parse launcher PID file ($pidFile). Removing corrupt file." -ForegroundColor Yellow
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  exit 1
}

function Stop-VerifiedLauncherProcess {
  param(
    [string]$Label,
    $Entry,
    [string]$ExpectedCmdPattern
  )

  if (-not $Entry -or -not $Entry.pid) {
    return
  }

  $targetPid = [int]$Entry.pid
  $proc = Get-Process -Id $targetPid -ErrorAction SilentlyContinue
  if (-not $proc) {
    Write-Host "[INFO] $Label (PID $targetPid) is already stopped." -ForegroundColor Gray
    return
  }

  # Verify both start time (prevents PID reuse collisions) and command line / process identity
  $actualStartUtc = $null
  try {
    $actualStartUtc = [int64]$proc.StartTime.ToFileTimeUtc()
  } catch {}

  $expectedStartUtc = [int64]$Entry.startTimeUtc
  $startTimeMatches = ($actualStartUtc -ne $null) -and ([Math]::Abs($actualStartUtc - $expectedStartUtc) -le 10000000)

  $cmdLine = ''
  try {
    $cim = Get-CimInstance Win32_Process -Filter "ProcessId = $targetPid" -ErrorAction SilentlyContinue
    if ($cim -and $cim.CommandLine) { $cmdLine = [string]$cim.CommandLine }
  } catch {}

  $nameMatches = ($proc.ProcessName -eq $Entry.name)
  $cmdMatches = ($cmdLine -match $ExpectedCmdPattern)

  if (-not ($nameMatches -and ($startTimeMatches -or $cmdMatches))) {
    Write-Host "[SKIP] PID $targetPid no longer matches launcher-started $Label (name=$($proc.ProcessName)). Not terminating." -ForegroundColor Yellow
    return
  }

  Write-Host "[STOP] Stopping $Label (PID $targetPid)..."
  & taskkill.exe /PID $targetPid /T /F *> $null
  Start-Sleep -Milliseconds 300

  if (Get-Process -Id $targetPid -ErrorAction SilentlyContinue) {
    Stop-Process -Id $targetPid -Force -ErrorAction SilentlyContinue
  }
  Write-Host "[STOPPED] $Label (PID $targetPid) stopped." -ForegroundColor Green
}

Stop-VerifiedLauncherProcess -Label 'FastAPI Backend' -Entry $record.backend -ExpectedCmdPattern 'uvicorn\s+backend\.main:app'
Stop-VerifiedLauncherProcess -Label 'Vite Frontend' -Entry $record.frontend -ExpectedCmdPattern 'vite(\.js)?'

Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
Write-Host "[DONE] VOXRELAY launcher processes stopped." -ForegroundColor Green
exit 0
