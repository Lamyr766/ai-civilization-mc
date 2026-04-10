import sys
sys.stdout.reconfigure(encoding='utf-8')

import winreg, os

# Create .lnk shortcut on the desktop using PowerShell
launcher = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\launcher.py'
python   = r'C:\Python314\pythonw.exe'  # pythonw = no console window
desktop  = r'C:\Users\thebi\Desktop'
shortcut = os.path.join(desktop, 'AI Civilization.lnk')
icon     = r'C:\Python314\pythonw.exe'

ps_script = f'''
$WshShell = New-Object -ComObject WScript.Shell
$Shortcut = $WshShell.CreateShortcut("{shortcut}")
$Shortcut.TargetPath = "{python}"
$Shortcut.Arguments = '"{launcher}"'
$Shortcut.WorkingDirectory = "{os.path.dirname(launcher)}"
$Shortcut.Description = "Launch AI Minecraft Civilization"
$Shortcut.WindowStyle = 1
$Shortcut.Save()
Write-Host "Shortcut created at: {shortcut}"
'''

import subprocess
result = subprocess.run(['powershell', '-Command', ps_script], capture_output=True, text=True)
print(result.stdout)
if result.stderr:
    print("STDERR:", result.stderr)

print("Done! Double-click 'AI Civilization' on your desktop to launch.")
