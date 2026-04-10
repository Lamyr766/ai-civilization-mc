import sys
sys.stdout.reconfigure(encoding='utf-8')

props_path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\server.properties'
with open(props_path, 'r') as f:
    lines = f.readlines()

updated = []
rcon_settings = {
    'enable-rcon': 'true',
    'rcon.port': '25575',
    'rcon.password': 'jailwatch2024',
    'broadcast-rcon-to-ops': 'false',
}
found = set()

for line in lines:
    key = line.split('=')[0].strip()
    if key in rcon_settings:
        updated.append(f"{key}={rcon_settings[key]}\n")
        found.add(key)
        print(f"Updated: {key}={rcon_settings[key]}")
    else:
        updated.append(line)

# Add any missing keys
for key, val in rcon_settings.items():
    if key not in found:
        updated.append(f"{key}={val}\n")
        print(f"Added: {key}={val}")

with open(props_path, 'w') as f:
    f.writelines(updated)

print("\nserver.properties updated with RCON settings.")
print("RCON password: jailwatch2024")
print("RCON port: 25575")
