@echo off
title AI Civilization
cd /d "%~dp0"
if not exist "app\main.js" (
  echo Some files are missing. If you opened this from inside the zip, extract the whole zip to a folder first.
  pause
  exit /b 1
)
set "NODE_OK="
for /f "delims=v." %%v in ('node -v 2^>nul') do if %%v geq 22 set "NODE_OK=1"
if not defined NODE_OK (
  echo Node.js 22 or newer is needed. Installing it now...
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  echo.
  echo If that worked, close this window and open LAUNCHER.bat again.
  echo If not, install it from https://nodejs.org
  pause
  exit /b 1
)
rem The list is copied once everything is in place, so a half-finished download or an update is noticed.
fc /b package-lock.json node_modules\.installed >nul 2>nul
if errorlevel 1 (
  echo First run or new version: getting the citizens ready...
  call npm ci --omit=dev --no-fund --no-audit
  if errorlevel 1 ( echo Could not download packages. Check your internet connection and open LAUNCHER.bat again. & pause & exit /b 1 )
  copy /y package-lock.json node_modules\.installed >nul
)
node app\main.js
pause
