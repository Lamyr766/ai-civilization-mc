@echo off
title AI Governor - 10 AI Bots
color 0A
echo.
echo  ============================================
echo   AI PLAYERS - 10 Autonomous Bots
echo   Powered by Ollama (local, free)
echo  ============================================
echo.
echo  Make sure START-SERVER.bat is running first!
echo  Wait for server to show "Done!" before starting bots.
echo.
pause

cd /d "%~dp0bots"

if not exist "node_modules\mineflayer" (
    echo  Installing packages (first time only)...
    call npm install --no-fund --no-audit --silent
    echo  Done.
    echo.
)

echo  Spawning 10 AI bots...
echo  Press Ctrl+C to stop all bots.
echo.
node bots.js
pause
