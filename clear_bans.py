import sys, json
sys.stdout.reconfigure(encoding='utf-8')
path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\banned-players.json'
with open(path, 'r') as f:
    banned = json.load(f)
print(f"Clearing {len(banned)} ban(s): {[p['name'] for p in banned]}")
with open(path, 'w') as f:
    json.dump([], f)
print("Done.")
