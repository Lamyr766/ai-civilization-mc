@echo off
title AI Civilization
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed. Installing it now...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  echo.
  echo If that worked, close this window and open LAUNCHER.bat again.
  echo If not, install it from https://nodejs.org
  pause
  exit /b 1
)
if not exist "node_modules\mineflayer" (
  echo First run: getting the citizens ready...
  call npm ci --omit=dev --no-fund --no-audit
  if errorlevel 1 ( echo Could not download packages. Check your internet connection. & pause & exit /b 1 )
)
node app\main.js
pause
