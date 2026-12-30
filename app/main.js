// Entry point: runs the Minecraft server, the town and the dashboard from one window.
const http = require('http'), fs = require('fs'), path = require('path'), { createInterface } = require('readline'), { spawn, exec } = require('child_process');
if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Node.js 22 or newer is needed. Get it from https://nodejs.org'); process.exit(1); }
const { SERVER, config, fixed, update, backup } = require('./config');
const { Bridge } = require('./bridge'), { Town, LAWS } = require('./town'), { Society } = require('./society'), { Crew } = require('./citizen');
const { RIVAL_FOUNDERS } = require('./people'), { Family } = require('./family'), { Realm } = require('./realm'), { Voices } = require('./voice'), { Phone } = require('./phone'), BP = require('./blueprints'), L = require('./llm'), S = require('./setup');

const bridge = new Bridge(), town = new Town(bridge);
const rival = new Town(bridge, { id: 'rival', founders: RIVAL_FOUNDERS, name: 'Ravenhold' });
function settle(t) { const crew = new Crew(t), society = new Society(t, crew); crew.society = society; society.family = new Family(t, crew, society); crew.onChange = () => register(); return { town: t, crew, society }; }
const A = settle(town), B = settle(rival), crew = A.crew, society = A.society, realm = new Realm(A, B);
/** Tell the plugin who belongs to which town, how big they are and what they wear. */
const register = () => bridge.op('setup', { internetMode: config.internetMode, completions: town.completions(), citizens: [town, rival].flatMap(t => t.roster.map(c => ({ name: c.name, color: c.color, town: t.id, scale: c.age < 16 ? Math.round((.5 + .5 * c.age / 16) * 100) / 100 : 1 }))) });
const bothStop = () => { for (const s of [A, B]) { s.crew.stop(); s.town.ready = false; s.town.save(true); } };
let phase = 'stopped', error = '', aiNote = '', child = null, closing = false;
const consoleLog = [], clients = new Set();
const send = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) if (c.writableLength > 4e6) { clients.delete(c); c.destroy(); } else c.write(m); }; // a page that stopped reading reconnects when it wakes up
function log(line) { consoleLog.push(line); if (consoleLog.length > 300) consoleLog.shift(); send('console', line); }
const note = m => { log('» ' + m); console.log(m); };
function setPhase(p, e = '') { phase = p; error = e; if (e) note(e); send('state', snapshot()); }

// ---- running the server ----
let turn = null, stopping = null; // `turn` belongs to one press of Start. Stop cancels it, whatever step it has reached
async function start() {
  if (closing || !['stopped', 'failed'].includes(phase)) return;
  const { signal } = turn = new AbortController();
  try {
    setPhase('java'); let java = await S.findJava(); if (signal.aborted) return;
    if (!java) { await S.installJava(note, signal); java = await S.findJava(); if (!java) throw new Error('Java 21 could not be set up. Install it from https://adoptium.net'); }
    if (signal.aborted) return; aiNote = ''; setPhase('ai');
    try { await S.ensureAI(note, signal); L.reset(); } catch (e) { if (signal.aborted) return; aiNote = e.message; note(`${e.message} The citizens will live by instinct until the AI is back.`); }
    if (signal.aborted) return; setPhase('server');
    if (!/eula=true/.test(fs.existsSync(path.join(SERVER, 'eula.txt')) ? fs.readFileSync(path.join(SERVER, 'eula.txt'), 'utf8') : '')) throw new Error('Accept the Minecraft EULA by setting eula=true in server/eula.txt (https://aka.ms/MinecraftEULA).');
    if (/[!+]/.test(SERVER)) throw new Error('Minecraft servers can\'t run in a folder with ! or + in its name. Rename or move the folder: ' + SERVER);
    await S.lastServer(note, signal); if (signal.aborted) return; backup();
    const mem = config.serverMemoryGB;
    const p = child = spawn(java.path, [`-Xms1G`, `-Xmx${mem}G`, '-XX:+UseG1GC', '-XX:MaxGCPauseMillis=100', '-Dfile.encoding=UTF-8', '-jar', 'paper.jar', '--nogui', '--port', String(config.gamePort)], { cwd: SERVER, windowsHide: true, detached: true, env: { ...process.env, AICIV_PORT: String(bridge.port), AICIV_TOKEN: bridge.token } });
    // Detached: Windows would otherwise kill the server together with this window, before it has saved.
    S.servePid(p.pid); p.stdin.on('error', () => {});
    for (const o of [p.stdout, p.stderr]) createInterface({ input: o }).on('line', l => { if (!l) return; log(l); if (/FAILED TO BIND/.test(l)) error = `Port ${config.gamePort} is already in use. Close the other Minecraft server first.`; });
    p.on('error', e => { if (child === p) child = null; setPhase('failed', 'Could not start Java: ' + e.message); });
    p.on('exit', code => { if (child !== p) return; child = null; S.servePid(null); bothStop(); setPhase(phase === 'stopping' ? 'stopped' : 'failed', phase === 'stopping' ? '' : error || `The server stopped by itself (code ${code}). See the console below.`); });
  } catch (e) { if (!signal.aborted) setPhase('failed', e.message); }
}
function stop() {
  turn?.abort(); swap?.abort();
  if (!child) { if (phase !== 'stopped') setPhase('stopped'); return Promise.resolve(); }
  return stopping ||= new Promise(res => {
    const p = child; setPhase('stopping'); bothStop();
    const t = setTimeout(() => p.kill('SIGKILL'), 120000); p.once('exit', () => { clearTimeout(t); stopping = null; res(); });
    setTimeout(() => { try { p.stdin.write('stop\n'); } catch { p.kill(); } }, 800);
  });
}
let wake = 0;
bridge.on('ready', async m => {
  const me = ++wake, on = () => me === wake && !!child && phase !== 'stopping'; if (!on()) return;
  try {
    setPhase('founding'); await register(); await town.begin(m.world); if (!on()) return; town.fillJobs(); setPhase('running'); note('The town is awake.'); crew.sync(); crew.start();
    if (config.rival) wakeRival(m.world, on).catch(e => { if (!on()) return; console.error(e); note('Ravenhold could not wake up: ' + e.message); }); else await bridge.op('forgetTown', { town: 'rival' });
  }
  catch (e) { if (!on()) return; console.error(e); setPhase('server', 'The town could not wake up: ' + e.message); }
});
bridge.on('down', bothStop);

async function wakeRival(world, on) {
  const fresh = !rival.state.center || rival.state.worldId !== world, c = town.state.center;
  await rival.begin(world, { x: c.x, z: c.z }); if (!on()) return;
  if (fresh) { // a road joins the two towns
    const d = rival.state.center, n = 8, len = Math.hypot(d.x - c.x, d.z - c.z), at = k => ({ x: Math.round(c.x + (d.x - c.x) * k), z: Math.round(c.z + (d.z - c.z) * k) }), from = 52 / len;
    for (let i = 0; i < n; i++) { const p = at(from + (1 - 2 * from) * i / n), q = at(from + (1 - 2 * from) * (i + 1) / n); await bridge.op('path', { x1: p.x, z1: p.z, x2: q.x, z2: q.z }, 60000).catch(() => {}); }
    town.news(`Smoke on the horizon: another town, ${rival.name}, has been founded ${Math.round(len)} blocks away.`, 8);
  }
  await register(); if (!on()) return; realm.sync(); B.crew.sync(); B.crew.start(town.roster.length * 1500); note(`${rival.name} is awake.`);
}

// ---- heartbeat ----
let beat = 0, beating = false;
setInterval(async () => {
  if (!town.ready || beating) return; beating = true; // a slow server is never asked twice at once
  try {
    const now = await bridge.op('status'); town.clock(now); town.releaseDue(); if (rival.ready) { rival.clock(now); rival.releaseDue(); realm.tick(); if (!rival.active && !rival.planning) rival.nextProject().catch(e => console.error('project', e.message)); }
    const e = town.state.election; if (e && Date.now() > e.ends) society.closeElection();
    if (++beat % 2 === 0) society.sidebars();
    if (!town.active && !town.planning) town.nextProject().catch(e => console.error('project', e.message));
    send('state', snapshot());
  } catch { /* the server is busy or closing */ } finally { beating = false; }
}, 2000);
town.on('feed', e => send('feed', e)); rival.on('feed', e => send('feed', e));
const story = () => [...town.state.log, ...(config.rival ? rival.state.log : [])].sort((a, b) => a.t - b.t);

const person = (t, c) => { const p = t.person(c.name), q = c.bot?.entity?.position, i = c.info; return { name: c.name, role: c.role, color: c.color, online: c.online, doing: c.doing, why: c.why, gold: p.gold, rep: Math.round(p.rep), crimes: p.crimes, given: Math.round(p.given), health: c.bot?.health, x: q && Math.round(q.x), z: q && Math.round(q.z), age: i.age, spouse: i.spouse, parents: i.parents, mentor: i.mentor, beliefs: t.mind(c.name).beliefs, memories: t.mind(c.name).events.slice(-6).map(e => e.text) }; };
const townView = (t, crew) => { const s = t.state, a = t.active; return { name: t.name, day: s.day, governor: s.governor, treasury: s.treasury, tax: s.tax, stock: s.stock, center: s.center, projects: s.projects.map(p => ({ name: t.label(p), type: p.type, x: p.x, z: p.z, done: p.done, pct: Math.floor(p.placed / t.size(p) * 100), repairs: p.repairs.length })), active: a ? t.label(a) : null, short: t.short, citizens: crew.all.map(c => person(t, c)), ancestors: s.ancestors, rel: s.rel }; };
function snapshot() {
  const s = town.state, w = realm.s.war;
  return {
    phase, error, aiNote, config, ai: { ...L.status(), model: config.model }, time: town.time, night: town.night, storm: town.storm, tps: town.tps, raid: Date.now() < town.raidUntil, radius: BP.TOWN_RADIUS, ...townView(town, crew),
    decree: s.decree, laws: s.laws.map(l => ({ id: l, text: LAWS[l] })), other: rival.ready ? townView(rival, B.crew) : null,
    realm: realm.open ? { mood: realm.mood, rel: realm.s.rel, war: w && { score: w.score, by: w.by }, raid: realm.raid && { by: realm.raid.by, out: [...realm.raid.out] }, options: realm.options('home') } : null,
    players: [...town.online.values()].map(p => ({ ...p, gold: town.person(p.name).gold, rep: Math.round(town.person(p.name).rep), jailed: town.person(p.name).jailUntil > Date.now() })),
    election: s.election && { ends: s.election.ends, tally: town.tally() }, trial: society.trial && { name: society.trial.name, what: society.trial.what }, jobs: s.jobs.map(({ item, count, reward, by }) => ({ item, count, reward, by })),
    voice: voices.state, phone: { on: !!phone.server, anywhere: !!phone.url, problem: phone.problem },
  };
}

// ---- voices ----
const voices = new Voices(note), recent = []; let phoneEar = 0;
const listening = () => Date.now() - phoneEar < 15000 || [...clients].some(c => c.voice);
for (const t of [town, rival]) t.on('speech', async ({ c, text }) => {
  if (!listening()) return; const bot = (t === town ? crew : B.crew).get(c.name);
  const far = () => bot && town.online.size ? Math.round(Math.min(...[...town.online.values()].map(p => bot.distance(p.x, p.z)))) : null, d = far();
  if (config.voiceRange === 'near' && (d == null || d > 40)) return;
  const id = await voices.speak(c, text); if (!id) return;
  const e = { id, name: c.name, text, dist: d }; recent.push({ ...e, t: Date.now() }); if (recent.length > 30) recent.shift(); send('voice', e);
});

// ---- dashboard ----
const PORT = config.dashboardPort, HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
let swap = null; // the running change of model
const FATES = { raid: 'Raiders are at the edge of town!', storm: 'A storm rolls in over the town.', clear: 'The sky clears.', festival: 'A festival breaks out in the plaza!' };
const ACTIONS = {
  start: () => { start(); }, stop: () => { stop(); },
  config: b => { const was = { ...config }; update(b); if (was.language !== config.language && config.voices) voices.start(); if (was.rival !== config.rival && town.ready) note('The second town changes when you restart the town.'); if (b.model || b.provider || b.aiUrl) { L.reset(); aiNote = ''; swap?.abort(); const { signal } = swap = new AbortController(); if (town.ready) S.ensureAI(note, signal).then(() => { L.reset(); }).catch(e => { if (!signal.aborted) aiNote = e.message; }); } if (was.internetMode !== config.internetMode && town.ready) note('Login setting changes when the server restarts.'); },
  phone: async b => { if (b.on === false) { update({ phone: false, phoneAnywhere: false }); phone.stop(); return { links: [] }; } update({ phone: true, ...(typeof b.anywhere === 'boolean' && { phoneAnywhere: b.anywhere }) }); if (b.newKey) phone.newKey(); await phone.start(); return { links: await phone.links(), problem: phone.problem, anywhere: config.phoneAnywhere }; },
  voices: b => { update({ voices: !!b.on }); if (!b.on) voices.stop(); else if (!['ready', 'loading'].includes(voices.state)) voices.start(); },
  realm: b => {
    if (!realm.open) throw new Error('Ravenhold is not awake yet.');
    if (b.do === 'war') { if (realm.s.war) throw new Error('They are already at war.'); realm.declare(Math.random() < .5 ? 'home' : 'rival'); }
    else if (b.do === 'peace') { if (!realm.s.war) { realm.change(20); realm.news('A wandering peacemaker has calmed tempers in both towns.', 6); } else realm.endWar('A voice from above demanded peace.'); }
    else if (b.do === 'quarrel') { realm.change(-20); realm.news('An ugly rumour has set the two towns against each other.', 7); } else throw new Error('Unknown request');
  },
  models: async () => ({ models: await S.aiModels().catch(() => []) }),
  election: () => { if (!town.ready) throw new Error('Start the town first.'); if (!society.startElection()) throw new Error('An election is already running.'); },
  council: () => { if (!town.ready) throw new Error('Start the town first.'); if (town.humanGovernor) throw new Error('A player is Governor, so they decide.'); society.council(); },
  fate: async b => { if (!Object.hasOwn(FATES, b.kind)) throw new Error('Unknown event'); await bridge.op('event', { kind: b.kind }); if (b.kind === 'raid') { town.raidUntil = Date.now() + 90000; crew.all.forEach(c => { if (c.doing !== 'in jail') { c.interrupt = true; try { c.bot?.pathfinder.setGoal(null); } catch { /* idle */ } } }); } if (b.kind === 'festival') for (const x of town.roster) for (const y of town.roster) if (x.name < y.name) town.relate(x.name, y.name, 1); town.news(FATES[b.kind], 7); },
  speak: b => { const text = L.clean(String(b.text || ''), 200); if (!text) throw new Error('Write something first.'); if (!town.ready) throw new Error('Start the town first.'); const c = b.to && crew.get(b.to); if (c) { town.feed('chat', `(to ${c.name}) ${text}`, 'A voice from above'); return void society.reply(c, 'A voice from above', text); } town.news(`A voice from above: ${text}`, 7); },
};
/** One horizontal slice of the map, so drawing it never stalls the game. */
async function strip(q) { const t = q.get('town') === 'rival' ? rival : town; if (!t.ready) return null; const c = t.state.center, z = Math.max(0, Math.min(7, Number(q.get('strip')) | 0)); return { town: t.id, strip: z, rgb: await bridge.op('map', { x: c.x - 96, z: c.z - 96 + z * 24, w: 192, h: 24 }) }; }
const slim = v => v && { ...v, ancestors: undefined, rel: undefined, projects: v.projects.map(({ name, x, z, done, pct }) => ({ name, x, z, done, pct })), citizens: v.citizens.map(({ memories, beliefs, given, crimes, ...c }) => c) };
const phone = new Phone({
  log: note, map: strip, clip: id => voices.clips.get(id), act: (name, b) => { const r = ACTIONS[name](b); return r; },
  live: (since, clip, ear) => { if (ear) phoneEar = Date.now(); const { config: _, ...s } = snapshot(); return { now: Date.now(), state: { ...slim(s), other: slim(s.other) }, feed: story().filter(e => e.t > since).slice(-120), clips: recent.filter(r => r.id > clip && Date.now() - r.t < 20000), paper: town.state.gazette.at(-1) || null }; },
});
const server = http.createServer(async (req, res) => {
  // Only this PC's own dashboard page may talk to us: checks Host (DNS rebinding) and Origin (other websites).
  if (!HOSTS.has(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET') {
      if (url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self'; frame-ancestors 'none'" }); return res.end(fs.readFileSync(path.join(__dirname, 'dashboard.html'))); }
      if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (url.pathname === '/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); res.write(`event: hello\ndata: ${JSON.stringify({ log: story().slice(-250), console: consoleLog.slice(-200), gazette: town.state.gazette, allLaws: LAWS })}\n\nevent: state\ndata: ${JSON.stringify(snapshot())}\n\n`); res.voice = url.searchParams.get('voice') === '1'; clients.add(res); res.on('close', () => clients.delete(res)); return; }
      if (url.pathname === '/map') return json(res, 200, await strip(url.searchParams));
      if (url.pathname.startsWith('/voice/')) { const w = voices.clips.get(Number(url.pathname.slice(7))); if (!w) return json(res, 404, {}); res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': w.length }); return res.end(w); }
      if (url.pathname === '/gazette') return json(res, 200, town.state.gazette);
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const o = req.headers.origin; if (!o || !HOSTS.has(o.replace('http://', '')) || req.headers['content-type'] !== 'application/json') return json(res, 403, { error: 'Not allowed' });
      const f = url.pathname.slice(5); if (!Object.hasOwn(ACTIONS, f)) return json(res, 404, { error: 'Unknown action' });
      let body = ''; for await (const d of req) { body += d; if (body.length > 20000) return json(res, 413, { error: 'Too much text' }); }
      const r = await ACTIONS[f](JSON.parse(body || '{}')); send('state', snapshot()); return json(res, 200, r || { ok: true });
    }
    json(res, 404, { error: 'Not found' });
  } catch (e) { json(res, 400, { error: e.message }); }
});
town.on('gazette', () => send('gazette', town.state.gazette));

// Anything typed in the launcher window goes to the Minecraft console.
process.stdin.setEncoding('utf8'); process.stdin.on('data', d => { if (child && phase === 'running') child.stdin.write(d.endsWith('\n') ? d : d + '\n'); }); process.stdin.on('error', () => {});

async function quit() { if (closing) return; closing = true; note('Saving and closing...'); await stop(); bothStop(); voices.stop(); phone.stop(); S.stopAI(); process.exit(0); }
process.on('SIGINT', quit); process.on('SIGTERM', quit); process.on('SIGHUP', quit);
process.on('unhandledRejection', e => console.error('Unhandled:', e?.stack || e));
process.on('uncaughtException', e => { console.error('Error:', e?.stack || e); if (e.code === 'EADDRINUSE') process.exit(1); });

(async () => {
  await bridge.listen();
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `The launcher is already open: http://localhost:${PORT}` : e.message); process.exit(1); });
  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://localhost:${PORT}`; console.log(`\n  AI Civilization v4\n  Dashboard: ${url}\n  Keep this window open. Ctrl+C saves and stops everything.\n`);
    for (const f of fixed) note('data/config.json: ' + f);
    if (!process.argv.includes('--no-browser')) exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`, () => {});
    if (config.voices) voices.start(); if (config.phone) phone.start().catch(e => note('Phone: ' + e.message));
    if (process.argv.includes('--start')) start();
  });
})();
