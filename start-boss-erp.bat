@echo off
setlocal
cd /d "%~dp0"
title BOSS Cloud Launcher

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js with npm is required. Install Node.js, then run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\vite\bin\vite.js" (
  echo Installing BOSS Cloud dependencies...
  call npm install
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)

rem Server needs PostgreSQL on 5432
call :portopen 5432
if errorlevel 1 echo WARNING: PostgreSQL is not reachable on port 5432. Start it, or the server will fail.

call :portopen 5000
if errorlevel 1 (
  echo Starting BOSS Cloud server on http://localhost:5000 ...
  start "BOSS Cloud - Server" /D "%~dp0" cmd /k "npm run server"
) else (
  echo Server already running on port 5000.
)

call :portopen 3000
if errorlevel 1 (
  echo Starting BOSS Cloud client on http://localhost:3000 ...
  start "BOSS Cloud - Client" /D "%~dp0" cmd /k "npm run dev -- --host localhost --port 3000 --strictPort"
) else (
  echo Client already running on port 3000.
)

echo Waiting for server and client to come up...
powershell -NoProfile -Command "$deadline=(Get-Date).AddSeconds(90);foreach($p in 5000,3000){while((Get-Date) -lt $deadline -and -not ([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|?{$_.Port -eq $p})){Start-Sleep -Milliseconds 500}}"

start "" "http://localhost:3000"
echo BOSS Cloud is running. Close the "BOSS Cloud - Server" and "BOSS Cloud - Client" windows to stop it.
timeout /t 5 >nul
exit /b 0

rem Is anything listening on the port? IPv6 counts too: Vite on "localhost" listens on ::1 only
:portopen
powershell -NoProfile -Command "if([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()|?{$_.Port -eq %1}){exit 0}else{exit 1}"
exit /b %errorlevel%
