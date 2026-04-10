@echo off
title AI Governor Minecraft Server
color 0A
echo.
echo  ==========================================
echo   AI GOVERNOR SERVER - Paper 1.21.1
echo  ==========================================
echo.
echo  Using Java 21 (JetBrains JDK)
echo  Waiting for "Done!" then open TLauncher.
echo  TLauncher version: Release 1.21.1
echo  Server address: localhost
echo.
echo  Commands in game:
echo    /petition ^<msg^>  - talk to AI Governor
echo    /laws           - see current laws
echo.

set JAVA21="C:\Users\thebi\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2\bin\java.exe"

cd /d "%~dp0server"
%JAVA21% -Xms1G -Xmx2G -XX:+UseG1GC -jar paper.jar --nogui
pause
