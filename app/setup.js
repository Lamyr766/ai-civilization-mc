// Finds or installs what the town needs. Java goes into ./runtime, so nothing on the PC is changed for it.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execFile } = require('child_process');
const { pipeline } = require('stream/promises'), { Readable } = require('stream');
const { ROOT, config } = require('./config');
const win = process.platform === 'win32', exe = win ? '.exe' : '';
const RUNTIME = path.join(ROOT, 'runtime');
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
async function download(url, file, note) {
  const r = await fetch(url, { headers: { 'User-Agent': 'ai-civilization-mc' } }); if (!r.ok) throw new Error(`Download failed (${r.status}) from ${new URL(url).host}`);
  const total = Number(r.headers.get('content-length')); let got = 0, last = -1;
  await pipeline(Readable.fromWeb(r.body), async function* (src) { for await (const c of src) { got += c.length; const p = total ? Math.floor(got / total * 20) * 5 : 0; if (p !== last) { last = p; note(`${p}%`); } yield c; } }, fs.createWriteStream(file));
}
const untar = (f, to) => run(win ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar', ['-xf', f, '-C', to]);
async function installJava(log) {
  const o = win ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux', arch = os.arch() === 'arm64' ? 'aarch64' : 'x64', f = path.join(os.tmpdir(), 'aiciv-java' + (win ? '.zip' : '.tar.gz'));
  log('Downloading Java 21...');
  await download(`https://api.adoptium.net/v3/binary/latest/21/ga/${o}/${arch}/jre/hotspot/normal/eclipse`, f, p => log(`Java ${p}`));
  fs.mkdirSync(RUNTIME, { recursive: true });
  // Windows 10 and 11 ship a tar that also opens zip files.
  await untar(f, RUNTIME);
  fs.rmSync(f, { force: true }); log('Java is ready.');
}

async function aiModels() {
  const r = await fetch(config.aiUrl + (config.provider === 'openai' ? '/v1/models' : '/api/tags'), { signal: AbortSignal.timeout(3000) });
  const j = await r.json(); return config.provider === 'openai' ? j.data.map(m => m.id) : j.models.map(m => m.name);
}
const hasModel = (list, m) => list.some(x => x === m || x === m + ':latest');
function ollamaPath() { const p = win && path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Ollama', 'ollama.exe'); return p && fs.existsSync(p) ? p : 'ollama'; }

let ollamaChild = null;
async function ensureAI(log) {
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
      await download('https://ollama.com/download/OllamaSetup.exe', f, p => log(`Ollama ${p}`)); log('Installing Ollama...'); await run(f, ['/VERYSILENT', '/NORESTART'], { timeout: 900000 });
    }
    list = await aiModels().catch(() => null);
    if (!list) { log('Starting Ollama...'); ollamaChild = spawn(ollamaPath(), ['serve'], { stdio: 'ignore', windowsHide: true }); ollamaChild.on('error', () => {}); }
    for (let i = 0; i < 20 && !list; i++) { await new Promise(f => setTimeout(f, 1000)); list = await aiModels().catch(() => null); }
    if (!list) throw new Error('Ollama did not start.');
  }
  if (!hasModel(list, config.model)) {
    log(`Downloading the AI model ${config.model} (once)...`);
    const r = await fetch(config.aiUrl + '/api/pull', { method: 'POST', body: JSON.stringify({ model: config.model }) }); let buf = '', last = '';
    for await (const c of r.body.pipeThrough(new TextDecoderStream())) {
      buf += c; const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines.filter(Boolean)) { const m = JSON.parse(l); if (m.error) throw new Error('Model download failed: ' + m.error); const s = m.total ? `Model ${Math.floor((m.completed || 0) / m.total * 20) * 5}%` : ''; if (s && s !== last) { last = s; log(s); } }
    }
    log('Model is ready.');
  }
}
module.exports = { win, RUNTIME, run, download, untar, findJava, installJava, ensureAI, aiModels, hasModel, stopAI: () => { try { ollamaChild?.kill(); } catch { /* gone */ } } };
