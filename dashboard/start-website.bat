@echo off
REM Starts the Tidewatch website on http://localhost:5174 (double-click this file).
cd /d "%~dp0"
where npm >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules\onnxruntime-web (
  echo Installing packages, first run only, takes a minute...
  call npm install || (pause & exit /b 1)
)
start "" http://localhost:5174/#model-proof
call npm run dev
pause
