import subprocess, time, os

java      = r'C:\Users\thebi\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2\bin\java.exe'
server    = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server'
bots_dir  = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots'
watcher   = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\ban_watcher.py'
ban_file  = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\banned-players.json'

# 1. Kill old server + bots + watcher
print("Stopping old processes...")
subprocess.run(['taskkill', '/F', '/IM', 'python.exe', '/T'], capture_output=True)
subprocess.run(['taskkill', '/F', '/FI', 'WINDOWTITLE eq AI Civilization*'], capture_output=True)
# Kill only bots.js node (not Desktop Commander node)
result = subprocess.run(['wmic', 'process', 'where', 'name="node.exe"', 'get', 'processid,commandline'],
                        capture_output=True, text=True)
for line in result.stdout.splitlines():
    if 'bots.js' in line:
        pid = line.strip().split()[-1]
        subprocess.run(['taskkill', '/F', '/PID', pid], capture_output=True)
        print(f"Killed bots.js (PID {pid})")

# Kill old MC server java
result2 = subprocess.run(['wmic', 'process', 'where', 'name="java.exe"', 'get', 'processid,commandline'],
                         capture_output=True, text=True)
for line in result2.stdout.splitlines():
    if 'paper.jar' in line:
        pid = line.strip().split()[-1]
        subprocess.run(['taskkill', '/F', '/PID', pid], capture_output=True)
        print(f"Killed MC server (PID {pid})")

time.sleep(3)

# 2. Clear ban list
import json
with open(ban_file, 'w') as f:
    json.dump([], f)
print("Ban list cleared.")

# 3. Start Minecraft server
print("Starting Minecraft server...")
subprocess.Popen(
    [java, '-Xms1G', '-Xmx2G', '-XX:+UseG1GC', '-jar', 'paper.jar', '--nogui'],
    cwd=server, creationflags=subprocess.CREATE_NEW_CONSOLE
)

# 4. Wait for server to fully load
print("Waiting 30s for server to load...")
time.sleep(30)

# 5. Start ban watcher
print("Starting ban watcher (RCON)...")
subprocess.Popen(
    ['python', '-u', watcher],
    creationflags=subprocess.CREATE_NEW_CONSOLE
)

# 6. Start bots
print("Starting bots...")
subprocess.Popen(
    ['node', 'bots.js'], cwd=bots_dir,
    creationflags=subprocess.CREATE_NEW_CONSOLE
)

print("\nAll systems launched!")
print("  - Minecraft server (with RCON on port 25575)")
print("  - Ban Watcher (RCON pardons Governor bans in real-time)")
print("  - 10 AI Civilization bots")
print("\nIn-game commands:")
print("  !bots         - list all bots")
print("  !goto <name>  - teleport to a bot")
print("  !home         - teleport to spawn")
print("  !jail         - visit the jail")
