@echo off
title AI Players - 10 Bots
color 0A
echo.
echo  ==========================================
echo   AI PLAYERS - 10 Autonomous Bots
echo  ==========================================
echo.
echo  Make sure START-SERVER.bat is running first!
echo  Start this AFTER the server shows "Done!"
echo.

cd /d "%~dp0bots"

if not exist "node_modules\mineflayer" (
    echo  Installing packages (one time, ~1 min)...
    call npm install --silent --no-fund --no-audit
    echo  Done.
    echo.
)

echo  Spawning 10 AI bots...
echo  Press Ctrl+C to stop bots.
echo.
node bots.js
pause
