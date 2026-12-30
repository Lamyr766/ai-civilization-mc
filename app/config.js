const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const DATA = process.env.AICIV_DATA || path.join(ROOT, 'data');
const SERVER = process.env.AICIV_SERVER || path.join(ROOT, 'server');
fs.mkdirSync(DATA, { recursive: true });

const DEFAULTS = {
  provider: 'ollama',                       // 'ollama', or 'openai' for LM Studio, Jan and other compatible local servers
  aiUrl: 'http://127.0.0.1:11434',          // LM Studio: http://127.0.0.1:1234
  model: 'llama3.2',
  citizens: 10,                             // 1-10
  serverMemoryGB: 3,
  internetMode: false,                      // players must /register and /login
  electionEveryDays: 3,
  yearsPerDay: 3,                           // how fast citizens age. 0 stops time for them
  rival: true,                              // the second town
  townName: 'Maplewick',
  voices: false, voiceRange: 'all',         // spoken voices, once downloaded
  phone: false, phoneAnywhere: false,       // phone view on Wi-Fi, and over the internet
  language: 'English',
  dashboardPort: 3737,
  gamePort: 25565,
};
const file = path.join(DATA, 'config.json');

const nap = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function writeJSON(f, obj) { // write-then-rename, so a crash or a power cut can't leave half a file
  const fd = fs.openSync(f + '.tmp', 'w');
  try { fs.writeFileSync(fd, JSON.stringify(obj, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  // On Windows a virus scanner or backup program can hold the file for a moment.
  for (let i = 0; ; i++) { try { return fs.renameSync(f + '.tmp', f); } catch (e) { if (i >= 25 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; nap(60); } }
}
function readJSON(f) {
  for (const x of [f, f + '.bak']) {
    let text; try { text = fs.readFileSync(x, 'utf8'); } catch { continue; }
    try { const v = JSON.parse(text.replace(/^\uFEFF/, '')); if (v && typeof v === 'object') return v; } catch { /* damaged */ }
    try { fs.copyFileSync(x, x + '.damaged'); } catch { /* the message below still helps */ }
    console.error(`${path.basename(x)} is damaged or has a typing mistake, so it was not used. A copy was kept as ${path.basename(x)}.damaged`);
  }
  return null;
}
/** Once a day, before the town wakes up, its files are copied to data/backups. The last seven days are kept. */
function backup() {
  try {
    const all = path.join(DATA, 'backups'), d = new Date(), to = path.join(all, [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'));
    const files = ['town.json', 'rival.json', 'config.json'].filter(f => fs.existsSync(path.join(DATA, f))); if (fs.existsSync(to) || !files.includes('town.json')) return;
    fs.mkdirSync(to + '.tmp', { recursive: true }); for (const f of files) fs.copyFileSync(path.join(DATA, f), path.join(to + '.tmp', f)); fs.renameSync(to + '.tmp', to);
    for (const old of fs.readdirSync(all).filter(x => /^\d{4}-\d\d-\d\d$/.test(x)).sort().slice(0, -7)) fs.rmSync(path.join(all, old), { recursive: true, force: true });
  } catch (e) { console.error('Could not back up the town:', e.message); }
}

/** config.json can be edited by hand. What makes no sense goes back to its default; limits are wider than in the dashboard. */
const LIMITS = { citizens: [1, 10], serverMemoryGB: [1, 256], electionEveryDays: [1, 1000], yearsPerDay: [0, 100], dashboardPort: [1, 65535], gamePort: [1, 65535] }, fixed = [];
function check(c) {
  const out = { ...DEFAULTS, ...c };
  for (const [k, d] of Object.entries(DEFAULTS)) {
    let v = out[k];
    if (typeof d === 'number') {
      const [lo, hi] = LIMITS[k], port = k.endsWith('Port'); v = typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN;
      if (!['yearsPerDay', 'electionEveryDays'].includes(k)) v = Math.round(v);
      v = Number.isNaN(v) || (port && (v < lo || v > hi)) ? d : Math.max(lo, Math.min(hi, v));
    } else if (typeof d === 'boolean') v = typeof v === 'boolean' ? v : /^(true|false)$/i.test(v) ? /^true$/i.test(v) : d;
    else v = typeof v === 'string' && v.trim() ? v.trim() : d;
    if (k === 'provider' && !['ollama', 'openai'].includes(v) || k === 'voiceRange' && !['all', 'near'].includes(v)) v = d;
    if (k === 'aiUrl') { v = v.replace(/^(?![a-z]+:\/\/)/i, 'http://').replace(/(\/(v1|api))?\/*$/, ''); try { if (!/^https?:$/.test(new URL(v).protocol)) v = d; } catch { v = d; } }
    if (v !== out[k]) fixed.push(`${k} can't be ${JSON.stringify(out[k])}, so ${JSON.stringify(v)} is used.`);
    out[k] = v;
  }
  return out;
}
const config = check(readJSON(file) || {});

const clampInt = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));
function update(patch) {
  const p = {};
  if (['ollama', 'openai'].includes(patch.provider)) p.provider = patch.provider;
  if (typeof patch.aiUrl === 'string') {
    const u = new URL(patch.aiUrl);
    if (!/^https?:$/.test(u.protocol)) throw new Error('The AI address must start with http://');
    p.aiUrl = u.origin;
  }
  if (typeof patch.model === 'string' && patch.model.trim()) p.model = patch.model.trim().slice(0, 200);
  if (patch.citizens != null) p.citizens = clampInt(patch.citizens, 1, 10);
  if (patch.serverMemoryGB != null) p.serverMemoryGB = clampInt(patch.serverMemoryGB, 2, 16);
  if (patch.electionEveryDays != null) p.electionEveryDays = clampInt(patch.electionEveryDays, 1, 30);
  if (patch.yearsPerDay != null) p.yearsPerDay = clampInt(patch.yearsPerDay, 0, 10);
  if (typeof patch.townName === 'string' && /^[\p{L}\d' -]{2,24}$/u.test(patch.townName.trim())) p.townName = patch.townName.trim();
  for (const k of ['rival', 'voices', 'phone', 'phoneAnywhere']) if (typeof patch[k] === 'boolean') p[k] = patch[k];
  if (['all', 'near'].includes(patch.voiceRange)) p.voiceRange = patch.voiceRange;
  if (typeof patch.internetMode === 'boolean') p.internetMode = patch.internetMode;
  if (['English', 'Québécois French'].includes(patch.language)) p.language = patch.language;
  Object.assign(config, p);
  writeJSON(file, config);
  return config;
}
module.exports = { ROOT, DATA, SERVER, config, fixed, update, backup, readJSON, writeJSON };
