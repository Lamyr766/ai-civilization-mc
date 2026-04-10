"""
AI Minecraft Civilization - One-Click Launcher
"""

import tkinter as tk
from tkinter import scrolledtext, messagebox
import subprocess, threading, time, json, socket, struct, os, urllib.request, re, webbrowser

# ─── Config ──────────────────────────────────────────────────────────────────
OLLAMA_EXE  = r'C:\Users\thebi\AppData\Local\Programs\Ollama\ollama.exe'
JAVA        = r'C:\Users\thebi\.gradle\jdks\jetbrains_s_r_o_-21-amd64-windows.2\bin\java.exe'
PYTHON      = r'C:\Python314\python.exe'
SERVER_DIR  = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server'
BOTS_DIR    = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots'
WATCHER     = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\ban_watcher.py'
BAN_FILE    = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\server\banned-players.json'
PAPER_JAR   = os.path.join(SERVER_DIR, 'paper.jar')
RCON_PORT   = 25575
RCON_PASS   = 'jailwatch2024'
MC_PORT     = 25565
OLLAMA_PORT = 11434
MC_VERSION  = '1.21.1'

BG     = '#1a1a2e'
PANEL  = '#16213e'
GREEN  = '#00ff88'
RED    = '#ff4757'
YELLOW = '#ffd32a'
BLUE   = '#4fc3f7'
WHITE  = '#e0e0e0'
GRAY   = '#555577'

server_proc  = None
watcher_proc = None
bots_proc    = None
ollama_proc  = None
running      = False
_update_widgets = []

# ─── Helpers ─────────────────────────────────────────────────────────────────
def rcon_cmd(command):
    try:
        s = socket.socket(); s.settimeout(3); s.connect(('127.0.0.1', RCON_PORT))
        def pkt(rid, t, p):
            d = p.encode() + b'\x00\x00'
            s.sendall(struct.pack('<iii', len(d)+8, rid, t) + d)
        def recv():
            ln = struct.unpack('<i', s.recv(4))[0]; d = b''
            while len(d) < ln: d += s.recv(ln - len(d))
            return struct.unpack('<ii', d[:8])[0], d[8:-2].decode('utf-8','replace')
        pkt(1, 3, RCON_PASS); recv(); pkt(2, 2, command)
        _, resp = recv(); s.close(); return resp
    except: return None

def port_open(port):
    try:
        s = socket.socket(); s.settimeout(1)
        s.connect(('127.0.0.1', port)); s.close(); return True
    except: return False

def http_get_json(url):
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'AICivLauncher/1.0'})
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.loads(r.read())
    except: return None

def ver_tuple(v):
    try: return tuple(int(x) for x in re.sub(r'[^\d.]', '', v).split('.') if x)
    except: return (0,)

# ─── GUI ─────────────────────────────────────────────────────────────────────
root = tk.Tk()
root.title('AI Civilization Launcher')
root.geometry('640x600')
root.configure(bg=BG)
root.resizable(False, False)

tk.Label(root, text='⛏  AI Civilization', font=('Consolas', 22, 'bold'),
         bg=BG, fg=GREEN).pack(pady=(16, 0))
tk.Label(root, text='Minecraft Server Launcher', font=('Consolas', 11),
         bg=BG, fg=GRAY).pack(pady=(0, 10))

status_frame = tk.Frame(root, bg=PANEL)
status_frame.pack(fill='x', padx=20, pady=(0, 8))
indicators = {}
for col, (key, label) in enumerate([('ollama','Ollama AI'),('server','Minecraft'),('watcher','Ban Watcher'),('bots','AI Bots')]):
    f = tk.Frame(status_frame, bg=PANEL)
    f.grid(row=0, column=col, padx=10, pady=10)
    dot = tk.Label(f, text='●', font=('Consolas', 14), bg=PANEL, fg=GRAY)
    dot.pack(side='left')
    tk.Label(f, text=f' {label}', font=('Consolas', 9), bg=PANEL, fg=WHITE).pack(side='left')
    indicators[key] = dot
for i in range(4): status_frame.columnconfigure(i, weight=1)

log = scrolledtext.ScrolledText(root, height=13, bg='#0d0d1a', fg=WHITE,
                                 font=('Consolas', 9), bd=0, relief='flat', state='disabled')
log.pack(fill='both', expand=True, padx=20, pady=(0, 8))
for tag, col in [('green',GREEN),('red',RED),('yellow',YELLOW),('blue',BLUE),('gray',GRAY)]:
    log.tag_config(tag, foreground=col)

def log_msg(msg, color='white'):
    def _do():
        log.configure(state='normal')
        log.insert('end', msg + '\n', color)
        log.see('end')
        log.configure(state='disabled')
    root.after(0, _do)

def set_dot(key, color): root.after(0, lambda: indicators[key].configure(fg=color))

btn_frame = tk.Frame(root, bg=BG)
btn_frame.pack(pady=(0, 4))

start_btn = tk.Button(btn_frame, text='▶  START SERVER', font=('Consolas', 13, 'bold'),
                       bg=GREEN, fg='#000', activebackground='#00cc66',
                       bd=0, padx=20, pady=9, cursor='hand2', relief='flat',
                       command=lambda: threading.Thread(target=start_all, daemon=True).start())
start_btn.pack(side='left', padx=6)

stop_btn = tk.Button(btn_frame, text='■  STOP ALL', font=('Consolas', 13, 'bold'),
                      bg=RED, fg='#fff', activebackground='#cc0000',
                      bd=0, padx=20, pady=9, cursor='hand2', relief='flat', state='disabled',
                      command=lambda: threading.Thread(target=stop_all, daemon=True).start())
stop_btn.pack(side='left', padx=6)

update_btn = tk.Button(btn_frame, text='⟳  CHECK UPDATES', font=('Consolas', 13, 'bold'),
                        bg=BLUE, fg='#000', activebackground='#29a0d4',
                        bd=0, padx=20, pady=9, cursor='hand2', relief='flat',
                        command=lambda: threading.Thread(target=check_updates, daemon=True).start())
update_btn.pack(side='left', padx=6)

def set_btn_state(starting):
    def _do():
        if starting:
            start_btn.configure(state='disabled', bg=GRAY, text='Starting...')
            stop_btn.configure(state='normal')
            update_btn.configure(state='disabled')
        else:
            start_btn.configure(state='normal', bg=GREEN, text='▶  START SERVER')
            stop_btn.configure(state='disabled')
            update_btn.configure(state='normal')
    root.after(0, _do)

player_lbl = tk.Label(root, text='', font=('Consolas', 9), bg=BG, fg=GRAY)
player_lbl.pack(pady=(0, 8))

def refresh_players():
    if running:
        resp = rcon_cmd('list')
        if resp:
            root.after(0, lambda: player_lbl.configure(fg=GREEN, text=resp.strip()))
    root.after(10000, refresh_players)

# ─── Update helpers ───────────────────────────────────────────────────────────
def _clear_update_widgets():
    for w in _update_widgets:
        try: w.destroy()
        except: pass
    _update_widgets.clear()

def _add_update_btn(text, cmd, color=YELLOW):
    def _do():
        w = tk.Button(root, text=text, font=('Consolas', 10, 'bold'),
                      bg=color, fg='#000', activebackground='#bbaa00',
                      bd=0, padx=14, pady=6, cursor='hand2', relief='flat', command=cmd)
        w.pack(pady=(0, 3))
        _update_widgets.append(w)
    root.after(0, _do)

def _winget_available():
    try:
        r = subprocess.run(['winget', '--version'], capture_output=True, timeout=5)
        return r.returncode == 0
    except: return False

# ─── Paper update ─────────────────────────────────────────────────────────────
def get_current_paper_build():
    try:
        vh = os.path.join(SERVER_DIR, 'version_history.json')
        if os.path.exists(vh):
            with open(vh) as f: data = json.load(f)
            m = re.search(r'(\d+)$', data.get('currentVersion', ''))
            if m: return int(m.group(1))
    except: pass
    return None

def download_paper(url, build_num):
    tmp    = PAPER_JAR + '.tmp'
    backup = PAPER_JAR + '.bak'
    log_msg(f'\nDownloading Paper #{build_num}...', 'yellow')
    root.after(0, lambda: update_btn.configure(state='disabled', text='Downloading...'))
    try:
        last_pct = [-1]
        def progress(count, block, total):
            if total > 0:
                pct = min(int(count * block * 100 / total), 100)
                if pct // 10 != last_pct[0] // 10:
                    last_pct[0] = pct
                    log_msg(f'  {pct}%...', 'gray')
        req = urllib.request.Request(url, headers={'User-Agent': 'AICivLauncher/1.0'})
        urllib.request.urlretrieve(url, tmp, reporthook=progress)
        if os.path.exists(backup): os.remove(backup)
        if os.path.exists(PAPER_JAR): os.rename(PAPER_JAR, backup)
        os.rename(tmp, PAPER_JAR)
        log_msg(f'✓ Paper updated to #{build_num}! (old jar backed up)', 'green')
        root.after(0, _clear_update_widgets)
    except Exception as e:
        log_msg(f'✗ Download failed: {e}', 'red')
        if os.path.exists(tmp): os.remove(tmp)
    finally:
        root.after(0, lambda: update_btn.configure(state='normal', text='⟳  CHECK UPDATES'))

# ─── Node.js update (fully automated via winget) ──────────────────────────────
def update_nodejs_auto(latest_ver):
    """Install Node.js update silently using winget — no browser needed."""
    root.after(0, lambda: update_btn.configure(state='disabled', text='Updating Node...'))
    _clear_update_widgets()
    log_msg(f'\nInstalling Node.js {latest_ver} via winget...', 'yellow')
    log_msg('  This may take 1-2 minutes, please wait...', 'gray')
    try:
        # winget upgrade works for both LTS and current tracks
        result = subprocess.run(
            ['winget', 'upgrade', '--id', 'OpenJS.NodeJS.LTS',
             '--silent', '--accept-source-agreements', '--accept-package-agreements'],
            capture_output=True, text=True, timeout=180
        )
        if result.returncode == 0 or 'successfully installed' in result.stdout.lower() \
                or 'no applicable' in result.stdout.lower():
            # Verify new version
            ver_result = subprocess.run(['node', '--version'], capture_output=True, text=True, timeout=5)
            new_ver = ver_result.stdout.strip()
            log_msg(f'✓ Node.js updated! Now running {new_ver}', 'green')
            log_msg('  Restart the launcher for changes to take full effect.', 'gray')
        else:
            # Fallback: try without LTS qualifier
            result2 = subprocess.run(
                ['winget', 'upgrade', '--id', 'OpenJS.NodeJS',
                 '--silent', '--accept-source-agreements', '--accept-package-agreements'],
                capture_output=True, text=True, timeout=180
            )
            ver_result = subprocess.run(['node', '--version'], capture_output=True, text=True, timeout=5)
            new_ver = ver_result.stdout.strip()
            if new_ver:
                log_msg(f'✓ Node.js updated! Now running {new_ver}', 'green')
            else:
                log_msg('  winget output: ' + (result.stdout or result.stderr)[:200], 'gray')
                log_msg('✗ Auto-update failed. Opening download page...', 'red')
                webbrowser.open('https://nodejs.org/en/download')
    except subprocess.TimeoutExpired:
        log_msg('✗ Update timed out. Opening nodejs.org...', 'red')
        webbrowser.open('https://nodejs.org/en/download')
    except Exception as e:
        log_msg(f'✗ Node update error: {e}', 'red')
        webbrowser.open('https://nodejs.org/en/download')
    finally:
        root.after(0, lambda: update_btn.configure(state='normal', text='⟳  CHECK UPDATES'))

# ─── Main update checker ──────────────────────────────────────────────────────
def check_updates():
    root.after(0, lambda: update_btn.configure(state='disabled', text='Checking...'))
    root.after(0, _clear_update_widgets)
    log_msg('\n─── Checking for Updates ───', 'blue')
    any_update = False

    # ── Paper ──────────────────────────────────────────────────────────────────
    log_msg('Checking Paper Minecraft server...', 'gray')
    try:
        data = http_get_json(f'https://api.papermc.io/v2/projects/paper/versions/{MC_VERSION}/builds')
        if data and 'builds' in data:
            latest_build = data['builds'][-1]['build']
            current_build = get_current_paper_build()
            log_msg(f'  Installed: build #{current_build or "unknown"}', 'white')
            log_msg(f'  Latest:    build #{latest_build}', 'white')
            if current_build and latest_build <= current_build:
                log_msg('✓ Paper is up to date!', 'green')
            else:
                any_update = True
                log_msg(f'⚡ Paper update available: #{current_build} → #{latest_build}', 'yellow')
                dl_url = (f'https://api.papermc.io/v2/projects/paper/versions/{MC_VERSION}'
                          f'/builds/{latest_build}/downloads/paper-{MC_VERSION}-{latest_build}.jar')

                def do_paper():
                    if running:
                        messagebox.showwarning('Server Running', 'Stop the server before updating Paper.')
                        return
                    threading.Thread(target=download_paper, args=(dl_url, latest_build), daemon=True).start()

                _add_update_btn(f'⬇  Install Paper #{latest_build}  (auto)', do_paper)
        else:
            log_msg('  Could not reach PaperMC API', 'gray')
    except Exception as e:
        log_msg(f'  Paper check error: {e}', 'gray')

    # ── Node.js ────────────────────────────────────────────────────────────────
    log_msg('Checking Node.js...', 'gray')
    try:
        cur_result = subprocess.run(['node', '--version'], capture_output=True, text=True, timeout=5)
        current_node = cur_result.stdout.strip()

        data = http_get_json('https://nodejs.org/dist/index.json')
        if data:
            lts_versions = [v for v in data if v.get('lts')]
            latest_lts = lts_versions[0] if lts_versions else data[0]
            latest_node = latest_lts['version']

            log_msg(f'  Installed: {current_node}', 'white')
            log_msg(f'  Latest LTS: {latest_node}', 'white')

            if ver_tuple(current_node) >= ver_tuple(latest_node):
                log_msg('✓ Node.js is up to date!', 'green')
            else:
                any_update = True
                log_msg(f'⚡ Node.js update: {current_node} → {latest_node}', 'yellow')

                has_winget = _winget_available()
                if has_winget:
                    log_msg('  winget detected — will install automatically', 'gray')
                    _add_update_btn(
                        f'⬇  Install Node.js {latest_node}  (auto)',
                        lambda lv=latest_node: threading.Thread(
                            target=update_nodejs_auto, args=(lv,), daemon=True).start()
                    )
                else:
                    log_msg('  winget not available — will open download page', 'gray')
                    _add_update_btn(
                        f'⬇  Download Node.js {latest_node}',
                        lambda: webbrowser.open('https://nodejs.org/en/download')
                    )
        else:
            log_msg('  Could not reach nodejs.org', 'gray')
    except Exception as e:
        log_msg(f'  Node.js check error: {e}', 'gray')

    # ── Ollama ─────────────────────────────────────────────────────────────────
    log_msg('Checking Ollama...', 'gray')
    try:
        cur = subprocess.run([OLLAMA_EXE, '--version'], capture_output=True, text=True, timeout=5)
        current_ollama = cur.stdout.strip() or cur.stderr.strip()
        log_msg(f'  Installed: {current_ollama}', 'white')

        has_winget = _winget_available()
        if has_winget:
            # Check winget for update
            upg = subprocess.run(
                ['winget', 'upgrade', '--id', 'Ollama.Ollama', '--include-unknown'],
                capture_output=True, text=True, timeout=15
            )
            if 'ollama' in upg.stdout.lower() and ('available' in upg.stdout.lower() or upg.returncode == 0):
                any_update = True
                log_msg('⚡ Ollama update available!', 'yellow')

                def do_ollama_update():
                    root.after(0, lambda: update_btn.configure(state='disabled', text='Updating Ollama...'))
                    _clear_update_widgets()
                    log_msg('\nUpdating Ollama via winget...', 'yellow')
                    r = subprocess.run(
                        ['winget', 'upgrade', '--id', 'Ollama.Ollama',
                         '--silent', '--accept-source-agreements', '--accept-package-agreements'],
                        capture_output=True, text=True, timeout=180
                    )
                    if r.returncode == 0:
                        log_msg('✓ Ollama updated!', 'green')
                    else:
                        log_msg('  ' + (r.stdout or r.stderr)[:200], 'gray')
                    root.after(0, lambda: update_btn.configure(state='normal', text='⟳  CHECK UPDATES'))

                _add_update_btn('⬇  Update Ollama  (auto)',
                                lambda: threading.Thread(target=do_ollama_update, daemon=True).start())
            else:
                log_msg('✓ Ollama is up to date!', 'green')
        else:
            log_msg('  (Cannot auto-check Ollama without winget)', 'gray')
    except Exception as e:
        log_msg(f'  Ollama check error: {e}', 'gray')

    if not any_update:
        log_msg('\n✓ Everything is up to date!', 'green')
    else:
        log_msg('\nClick a button above to install automatically.', 'yellow')

    root.after(0, lambda: update_btn.configure(state='normal', text='⟳  CHECK UPDATES'))

# ─── Start / Stop ────────────────────────────────────────────────────────────
def start_all():
    global server_proc, watcher_proc, bots_proc, ollama_proc, running
    _clear_update_widgets()
    set_btn_state(True)
    log_msg('\n═══ Starting AI Civilization ═══', 'green')

    log_msg('Clearing old processes...', 'gray')
    subprocess.run(['taskkill', '/F', '/IM', 'node.exe', '/T'], capture_output=True, timeout=4)
    try:
        result = subprocess.run(['tasklist', '/FI', 'IMAGENAME eq python.exe', '/FO', 'CSV', '/NH'],
                                capture_output=True, text=True, timeout=4)
        for line in result.stdout.splitlines():
            if 'python.exe' in line:
                pid = line.split(',')[1].strip().strip('"')
                if pid != str(os.getpid()):
                    subprocess.run(['taskkill', '/F', '/PID', pid], capture_output=True, timeout=3)
    except: pass
    if port_open(MC_PORT):
        subprocess.run(['taskkill', '/F', '/IM', 'java.exe', '/T'], capture_output=True, timeout=4)
        time.sleep(2)
    time.sleep(1)

    try:
        with open(BAN_FILE, 'w') as f: json.dump([], f)
        log_msg('✓ Ban list cleared', 'green')
    except Exception as e:
        log_msg(f'  Ban file: {e}', 'yellow')

    # 1. Ollama
    if port_open(OLLAMA_PORT):
        log_msg('✓ Ollama already running', 'green'); set_dot('ollama', GREEN)
    else:
        log_msg('▶ Starting Ollama AI...', 'yellow'); set_dot('ollama', YELLOW)
        try:
            ollama_proc = subprocess.Popen([OLLAMA_EXE, 'serve'],
                                           creationflags=subprocess.CREATE_NEW_CONSOLE)
            for _ in range(20):
                if port_open(OLLAMA_PORT): break
                time.sleep(1)
            if port_open(OLLAMA_PORT):
                log_msg('✓ Ollama ready!', 'green'); set_dot('ollama', GREEN)
            else:
                log_msg('  Ollama slow — bots will retry', 'yellow'); set_dot('ollama', YELLOW)
        except Exception as e:
            log_msg(f'✗ Ollama failed: {e}', 'red'); set_dot('ollama', RED)

    # 2. Minecraft
    log_msg('▶ Starting Minecraft server...', 'yellow'); set_dot('server', YELLOW)
    try:
        server_proc = subprocess.Popen(
            [JAVA, '-Xms1G', '-Xmx2G', '-XX:+UseG1GC', '-jar', 'paper.jar', '--nogui'],
            cwd=SERVER_DIR, creationflags=subprocess.CREATE_NEW_CONSOLE)
        log_msg(f'  Server PID: {server_proc.pid}', 'gray')
    except Exception as e:
        log_msg(f'✗ Server failed: {e}', 'red'); set_dot('server', RED)
        set_btn_state(False); return

    log_msg('  Waiting for server to load...', 'gray')
    for i in range(90):
        if port_open(MC_PORT): break
        if i > 0 and i % 10 == 0: log_msg(f'  Still loading... ({i}s)', 'gray')
        time.sleep(1)
    else:
        log_msg('✗ Server timed out', 'red'); set_dot('server', RED)
        set_btn_state(False); return

    log_msg('✓ Minecraft server is online!', 'green'); set_dot('server', GREEN)
    for _ in range(15):
        if rcon_cmd('list') is not None: break
        time.sleep(1)

    # 3. Ban watcher
    log_msg('▶ Starting Ban Watcher...', 'yellow'); set_dot('watcher', YELLOW)
    try:
        watcher_proc = subprocess.Popen([PYTHON, '-u', WATCHER],
                                        creationflags=subprocess.CREATE_NEW_CONSOLE)
        log_msg(f'✓ Ban Watcher (PID {watcher_proc.pid})', 'green'); set_dot('watcher', GREEN)
    except Exception as e:
        log_msg(f'✗ Watcher failed: {e}', 'red'); set_dot('watcher', RED)

    time.sleep(1)

    # 4. Bots
    log_msg('▶ Starting 10 AI bots...', 'yellow'); set_dot('bots', YELLOW)
    try:
        bots_proc = subprocess.Popen(['node', 'bots.js'], cwd=BOTS_DIR,
                                     creationflags=subprocess.CREATE_NEW_CONSOLE)
        log_msg(f'✓ Bots launched (PID {bots_proc.pid})', 'green'); set_dot('bots', GREEN)
    except Exception as e:
        log_msg(f'✗ Bots failed: {e}', 'red'); set_dot('bots', RED)

    running = True
    log_msg('', 'gray')
    log_msg('✓ All systems GO!  Connect on: localhost', 'green')
    log_msg('  !bots  |  !goto <name>  |  !home  |  !jail', 'gray')
    root.after(12000, refresh_players)

def stop_all():
    global running
    running = False
    log_msg('\n■ Stopping everything...', 'red')
    for proc, name in [(bots_proc,'bots'), (watcher_proc,'watcher'), (server_proc,'server')]:
        if proc:
            try: proc.terminate(); log_msg(f'  Stopped {name}', 'gray')
            except: pass
    log_msg('  (Ollama kept running for faster next start)', 'gray')
    for k in ['server','watcher','bots']: set_dot(k, GRAY)
    root.after(0, lambda: player_lbl.configure(text='', fg=GRAY))
    set_btn_state(False); log_msg('■ Stopped.', 'red')

def on_close():
    stop_all(); root.after(800, root.destroy)

root.protocol('WM_DELETE_WINDOW', on_close)
log_msg('Ready. Press START SERVER to launch everything.', 'gray')
log_msg('Starts: Ollama AI → Minecraft → Ban Watcher → 10 Bots', 'gray')
root.mainloop()
