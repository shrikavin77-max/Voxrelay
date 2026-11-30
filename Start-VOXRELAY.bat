@echo off
setlocal
set "VOXRELAY_ROOT=%~dp0"
if "%VOXRELAY_ROOT:~-1%"=="\" set "VOXRELAY_ROOT=%VOXRELAY_ROOT:~0,-1%"
set "VOXRELAY_SELF=%~f0"
set "VOXRELAY_NO_PAUSE=0"
if /I "%~1"=="--no-pause" set "VOXRELAY_NO_PAUSE=1"

title VOXRELAY Launcher
powershell -NoProfile -ExecutionPolicy Bypass -Command "$lines = Get-Content -LiteralPath $env:VOXRELAY_SELF; $idx = [Array]::IndexOf($lines, '::POWERSHELL_START::'); if ($idx -lt 0) { Write-Error 'Launcher script marker missing.'; exit 1 }; $code = ($lines[($idx+1)..($lines.Count-1)]) -join [Environment]::NewLine; & ([ScriptBlock]::Create($code))"
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
  echo.
  echo [ERROR] VOXRELAY failed to start. Check logs in "%VOXRELAY_ROOT%\logs".
  if "%VOXRELAY_NO_PAUSE%"=="0" pause
) else (
  if "%VOXRELAY_NO_PAUSE%"=="0" timeout /t 3 /nobreak >nul
)
exit /b %EXIT_CODE%

::POWERSHELL_START::
$ErrorActionPreference = 'Stop'

$rootDir = $env:VOXRELAY_ROOT
$venvPython = Join-Path $rootDir '.venv\Scripts\python.exe'
$viteScript = Join-Path $rootDir 'node_modules\vite\bin\vite.js'
$nodeExeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeExeCmd) { $nodeExeCmd.Source } else { $null }

$tmpDir = Join-Path $rootDir 'tmp'
$logsDir = Join-Path $rootDir 'logs'
$pidFile = Join-Path $tmpDir 'voxrelay_launcher_pids.json'

if (-not (Test-Path -LiteralPath $venvPython)) {
  Write-Host "[ERROR] Python virtual environment not found at: $venvPython" -ForegroundColor Red
  exit 1
}

if (-not $nodeExe) {
  Write-Host "[ERROR] Node.js executable was not found in PATH." -ForegroundColor Red
  exit 1
}

if (-not (Test-Path -LiteralPath $viteScript)) {
  Write-Host "[ERROR] Vite binary not found at: $viteScript (run npm install first)." -ForegroundColor Red
  exit 1
}

New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null
New-Item -ItemType Directory -Path $logsDir -Force | Out-Null

function Test-PortInUse {
  param([int]$Port)
  try {
    $tcpListeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if ($tcpListeners | Where-Object { $_.Port -eq $Port }) {
      return $true
    }
  } catch {}
  try {
    $netTcp = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if ($netTcp) {
      return $true
    }
  } catch {}
  return $false
}

function Get-PortOwnerPid {
  param([int]$Port)
  try {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) { return [int]$conn.OwningProcess }
  } catch {}
  return $null
}

function Test-HttpReady {
  param([string]$Url)
  try {
    $resp = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2 -ErrorAction Stop
    return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 400)
  } catch {
    return $false
  }
}

function Stop-StartedProcess {
  param($Proc)
  if ($Proc -and -not $Proc.HasExited) {
    & taskkill.exe /PID $Proc.Id /T /F *> $null
  }
}

Write-Host "================================================================" -ForegroundColor Cyan
Write-Host "  VOXRELAY Local Launcher" -ForegroundColor Cyan
Write-Host "  Project: $rootDir"
Write-Host "================================================================" -ForegroundColor Cyan

# Load existing launcher PID record if present so re-runs preserve ownership of live processes
$pidState = @{}
if (Test-Path -LiteralPath $pidFile) {
  try {
    $existingRaw = Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json
    if ($existingRaw.backend -and (Get-Process -Id $existingRaw.backend.pid -ErrorAction SilentlyContinue)) {
      $pidState.backend = @{
        pid = [int]$existingRaw.backend.pid
        name = [string]$existingRaw.backend.name
        startTimeUtc = [int64]$existingRaw.backend.startTimeUtc
        role = 'backend'
      }
    }
    if ($existingRaw.frontend -and (Get-Process -Id $existingRaw.frontend.pid -ErrorAction SilentlyContinue)) {
      $pidState.frontend = @{
        pid = [int]$existingRaw.frontend.pid
        name = [string]$existingRaw.frontend.name
        startTimeUtc = [int64]$existingRaw.frontend.startTimeUtc
        role = 'frontend'
      }
    }
  } catch {
    $pidState = @{}
  }
}

$backendPort = if ($env:VOXRELAY_BACKEND_PORT) { [int]$env:VOXRELAY_BACKEND_PORT } else { 8000 }
$frontendPort = if ($env:VOXRELAY_FRONTEND_PORT) { [int]$env:VOXRELAY_FRONTEND_PORT } else { 5173 }

$backendUrl = "http://127.0.0.1:$backendPort"
$backendHealthUrl = "$backendUrl/api/health"
$frontendUrl = "http://localhost:$frontendPort/"

$backendPortOccupied = Test-PortInUse -Port $backendPort
$frontendPortOccupied = Test-PortInUse -Port $frontendPort

$startedBackendProc = $null
$startedFrontendProc = $null

# 1. Start FastAPI backend if port is free
if ($backendPortOccupied) {
  $ownerPid = Get-PortOwnerPid -Port $backendPort
  Write-Host "[SKIP] Port $backendPort is already occupied$(if ($ownerPid) { " (PID $ownerPid)" }). Avoiding duplicate backend." -ForegroundColor Yellow
} else {
  Write-Host "[START] Launching FastAPI backend via .venv at $backendUrl ..."
  $backendOutLog = Join-Path $logsDir 'backend.out.log'
  $backendErrLog = Join-Path $logsDir 'backend.err.log'
  $startedBackendProc = Start-Process `
    -FilePath $venvPython `
    -ArgumentList @('-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', "$backendPort") `
    -WorkingDirectory $rootDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $backendOutLog `
    -RedirectStandardError $backendErrLog `
    -PassThru

  $pidState.backend = @{
    pid = [int]$startedBackendProc.Id
    name = $startedBackendProc.ProcessName
    startTimeUtc = [int64]$startedBackendProc.StartTime.ToFileTimeUtc()
    role = 'backend'
  }
}

# 2. Start Vite frontend if port is free
if ($frontendPortOccupied) {
  $ownerPid = Get-PortOwnerPid -Port $frontendPort
  Write-Host "[SKIP] Port $frontendPort is already occupied$(if ($ownerPid) { " (PID $ownerPid)" }). Avoiding duplicate frontend." -ForegroundColor Yellow
} else {
  Write-Host "[START] Launching Vite frontend at $frontendUrl ..."
  $frontendOutLog = Join-Path $logsDir 'frontend.out.log'
  $frontendErrLog = Join-Path $logsDir 'frontend.err.log'
  $startedFrontendProc = Start-Process `
    -FilePath $nodeExe `
    -ArgumentList @("`"$viteScript`"", '--port', "$frontendPort", '--strictPort') `
    -WorkingDirectory $rootDir `
    -WindowStyle Hidden `
    -RedirectStandardOutput $frontendOutLog `
    -RedirectStandardError $frontendErrLog `
    -PassThru

  $pidState.frontend = @{
    pid = [int]$startedFrontendProc.Id
    name = $startedFrontendProc.ProcessName
    startTimeUtc = [int64]$startedFrontendProc.StartTime.ToFileTimeUtc()
    role = 'frontend'
  }
}

# Persist PID metadata immediately if any launcher-managed processes exist
if ($pidState.Count -gt 0) {
  $pidState | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $pidFile -Encoding UTF8
}

# 3. Wait for BOTH services to respond before opening browser
Write-Host "[WAIT] Waiting for backend ($backendHealthUrl) and frontend ($frontendUrl)..."
$deadline = (Get-Date).AddSeconds(35)
$backendReady = $false
$frontendReady = $false

while ((Get-Date) -lt $deadline) {
  if ($startedBackendProc -and $startedBackendProc.HasExited) {
    Write-Host "[ERROR] FastAPI backend exited prematurely (code $($startedBackendProc.ExitCode))." -ForegroundColor Red
    Stop-StartedProcess $startedFrontendProc
    if ($startedBackendProc) { $pidState.Remove('backend') }
    if ($startedFrontendProc) { $pidState.Remove('frontend') }
    if ($pidState.Count -gt 0) { $pidState | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $pidFile -Encoding UTF8 } else { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
    exit 1
  }

  if ($startedFrontendProc -and $startedFrontendProc.HasExited) {
    Write-Host "[ERROR] Vite frontend exited prematurely (code $($startedFrontendProc.ExitCode))." -ForegroundColor Red
    Stop-StartedProcess $startedBackendProc
    if ($startedBackendProc) { $pidState.Remove('backend') }
    if ($startedFrontendProc) { $pidState.Remove('frontend') }
    if ($pidState.Count -gt 0) { $pidState | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $pidFile -Encoding UTF8 } else { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
    exit 1
  }

  if (-not $backendReady) { $backendReady = Test-HttpReady -Url $backendHealthUrl }
  if (-not $frontendReady) { $frontendReady = Test-HttpReady -Url $frontendUrl }

  if ($backendReady -and $frontendReady) {
    break
  }

  Start-Sleep -Milliseconds 400
}

if (-not ($backendReady -and $frontendReady)) {
  Write-Host "[ERROR] Timed out waiting for services. BackendReady=$backendReady, FrontendReady=$frontendReady" -ForegroundColor Red
  Stop-StartedProcess $startedBackendProc
  Stop-StartedProcess $startedFrontendProc
  if ($startedBackendProc) { $pidState.Remove('backend') }
  if ($startedFrontendProc) { $pidState.Remove('frontend') }
  if ($pidState.Count -gt 0) { $pidState | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $pidFile -Encoding UTF8 } else { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue }
  exit 1
}

Write-Host "[READY] Backend OK:  $backendUrl" -ForegroundColor Green
Write-Host "[READY] Frontend OK: $frontendUrl" -ForegroundColor Green

if ($env:VOXRELAY_SKIP_BROWSER -ne '1') {
  Write-Host "[OPEN] Opening $frontendUrl in your default browser..."
  Start-Process $frontendUrl | Out-Null
}

Write-Host ""
Write-Host "VOXRELAY is running. Run Stop-VOXRELAY.bat to stop launcher-started processes." -ForegroundColor Green
exit 0
