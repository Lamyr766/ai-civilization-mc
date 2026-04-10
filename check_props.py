import sys
sys.stdout.reconfigure(encoding='utf-8')
with open(r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\server.properties', 'r') as f:
    for line in f:
        if any(k in line for k in ['throttle', 'gamemode', 'force-gamemode', 'online-mode', 'max-players']):
            print(line.strip())
