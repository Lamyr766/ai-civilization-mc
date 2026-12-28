// Entry point: runs the Minecraft server, the town and the dashboard from one window.
const http = require('http'), fs = require('fs'), path = require('path'), { spawn, exec } = require('child_process');
if (Number(process.versions.node.split('.')[0]) < 22) { console.error('Node.js 22 or newer is needed. Get it from https://nodejs.org'); process.exit(1); }
const { SERVER, config, update } = require('./config');
const { Bridge } = require('./bridge'), { Town, LAWS } = require('./town'), { Society } = require('./society'), { Crew } = require('./citizen');
const { CITIZENS } = require('./people'), BP = require('./blueprints'), L = require('./llm'), S = require('./setup');

const bridge = new Bridge(), town = new Town(bridge);
let crew = new Crew(town, CITIZENS); const society = new Society(town, crew); crew.society = society;
let phase = 'stopped', error = '', aiNote = '', child = null, closing = false;
const consoleLog = [], clients = new Set();
const send = (type, data) => { const m = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`; for (const c of clients) c.write(m); };
function log(line) { consoleLog.push(line); if (consoleLog.length > 300) consoleLog.shift(); send('console', line); }
const note = m => { log('» ' + m); console.log(m); };
function setPhase(p, e = '') { phase = p; error = e; if (e) note(e); send('state', snapshot()); }

// ---- running the server ----
async function start() {
  if (!['stopped', 'failed'].includes(phase)) return;
  try {
    setPhase('java'); let java = await S.findJava();
    if (!java) { await S.installJava(note); java = await S.findJava(); if (!java) throw new Error('Java 21 could not be set up. Install it from https://adoptium.net'); }
    aiNote = ''; setPhase('ai');
    try { await S.ensureAI(note); L.reset(); } catch (e) { aiNote = e.message; note(`${e.message} The citizens will live by instinct until the AI is back.`); }
    if (phase !== 'ai') return; // stopped meanwhile
    setPhase('server');
    if (!/eula=true/.test(fs.existsSync(path.join(SERVER, 'eula.txt')) ? fs.readFileSync(path.join(SERVER, 'eula.txt'), 'utf8') : '')) throw new Error('Accept the Minecraft EULA by setting eula=true in server/eula.txt (https://aka.ms/MinecraftEULA).');
    const mem = config.serverMemoryGB;
    const p = child = spawn(java.path, [`-Xms1G`, `-Xmx${mem}G`, '-XX:+UseG1GC', '-XX:MaxGCPauseMillis=100', '-Dfile.encoding=UTF-8', '-jar', 'paper.jar', '--nogui'], { cwd: SERVER, windowsHide: true, env: { ...process.env, AICIV_PORT: String(bridge.port), AICIV_TOKEN: bridge.token } });
    const out = d => d.toString().split(/\r?\n/).filter(Boolean).forEach(l => { log(l); if (/FAILED TO BIND/.test(l)) error = 'Port 25565 is already in use. Close the other Minecraft server first.'; });
    p.stdout.on('data', out); p.stderr.on('data', out);
    p.on('error', e => { if (child === p) child = null; setPhase('failed', 'Could not start Java: ' + e.message); });
    p.on('exit', code => { if (child !== p) return; child = null; crew.stop(); town.ready = false; town.save(true); setPhase(phase === 'stopping' ? 'stopped' : 'failed', phase === 'stopping' ? '' : error || `The server stopped by itself (code ${code}). See the console below.`); });
  } catch (e) { setPhase('failed', e.message); }
}
function stop() {
  return new Promise(res => {
    if (!child) { if (phase !== 'stopped') setPhase('stopped'); return res(); }
    const p = child; setPhase('stopping'); crew.stop(); town.ready = false; town.save(true);
    const t = setTimeout(() => p.kill('SIGKILL'), 40000); p.once('exit', () => { clearTimeout(t); res(); });
    setTimeout(() => { try { p.stdin.write('stop\n'); } catch { p.kill(); } }, 800);
  });
}
bridge.on('ready', async m => {
  try { setPhase('founding'); await town.begin(m.world); town.fillJobs(); setPhase('running'); note('The town is awake.'); crew.start(); }
  catch (e) { console.error(e); setPhase('server', 'The town could not wake up: ' + e.message); }
});
bridge.on('down', () => { crew.stop(); town.ready = false; });

// ---- heartbeat ----
let beat = 0;
setInterval(async () => {
  if (!town.ready) return;
  try {
    town.clock(await bridge.op('status')); town.releaseDue();
    const e = town.state.election; if (e && Date.now() > e.ends) society.closeElection();
    if (++beat % 2 === 0) society.sidebars();
    if (!town.active && !town.planning) town.nextProject().catch(e => console.error('project', e.message));
    send('state', snapshot());
  } catch { /* the server is busy or closing */ }
}, 2000);
town.on('feed', e => send('feed', e));

function snapshot() {
  const s = town.state, a = town.active;
  return {
    phase, error, aiNote, config, ai: { ...L.status(), model: config.model }, time: town.time, night: town.night, storm: town.storm, tps: town.tps, raid: Date.now() < town.raidUntil,
    day: s.day, governor: s.governor, treasury: s.treasury, tax: s.tax, stock: s.stock, decree: s.decree, laws: s.laws.map(l => ({ id: l, text: LAWS[l] })), center: s.center, radius: BP.TOWN_RADIUS,
    projects: s.projects.map(p => ({ name: town.label(p), type: p.type, x: p.x, z: p.z, done: p.done, pct: Math.floor(p.placed / BP.blueprint(p.type, town.color(p)).length * 100), repairs: p.repairs.length })), active: a ? town.label(a) : null, short: town.short,
    citizens: crew.all.map(c => { const p = town.person(c.name), q = c.bot?.entity?.position; return { name: c.name, role: c.role, color: c.color, online: c.online, doing: c.doing, why: c.why, gold: p.gold, rep: Math.round(p.rep), crimes: p.crimes, given: p.given, health: c.bot?.health, x: q && Math.round(q.x), z: q && Math.round(q.z), beliefs: town.mind(c.name).beliefs, memories: town.mind(c.name).events.slice(-6).map(e => e.text) }; }),
    players: [...town.online.values()].map(p => ({ ...p, gold: town.person(p.name).gold, rep: Math.round(town.person(p.name).rep), jailed: town.person(p.name).jailUntil > Date.now() })),
    rel: s.rel, election: s.election && { ends: s.election.ends, tally: town.tally() }, trial: society.trial && { name: society.trial.name, what: society.trial.what }, jobs: s.jobs.map(({ item, count, reward, by }) => ({ item, count, reward, by })),
  };
}

// ---- dashboard ----
const PORT = config.dashboardPort, HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const FATES = { raid: 'Raiders are at the edge of town!', storm: 'A storm rolls in over the town.', clear: 'The sky clears.', festival: 'A festival breaks out in the plaza!' };
const ACTIONS = {
  start: () => { start(); }, stop: () => { stop(); },
  config: b => { const was = config.internetMode; update(b); if (b.model || b.provider || b.aiUrl) { L.reset(); aiNote = ''; if (town.ready) S.ensureAI(note).then(() => { L.reset(); }).catch(e => { aiNote = e.message; }); } if (was !== config.internetMode && town.ready) note('Login setting changes when the server restarts.'); },
  models: async () => ({ models: await S.aiModels().catch(() => []) }),
  election: () => { if (!town.ready) throw new Error('Start the town first.'); if (!society.startElection()) throw new Error('An election is already running.'); },
  council: () => { if (!town.ready) throw new Error('Start the town first.'); if (town.humanGovernor) throw new Error('A player is Governor, so they decide.'); society.council(); },
  fate: async b => { if (!Object.hasOwn(FATES, b.kind)) throw new Error('Unknown event'); await bridge.op('event', { kind: b.kind }); if (b.kind === 'raid') { town.raidUntil = Date.now() + 90000; crew.all.forEach(c => { if (c.doing !== 'in jail') { c.interrupt = true; try { c.bot?.pathfinder.setGoal(null); } catch { /* idle */ } } }); } if (b.kind === 'festival') for (const x of CITIZENS) for (const y of CITIZENS) if (x.name < y.name) town.relate(x.name, y.name, 1); town.news(FATES[b.kind], 7); },
  speak: b => { const text = L.clean(String(b.text || ''), 200); if (!text) throw new Error('Write something first.'); if (!town.ready) throw new Error('Start the town first.'); const c = b.to && crew.get(b.to); if (c) { town.feed('chat', `(to ${c.name}) ${text}`, 'A voice from above'); return void society.reply(c, 'A voice from above', text); } town.news(`A voice from above: ${text}`, 7); },
};
const server = http.createServer(async (req, res) => {
  // Only this PC's own dashboard page may talk to us: checks Host (DNS rebinding) and Origin (other websites).
  if (!HOSTS.has(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET') {
      if (url.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'" }); return res.end(fs.readFileSync(path.join(__dirname, 'dashboard.html'))); }
      if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
      if (url.pathname === '/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }); res.write(`event: hello\ndata: ${JSON.stringify({ log: town.state.log.slice(-200), console: consoleLog.slice(-200), gazette: town.state.gazette, allLaws: LAWS })}\n\nevent: state\ndata: ${JSON.stringify(snapshot())}\n\n`); clients.add(res); req.on('close', () => clients.delete(res)); return; }
      if (url.pathname === '/map') { if (!town.ready) return json(res, 200, null); const c = town.state.center, z = Math.max(0, Math.min(7, Number(url.searchParams.get('strip')) | 0)); return json(res, 200, { strip: z, rgb: await bridge.op('map', { x: c.x - 96, z: c.z - 96 + z * 24, w: 192, h: 24 }) }); }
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

async function quit() { if (closing) return; closing = true; note('Saving and closing...'); await stop(); town.save(true); S.stopAI(); process.exit(0); }
process.on('SIGINT', quit); process.on('SIGTERM', quit); process.on('SIGHUP', quit);
process.on('unhandledRejection', e => console.error('Unhandled:', e?.stack || e));
process.on('uncaughtException', e => { console.error('Error:', e?.stack || e); if (e.code === 'EADDRINUSE') process.exit(1); });

(async () => {
  await bridge.listen();
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `The launcher is already open: http://localhost:${PORT}` : e.message); process.exit(1); });
  server.listen(PORT, '127.0.0.1', () => {
    const url = `http://localhost:${PORT}`; console.log(`\n  AI Civilization v3\n  Dashboard: ${url}\n  Keep this window open. Ctrl+C saves and stops everything.\n`);
    if (!process.argv.includes('--no-browser')) exec(process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open ${url}` : `xdg-open ${url}`, () => {});
    if (process.argv.includes('--start')) start();
  });
})();
