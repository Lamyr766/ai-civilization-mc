@echo off
title AI Governor - Minecraft Server
color 0A
echo.
echo  ============================================
echo   AI GOVERNOR SERVER - Paper 1.21.1
echo   AI powered by Ollama (local, free)
echo  ============================================
echo.
echo  Starting Ollama in background...
start "Ollama" /min ollama serve

echo  Waiting for Ollama to start...
timeout /t 3 /nobreak >nul

echo  Starting Minecraft server...
echo.
echo  Wait for "Done!" then:
echo  Open TLauncher -^> Release 1.21.11 -^> Multiplayer -^> localhost
echo.
echo  Commands in-game:
echo    /petition ^<msg^>  - talk to AI Governor
echo    /laws           - see current laws
echo.
cd /d "%~dp0server"
java -Xms1G -Xmx2G -XX:+UseG1GC -jar paper.jar --nogui
pause
