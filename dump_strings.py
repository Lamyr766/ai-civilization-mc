import zipfile
import re

jar_path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\plugins\AIGovernor-1.0.0.jar'
targets = [
    'com/aigovernor/AIGovernor$5.class',
    'com/aigovernor/AIGovernor.class',
    'com/aigovernor/GovernorState.class',
]

with zipfile.ZipFile(jar_path) as zf:
    for name in targets:
        data = zf.read(name)
        # Extract readable ASCII strings >= 4 chars
        strings = re.findall(rb'[\x20-\x7e]{4,}', data)
        print(f"\n=== {name} ===")
        for s in strings:
            print(s.decode('ascii', errors='replace'))
