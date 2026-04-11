/**
 * AI Governor Launcher - Backend Server
 * Handles Java, Ollama, Node packages — installs everything automatically
 */

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const os    = require('os');
const { exec, spawn } = require('child_process');

const PORT     = 3737;
const ROOT     = __dirname;
const BOTS_DIR = path.join(ROOT, 'bots');
const SRV_DIR  = path.join(ROOT, 'server');

const procs = { ollama: null, server: null, bots: null };
const logs  = { server: [], bots: [], ollama: [], setup: [] };
const MAX_LOG = 300;

function addLog(key, line) {
  const lines = line.split('\n');
  lines.forEach(l => {
    if (!l.trim()) return;
    logs[key].push({ t: Date.now(), msg: l.trimEnd() });
    if (logs[key].length > MAX_LOG) logs[key].shift();
  });
}

function getLauncherHtml() {
  return fs.readFileSync(path.join(ROOT, 'launcher.html'), 'utf8');
}

// ── DOWNLOAD HELPER ─────────────────────────────────────────────────────────
function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const get = (u) => {
      const mod = u.startsWith('https') ? https : http;
      mod.get(u, { headers: { 'User-Agent': 'AI-Governor-Launcher/2.0' } }, res => {
        if (res.statusCode === 301 || res.statusCode === 302) {
          get(res.headers.location); return;
        }
        if (res.statusCode !== 200) { reject(new Error('HTTP ' + res.statusCode)); return; }
        res.pipe(file);
        file.on('finish', () => file.close(resolve));
        file.on('error', reject);
      }).on('error', reject);
    };
    get(url);
  });
}

// ── SYSTEM STATUS ───────────────────────────────────────────────────────────
async function getStatus() {
  const s = {
    java: false, javaVersion: '',
    node: true,  nodeVersion: process.version,
    ollama: false, ollamaVersion: '',
    ollamaRunning: false,
    model: false,
    botsInstalled: false,
    serverExists: false,
    serverRunning: !!procs.server,
    botsRunning:   !!procs.bots,
  };

  // Java - check multiple ways on Windows
  await new Promise(r => {
    exec('java -version 2>&1', (e, o, se) => {
      const out = o + se;
      if (out.includes('version')) {
        s.java = true;
        const m = out.match(/"([^"]+)"/);
        if (m) s.javaVersion = m[1];
      }
      r();
    });
  });

  // Also check common install paths on Windows
  if (!s.java && os.platform() === 'win32') {
    const paths = [
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Microsoft',
    ];
    for (const p of paths) {
      if (fs.existsSync(p)) {
        // Try to find java.exe in subdirectories
        try {
          const dirs = fs.readdirSync(p);
          for (const d of dirs) {
            const javaExe = path.join(p, d, 'bin', 'java.exe');
            if (fs.existsSync(javaExe)) {
              s.java = true;
              s.javaVersion = d;
              s.javaPath = javaExe;
              break;
            }
          }
        } catch(e) {}
        if (s.java) break;
      }
    }
  }

  // Ollama installed
  await new Promise(r => {
    exec('ollama --version 2>&1', (e, o) => {
      if (!e && o && o.toLowerCase().includes('ollama')) {
        s.ollama = true;
        s.ollamaVersion = o.trim().split('\n')[0];
      }
      r();
    });
  });

  // Also check Windows install path
  if (!s.ollama && os.platform() === 'win32') {
    const ollamaPath = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Ollama', 'ollama.exe');
    if (fs.existsSync(ollamaPath)) {
      s.ollama = true;
      s.ollamaVersion = 'installed';
    }
  }

  // Ollama running + model check
  await new Promise(r => {
    const req = http.request({
      hostname: 'localhost', port: 11434,
      path: '/api/tags', timeout: 2000
    }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(d);
          s.ollamaRunning = true;
          s.model = (j.models || []).some(m => m.name.startsWith('llama3.2') || m.name.startsWith('llama3'));
        } catch(e) {}
        r();
      });
    });
    req.on('error', r);
    req.on('timeout', () => { req.destroy(); r(); });
    req.end();
  });

  s.botsInstalled = fs.existsSync(path.join(BOTS_DIR, 'node_modules', 'mineflayer'));
  s.serverExists  = fs.existsSync(path.join(SRV_DIR, 'paper.jar'));

  return s;
}

// ── INSTALL JAVA ─────────────────────────────────────────────────────────────
function installJava(res) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Transfer-Encoding': 'chunked' });

  const send = (msg) => { res.write(msg + '\n'); console.log(msg); };

  send('☕ Installing Java 21 (Temurin)...');
  send('   Downloading from Adoptium (~180MB)...');

  const tmpDir  = os.tmpdir();
  const javaUrl = os.arch() === 'x64'
    ? 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.5%2B11/OpenJDK21U-jdk_x64_windows_hotspot_21.0.5_11.msi'
    : 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.5%2B11/OpenJDK21U-jdk_aarch64_windows_hotspot_21.0.5_11.msi';
  const msiPath = path.join(tmpDir, 'java21.msi');

  download(javaUrl, msiPath)
    .then(() => {
      send('   Download complete. Installing silently...');
      send('   (This takes ~30 seconds, window may flash briefly)');
      const cmd = `msiexec /i "${msiPath}" ADDLOCAL=FeatureMain,FeatureEnvironment,FeatureJarFileRunWith,FeatureJavaHome INSTALLDIR="C:\\Program Files\\Eclipse Adoptium\\jdk-21" /quiet /norestart`;
      exec(cmd, { timeout: 120000 }, (err, stdout, stderr) => {
        if (err) {
          send('⚠ Silent install failed, trying interactive...');
          exec(`msiexec /i "${msiPath}"`, (e2) => {
            if (e2) send('❌ Install failed: ' + e2.message);
            else send('✅ Java installed! Please restart the launcher.');
            res.end();
          });
        } else {
          send('✅ Java 21 installed successfully!');
          send('   Restart the launcher for changes to take effect.');
          res.end();
        }
      });
    })
    .catch(err => {
      send('❌ Download failed: ' + err.message);
      send('   Please install Java 21 manually from: https://adoptium.net');
      res.end();
    });
}

// ── INSTALL OLLAMA ───────────────────────────────────────────────────────────
function installOllama(res) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Transfer-Encoding': 'chunked' });
  const send = (msg) => { res.write(msg + '\n'); console.log(msg); };

  send('🤖 Downloading Ollama installer...');
  const tmpDir  = os.tmpdir();
  const exePath = path.join(tmpDir, 'OllamaSetup.exe');
  const url     = 'https://ollama.com/download/OllamaSetup.exe';

  download(url, exePath)
    .then(() => {
      send('   Running Ollama installer...');
      exec(`"${exePath}" /S`, { timeout: 180000 }, (err) => {
        if (err) {
          // Try without silent flag
          exec(`"${exePath}"`, (e2) => {
            send(e2 ? '❌ Install failed. Please install from https://ollama.com' : '✅ Ollama installed!');
            res.end();
          });
        } else {
          send('✅ Ollama installed successfully!');
          send('   Starting Ollama...');
          res.end();
        }
      });
    })
    .catch(err => {
      send('❌ Download failed: ' + err.message);
      send('   Please install Ollama manually from: https://ollama.com');
      res.end();
    });
}

// ── FULL UPDATE ──────────────────────────────────────────────────────────────
function runUpdate(res) {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Transfer-Encoding': 'chunked' });
  const send = (msg) => { res.write(msg + '\n'); };

  const steps = [
    {
      msg: '📦 Installing/updating bot packages...',
      cmd: `cd "${BOTS_DIR}" && npm install --no-fund --no-audit`
    },
    {
      msg: '🤖 Pulling latest llama3.2 AI model...',
      cmd: 'ollama pull llama3.2'
    },
  ];

  let i = 0;
  function next() {
    if (i >= steps.length) { res.end('\n✅ All updates complete!\n'); return; }
    const step = steps[i++];
    send('\n' + step.msg + '\n');
    exec(step.cmd, { timeout: 600000 }, (err, stdout, stderr) => {
      if (stdout) send(stdout);
      if (stderr) send(stderr);
      if (err && !stderr.includes('warn')) send('⚠ ' + err.message + '\n');
      next();
    });
  }
  next();
}

// ── START/STOP ───────────────────────────────────────────────────────────────
function startOllama() {
  if (procs.ollama) return;
  addLog('ollama', 'Starting Ollama...');

  // On Windows, try the known install path if 'ollama' not in PATH
  const ollamaBin = os.platform() === 'win32'
    ? (fs.existsSync(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Ollama', 'ollama.exe'))
        ? path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Ollama', 'ollama.exe')
        : 'ollama')
    : 'ollama';

  const p = spawn(ollamaBin, ['serve'], { shell: true });
  procs.ollama = p;
  p.stdout.on('data', d => addLog('ollama', d.toString()));
  p.stderr.on('data', d => addLog('ollama', d.toString()));
  p.on('exit', () => { procs.ollama = null; addLog('ollama', 'Ollama stopped.'); });
}

function startServer(javaPath) {
  if (procs.server) return { ok: false, msg: 'Already running' };
  if (!fs.existsSync(path.join(SRV_DIR, 'paper.jar'))) {
    return { ok: false, msg: 'paper.jar not found — run Update first.' };
  }

  // Find java executable
  let javaBin = 'java';
  if (javaPath) javaBin = javaPath;
  else if (os.platform() === 'win32') {
    // Search common install paths
    const searchPaths = [
      'C:\\Program Files\\Eclipse Adoptium',
      'C:\\Program Files\\Java',
      'C:\\Program Files\\Microsoft',
    ];
    for (const base of searchPaths) {
      if (!fs.existsSync(base)) continue;
      try {
        const dirs = fs.readdirSync(base);
        for (const d of dirs) {
          const exe = path.join(base, d, 'bin', 'java.exe');
          if (fs.existsSync(exe)) { javaBin = exe; break; }
        }
      } catch(e) {}
      if (javaBin !== 'java') break;
    }
  }

  addLog('server', 'Starting Minecraft server with: ' + javaBin);
  const p = spawn(javaBin, ['-Xms1G', '-Xmx2G', '-XX:+UseG1GC', '-jar', 'paper.jar', '--nogui'], {
    cwd: SRV_DIR, shell: false
  });
  procs.server = p;
  p.stdout.on('data', d => addLog('server', d.toString()));
  p.stderr.on('data', d => addLog('server', d.toString()));
  p.on('exit', code => { procs.server = null; addLog('server', `Server stopped (exit ${code})`); });
  return { ok: true };
}

function startBots() {
  if (procs.bots) return { ok: false, msg: 'Already running' };
  if (!fs.existsSync(path.join(BOTS_DIR, 'node_modules', 'mineflayer'))) {
    return { ok: false, msg: 'Bot packages not installed — click Update.' };
  }
  addLog('bots', 'Starting 10 AI bots...');
  const p = spawn('node', ['bots.js'], { cwd: BOTS_DIR, shell: false });
  procs.bots = p;
  p.stdout.on('data', d => addLog('bots', d.toString()));
  p.stderr.on('data', d => addLog('bots', d.toString()));
  p.on('exit', code => { procs.bots = null; addLog('bots', `Bots stopped (exit ${code})`); });
  return { ok: true };
}

function stopProcess(key) {
  if (!procs[key]) return { ok: false, msg: 'Not running' };
  addLog(key, `Stopping ${key}...`);
  if (os.platform() === 'win32') {
    exec(`taskkill /pid ${procs[key].pid} /T /F`);
  } else {
    procs[key].kill('SIGTERM');
  }
  procs[key] = null;
  return { ok: true };
}

// ── HTTP SERVER ──────────────────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'GET' && (url === '/' || url === '/launcher.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(getLauncherHtml());
    return;
  }

  if (url === '/api/status') {
    const s = await getStatus();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(s));
    return;
  }

  if (url.startsWith('/api/logs/')) {
    const key = url.split('/')[3];
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(logs[key] || []));
    return;
  }

  if (req.method === 'POST') {
    if (url === '/api/install-java')   { installJava(res); return; }
    if (url === '/api/install-ollama') { installOllama(res); return; }
    if (url === '/api/update')         { runUpdate(res); return; }

    if (url === '/api/start-server') {
      startOllama();
      setTimeout(() => {
        const r = startServer();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(r));
      }, 2500);
      return;
    }
    if (url === '/api/start-bots') {
      const r = startBots();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(r));
      return;
    }
    if (url === '/api/stop-server') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stopProcess('server')));
      return;
    }
    if (url === '/api/stop-bots') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(stopProcess('bots')));
      return;
    }
  }

  res.writeHead(404); res.end('Not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('\n  ╔══════════════════════════════════════════╗');
  console.log('  ║   AI Governor Launcher                   ║');
  console.log('  ║   http://localhost:' + PORT + '               ║');
  console.log('  ╚══════════════════════════════════════════╝\n');
  const cmd = os.platform() === 'win32'
    ? `start "" "http://localhost:${PORT}"`
    : os.platform() === 'darwin' ? `open http://localhost:${PORT}` : `xdg-open http://localhost:${PORT}`;
  setTimeout(() => exec(cmd), 800);
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.log(`  Port ${PORT} in use — go to http://localhost:${PORT}`);
});
