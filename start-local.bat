@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required. Install Node.js, then run this file again.
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm is required. Install Node.js with npm, then run this file again.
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

start "BOSS Cloud local server" /D "%~dp0" cmd /k "npm run dev -- --host 127.0.0.1 --port 3000 --strictPort"
timeout /t 5 /nobreak >nul
start "" "http://127.0.0.1:3000"
