@echo off
echo Stopping existing bot processes...
taskkill /F /IM node.exe /T >nul 2>&1
timeout /t 3 /nobreak >nul
echo Starting bots with Jail Warden system...
cd /d "C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots"
start "AI Bots - Jail Warden Active" cmd /k "node bots.js"
echo Bots restarted!
