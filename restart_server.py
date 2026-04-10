import subprocess
import time
import os

java = r'C:\Users\thebi\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2\bin\java.exe'
server_dir = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server'

print("Stopping Minecraft server (PID 30120)...")
subprocess.run(['taskkill', '/F', '/PID', '30120'], capture_output=True)
time.sleep(4)

print("Starting Minecraft server...")
proc = subprocess.Popen(
    [java, '-Xms1G', '-Xmx2G', '-XX:+UseG1GC', '-jar', 'paper.jar', '--nogui'],
    cwd=server_dir,
    creationflags=subprocess.CREATE_NEW_CONSOLE
)
print(f"Server started with PID {proc.pid}")
