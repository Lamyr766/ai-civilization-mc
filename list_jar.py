import zipfile
jar_path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\plugins\AIGovernor-1.0.0.jar'
with zipfile.ZipFile(jar_path) as zf:
    for name in sorted(zf.namelist()):
        print(name)
