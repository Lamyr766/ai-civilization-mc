import zipfile

jar_path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\plugins\AIGovernor-1.0.0.jar'
search_terms = [b'ban', b'exile', b'kick', b'BanList', b'dispatchCommand', b'broadcast']

with zipfile.ZipFile(jar_path) as zf:
    for name in zf.namelist():
        if name.endswith('.class'):
            data = zf.read(name)
            found = []
            for term in search_terms:
                if term in data:
                    found.append(term.decode())
            if found:
                print(f"{name}: {', '.join(found)}")
