import socket, struct

HOST = '127.0.0.1'
PORT = 25575
PASS = 'jailwatch2024'

def send_packet(s, req_id, ptype, payload):
    data = payload.encode('utf-8') + b'\x00\x00'
    packet = struct.pack('<iii', len(data) + 8, req_id, ptype) + data
    s.sendall(packet)

def recv_packet(s):
    raw_len = s.recv(4)
    length = struct.unpack('<i', raw_len)[0]
    data = b''
    while len(data) < length:
        data += s.recv(length - len(data))
    req_id, ptype = struct.unpack('<ii', data[:8])
    payload = data[8:-2].decode('utf-8', errors='replace')
    return req_id, ptype, payload

try:
    s = socket.socket()
    s.settimeout(5)
    s.connect((HOST, PORT))
    print("Connected to RCON!")
    
    send_packet(s, 1, 3, PASS)
    rid, pt, resp = recv_packet(s)
    if rid == -1:
        print("AUTH FAILED - wrong password")
    else:
        print(f"Auth OK (req_id={rid})")
        
        # Test command
        send_packet(s, 2, 2, "list")
        _, _, resp = recv_packet(s)
        print(f"Server says: {resp}")
        
        # Pardon the stuck bots
        for name in ['PixelPete', 'GrumpyGravel']:
            send_packet(s, 3, 2, f"pardon {name}")
            _, _, resp = recv_packet(s)
            print(f"pardon {name}: {resp}")
    
    s.close()

except ConnectionRefusedError:
    print("RCON not available - server may not have RCON enabled or still starting")
except Exception as e:
    print(f"Error: {e}")
