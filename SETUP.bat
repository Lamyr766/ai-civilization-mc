@echo off
title AI Governor - First Time Setup
color 0A
echo.
echo  ============================================
echo   AI GOVERNOR SERVER - FIRST TIME SETUP
echo  ============================================
echo.
echo  This will install Ollama (free local AI)
echo  and download the llama3.2 model (~2GB).
echo.
echo  Requirements:
echo   - Internet connection for first setup
echo   - ~4GB free disk space
echo   - Node.js installed (nodejs.org)
echo.
pause

echo  [1/3] Checking Node.js...
node --version 1>nul 2>nul
if errorlevel 1 (
    echo  ERROR: Node.js not found!
    echo  Download from: https://nodejs.org  (click LTS^)
    echo  Install it then re-run this SETUP.bat
    pause & exit /b 1
)
echo  Node.js OK.

echo  [2/3] Installing bot packages...
cd /d "%~dp0bots"
call npm install --no-fund --no-audit --silent
if errorlevel 1 (
    echo  WARNING: npm install had issues. Trying again...
    call npm install --no-fund --no-audit
)
cd /d "%~dp0"
echo  Bot packages installed.

echo  [3/3] Setting up Ollama...
echo.
where ollama 1>nul 2>nul
if not errorlevel 1 (
    echo  Ollama already installed!
    goto :pull
)

echo  Downloading and installing Ollama...
echo  (This opens the Ollama installer - just click through it)
echo.
powershell -NoProfile -Command "Invoke-WebRequest -Uri 'https://ollama.com/download/OllamaSetup.exe' -OutFile '%TEMP%\OllamaSetup.exe' -UseBasicParsing"
if not exist "%TEMP%\OllamaSetup.exe" (
    echo  Download failed. Please install Ollama manually:
    echo  Go to https://ollama.com and click Download for Windows
    pause & exit /b 1
)
start /wait "" "%TEMP%\OllamaSetup.exe"
echo  Ollama installed.

:pull
echo.
echo  Pulling llama3.2 AI model (~2GB download, one time only)...
echo  This may take several minutes depending on your internet speed.
echo.
ollama pull llama3.2
if errorlevel 1 (
    echo  Warning: model pull had issues. You can retry with: ollama pull llama3.2
)

echo.
echo  ============================================
echo   SETUP COMPLETE!
echo  ============================================
echo.
echo  Now you can run:
echo    1. START-SERVER.bat  (starts Minecraft server)
echo    2. START-BOTS.bat    (starts 10 AI players)
echo.
echo  Then connect with TLauncher: Release 1.21.11 -^> localhost
echo.
pause
