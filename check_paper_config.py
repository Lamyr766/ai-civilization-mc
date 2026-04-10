import sys, os
sys.stdout.reconfigure(encoding='utf-8')
server_dir = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server'

# Check all yml config files for throttle settings
for fname in os.listdir(server_dir):
    if fname.endswith('.yml') or fname.endswith('.yaml'):
        fpath = os.path.join(server_dir, fname)
        try:
            with open(fpath, 'r', encoding='utf-8', errors='ignore') as f:
                content = f.read()
            if 'throttle' in content.lower() or 'connection' in content.lower() or 'login' in content.lower():
                print(f"\n=== {fname} ===")
                for line in content.splitlines():
                    if any(k in line.lower() for k in ['throttle', 'max-login', 'connection', 'limit']):
                        print(line)
        except Exception as e:
            print(f"Error reading {fname}: {e}")
