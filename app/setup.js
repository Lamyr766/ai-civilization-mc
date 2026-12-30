// Finds or installs what the town needs. Java goes into ./runtime, so nothing on the PC is changed for it.
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto'), { spawn, execFile } = require('child_process');
const { pipeline } = require('stream/promises'), { Readable } = require('stream');
const { ROOT, SERVER, config } = require('./config');
const win = process.platform === 'win32', exe = win ? '.exe' : '';
const RUNTIME = path.join(ROOT, 'runtime'), sleep = ms => new Promise(f => setTimeout(f, ms));
const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { timeout: 300000, windowsHide: true, ...opts }, (e, out, err) => e ? rej(e) : res(out + err)));

async function findJava() {
  const spots = [];
  const scan = d => { try { for (const x of fs.readdirSync(d)) spots.push(path.join(d, x, 'bin', 'java' + exe), path.join(d, x, 'Contents/Home/bin/java')); } catch { /* not there */ } };
  scan(RUNTIME);
  if (process.env.JAVA_HOME) spots.push(path.join(process.env.JAVA_HOME, 'bin', 'java' + exe));
  spots.push('java');
  if (win) for (const d of ['Eclipse Adoptium', 'Java', 'Microsoft', 'Zulu', 'Amazon Corretto']) scan(path.join(process.env.ProgramFiles || 'C:\\Program Files', d)); else scan('/usr/lib/jvm');
  for (const j of spots) {
    if (j !== 'java' && !fs.existsSync(j)) continue;
    try { const v = Number((await run(j, ['-version'])).match(/version "(\d+)/)?.[1]); if (v >= 21) return { path: j, version: v }; } catch { /* try the next */ }
  }
  return null;
}
/** Replace `to` with `from`. A virus scanner can hold fresh files for a moment, so it tries again. */
async function move(from, to) { for (let i = 0; ; i++) { try { fs.rmSync(to, { recursive: true, force: true }); return fs.renameSync(from, to); } catch (e) { if (i >= 10) throw e; await sleep(300); } } }
/** The file only gets its real name once it's complete, so a cut connection can't leave a broken one behind. Gives up on silence and tries again. */
async function download(url, file, note, { signal, sha256, silence = 60000, tries = 3 } = {}) {
  const host = new URL(url).host, part = file + '.part';
  for (let i = 1; ; i++) {
    const quiet = new AbortController(), any = signal ? AbortSignal.any([signal, quiet.signal]) : quiet.signal; let timer; const alive = () => { clearTimeout(timer); timer = setTimeout(() => quiet.abort(), silence); };
    try {
      alive(); const r = await fetch(url, { headers: { 'User-Agent': 'ai-civilization-mc' }, signal: any }); if (!r.ok) throw Object.assign(new Error(`Download failed (${r.status}) from ${host}`), { final: r.status < 500 });
      const total = r.headers.get('content-encoding') ? 0 : Number(r.headers.get('content-length')), hash = crypto.createHash('sha256'); let got = 0, last = -1;
      await pipeline(Readable.fromWeb(r.body), async function* (src) { for await (const c of src) { alive(); hash.update(c); got += c.length; const p = total ? Math.floor(got / total * 20) * 5 : 0; if (p !== last) { last = p; note(`${p}%`); } yield c; } }, fs.createWriteStream(part), { signal: any });
      if ((total && got !== total) || (sha256 && hash.digest('hex') !== sha256.toLowerCase())) throw new Error(`The download from ${host} arrived damaged.`);
      return await move(part, file);
    } catch (e) {
      fs.rmSync(part, { force: true }); signal?.throwIfAborted(); if (e.final) throw e;
      if (i >= tries) throw /^The download/.test(e.message) ? e : new Error(`Could not download from ${host} (${quiet.signal.aborted ? 'no answer' : e.cause?.code || e.message}). Check your internet connection and try again.`);
    } finally { clearTimeout(timer); }
    await sleep(1500 * i); signal?.throwIfAborted();
  }
}
const untar = (f, to, signal) => run(win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', f, '-C', to], { signal });
async function installJava(log, signal) {
  const o = win ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux', arch = os.arch() === 'arm64' ? 'aarch64' : 'x64', f = path.join(os.tmpdir(), 'aiciv-java' + (win ? '.zip' : '.tar.gz'));
  log('Downloading Java 21...');
  let url = `https://api.adoptium.net/v3/binary/latest/21/ga/${o}/${arch}/jre/hotspot/normal/eclipse`, sha256;
  try { // the same file, with its published checksum
    const r = await fetch(`https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=${arch}&image_type=jre&os=${o}&vendor=eclipse`, { signal: AbortSignal.timeout(15000) }), p = (await r.json())[0].binary.package;
    if (/^https:\/\/github\.com\/adoptium\//.test(p.link) && /^[0-9a-f]{64}$/i.test(p.checksum)) { url = p.link; sha256 = p.checksum; }
  } catch { /* the plain address still works */ }
  signal?.throwIfAborted(); await download(url, f, p => log(`Java ${p}`), { signal, sha256 });
  const part = path.join(RUNTIME, 'java.part'); fs.rmSync(part, { recursive: true, force: true }); fs.mkdirSync(part, { recursive: true });
  try { // unpacked to one side first, so half a Java is never found. Windows 10 and 11 ship a tar that also opens zip files
    await untar(f, part, signal); for (const d of fs.readdirSync(part)) await move(path.join(part, d), path.join(RUNTIME, d));
  } finally { fs.rmSync(part, { recursive: true, force: true }); fs.rmSync(f, { force: true }); }
  log('Java is ready.');
}

const PID = path.join(SERVER, 'launcher.pid');
/** If the launcher was killed, its server still saves and closes by itself within a minute. Two servers can't share a world, so wait for it. */
async function lastServer(log, signal) {
  for (let i = 0; i < 240 && !signal?.aborted; i++) {
    try { if (fs.statSync(PID).mtimeMs < Date.now() - os.uptime() * 1000) return; const pid = Number(fs.readFileSync(PID, 'utf8')); if (!(pid > 0)) return; process.kill(pid, 0); } catch { return; }
    if (!i) log('The last server is still saving. This one starts as soon as it has closed.'); await sleep(500);
  }
}
const servePid = pid => { try { pid ? fs.writeFileSync(PID, String(pid)) : fs.rmSync(PID, { force: true }); } catch { /* only a courtesy to the next start */ } };

async function aiModels() {
  const r = await fetch(config.aiUrl + (config.provider === 'openai' ? '/v1/models' : '/api/tags'), { signal: AbortSignal.timeout(3000) });
  const j = await r.json(); return config.provider === 'openai' ? j.data.map(m => m.id) : j.models.map(m => m.name);
}
const hasModel = (list, m) => list.some(x => x === m || x === m + ':latest');
function ollamaPath() { const p = win && path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'); return p && fs.existsSync(p) ? p : 'ollama'; }

let ollamaChild = null;
async function ensureAI(log, signal) {
  if (config.provider === 'openai') {
    const list = await aiModels().catch(() => null);
    if (!list) throw new Error(`No AI server answered at ${config.aiUrl}. Start its local server first.`);
    if (!list.includes(config.model)) throw new Error(`Model "${config.model}" isn't available there. Pick one in Settings.`);
    return;
  }
  let list = await aiModels().catch(() => null);
  if (!list) {
    const local = /^(127\.0\.0\.1|localhost)$/.test(new URL(config.aiUrl).hostname); if (!local) throw new Error(`No Ollama answered at ${config.aiUrl}.`);
    const bin = ollamaPath();
    try { await run(bin, ['--version']); }
    catch {
      if (!win) throw new Error('Ollama is not installed. Get it from https://ollama.com/download');
      const f = path.join(os.tmpdir(), 'OllamaSetup.exe'); log('Downloading Ollama...');
      await download('https://ollama.com/download/OllamaSetup.exe', f, p => log(`Ollama ${p}`), { signal }); log('Installing Ollama...'); await run(f, ['/VERYSILENT', '/NORESTART'], { timeout: 900000 }); fs.rmSync(f, { force: true });
    }
    signal?.throwIfAborted();
    list = await aiModels().catch(() => null);
    if (!list && !(ollamaChild?.pid && ollamaChild.exitCode === null)) { log('Starting Ollama...'); ollamaChild = spawn(ollamaPath(), ['serve'], { stdio: 'ignore', windowsHide: true, env: { ...process.env, OLLAMA_HOST: process.env.OLLAMA_HOST || '127.0.0.1:' + (new URL(config.aiUrl).port || 80) } }); ollamaChild.on('error', () => {}); }
    for (let i = 0; i < 20 && !list; i++) { await sleep(1000); signal?.throwIfAborted(); list = await aiModels().catch(() => null); }
    if (!list) throw new Error('Ollama did not start.');
  }
  signal?.throwIfAborted();
  if (!hasModel(list, config.model)) {
    log(`Downloading the AI model ${config.model} (once)...`); let buf = '', last = '', done = false, wrong = '';
    const read = l => { let m; try { m = JSON.parse(l); } catch { return; } if (m.error) wrong ||= String(m.error); if (m.status === 'success') done = true; const s = m.total ? `Model ${Math.floor((m.completed || 0) / m.total * 20) * 5}%` : ''; if (s && s !== last) { last = s; log(s); } };
    try {
      const r = await fetch(config.aiUrl + '/api/pull', { method: 'POST', body: JSON.stringify({ model: config.model }), signal });
      for await (const c of r.body.pipeThrough(new TextDecoderStream())) { buf += c; const lines = buf.split('\n'); buf = lines.pop(); lines.forEach(read); }
      read(buf);
    } catch { signal?.throwIfAborted(); }
    if (wrong) throw new Error('Model download failed: ' + wrong);
    if (!done) throw new Error('The model download was cut off. Restart the town to continue where it stopped.'); // Ollama keeps what it has
    log('Model is ready.');
  }
}
module.exports = { win, RUNTIME, run, download, move, untar, findJava, installJava, lastServer, servePid, ensureAI, aiModels, hasModel, stopAI: () => { try { ollamaChild?.kill(); } catch { /* gone */ } } };
