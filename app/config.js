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

function writeJSON(f, obj) { // write-then-rename, so a crash can't leave half a file
  fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 1));
  fs.renameSync(f + '.tmp', f);
}
function readJSON(f) {
  for (const x of [f, f + '.bak']) { try { return JSON.parse(fs.readFileSync(x, 'utf8')); } catch { /* try the backup */ } }
  return null;
}
const config = { ...DEFAULTS, ...(readJSON(file) || {}) };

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
module.exports = { ROOT, DATA, SERVER, config, update, readJSON, writeJSON };
