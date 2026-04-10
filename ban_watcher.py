# Ban Watcher Daemon - RCON Edition
# Monitors banned-players.json every 2 seconds.
# When the AI Governor bans someone, immediately sends /pardon via RCON
# so the ban is removed from Paper's in-memory list too.

import json, time, socket, struct
from datetime import datetime

BAN_FILE    = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\banned-players.json'
RCON_HOST   = '127.0.0.1'
RCON_PORT   = 25575
RCON_PASS   = 'jailwatch2024'
CHECK_EVERY = 2   # seconds

# ─── Minimal RCON Client ─────────────────────────────────────────────────────
def rcon_command(command):
    """Send a single command via Minecraft RCON. Returns (success, response)."""
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        s.settimeout(5)
        s.connect((RCON_HOST, RCON_PORT))

        def send_packet(req_id, ptype, payload):
            data = payload.encode('utf-8') + b'\x00\x00'
            packet = struct.pack('<iii', len(data) + 8, req_id, ptype) + data
            s.sendall(packet)

        def recv_packet():
            raw_len = s.recv(4)
            if len(raw_len) < 4:
                return None, None, None
            length = struct.unpack('<i', raw_len)[0]
            data = b''
            while len(data) < length:
                chunk = s.recv(length - len(data))
                if not chunk:
                    break
                data += chunk
            req_id, ptype = struct.unpack('<ii', data[:8])
            payload = data[8:-2].decode('utf-8', errors='replace')
            return req_id, ptype, payload

        # Authenticate
        send_packet(1, 3, RCON_PASS)
        rid, pt, _ = recv_packet()
        if rid == -1:
            s.close()
            return False, "Auth failed"

        # Send command
        send_packet(2, 2, command)
        _, _, response = recv_packet()
        s.close()
        return True, response

    except Exception as e:
        return False, str(e)

# ─── Main Loop ───────────────────────────────────────────────────────────────
print("=== Ban Watcher Daemon (RCON) ===")
print(f"Monitoring: {BAN_FILE}")
print(f"RCON: {RCON_HOST}:{RCON_PORT}")
print("Waiting for server to start RCON...\n")

rcon_ready = False
last_cleared = set()

while True:
    try:
        with open(BAN_FILE, 'r', encoding='utf-8') as f:
            content = f.read().strip()
            banned = json.loads(content) if content else []

        if banned:
            names = [p.get('name', '?') for p in banned]
            ts = datetime.now().strftime('%H:%M:%S')

            # Filter out ones we already handled this cycle
            new_bans = [n for n in names if n not in last_cleared]

            if new_bans:
                print(f"[{ts}] Governor banned: {', '.join(new_bans)}")

                for name in new_bans:
                    ok, resp = rcon_command(f"pardon {name}")
                    if ok:
                        print(f"[{ts}] /pardon {name} -> {resp.strip() or 'OK'}")
                        last_cleared.add(name)
                        if not rcon_ready:
                            rcon_ready = True
                            print(f"[{ts}] RCON connection established!")
                    else:
                        print(f"[{ts}] RCON not ready yet ({resp}), clearing file...")
                        # Fallback: clear file so at least next server restart works
                        with open(BAN_FILE, 'w') as fw:
                            json.dump([], fw)

        else:
            # No bans — reset cleared set so we catch future bans of same players
            last_cleared.clear()

    except json.JSONDecodeError:
        pass  # File mid-write, skip
    except FileNotFoundError:
        pass
    except Exception as e:
        print(f"Error: {e}")

    time.sleep(CHECK_EVERY)
