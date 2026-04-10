import subprocess
import time
import os

print("Killing existing node processes...")
subprocess.run(['taskkill', '/F', '/IM', 'node.exe', '/T'], 
               capture_output=True, text=True)
time.sleep(2)
print("Killed.")

bots_dir = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots'
print("Starting bots with Jail Warden system...")
subprocess.Popen(
    ['node', 'bots.js'],
    cwd=bots_dir,
    creationflags=subprocess.CREATE_NEW_CONSOLE
)
print("Bots started in new console window!")
