import sys
sys.stdout.reconfigure(encoding='utf-8')
path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\bukkit.yml'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

old = 'connection-throttle: 4000'
new = 'connection-throttle: -1'
if old in content:
    content = content.replace(old, new)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    print(f"Fixed: {old} -> {new}")
else:
    print("Pattern not found, current content around throttle:")
    for line in content.splitlines():
        if 'throttle' in line.lower():
            print(repr(line))
