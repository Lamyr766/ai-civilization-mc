@echo off
title AI Governor Launcher
color 0A
echo.
echo  Starting AI Governor Launcher...
echo.

node --version >nul 2>&1
if errorlevel 1 (
    echo  ERROR: Node.js not found!
    echo  Download from: https://nodejs.org
    pause & exit /b 1
)

cd /d "%~dp0"
echo  Opening launcher in your browser...
node launcher-server.js
pause
