Dim oShell
Set oShell = CreateObject("WScript.Shell")
oShell.Run "cmd /c taskkill /F /IM node.exe /T", 0, True
WScript.Sleep 2000
oShell.Run "cmd /k ""cd /d C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots && node bots.js""", 1, False
