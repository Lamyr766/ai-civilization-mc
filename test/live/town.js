// npm run test:live
// Boots the real app and a real Paper server in a folder of their own, with a stand-in for the AI and one test player,
// then checks that the town lives, keeps its memory over a restart, and saves itself when the launcher is killed.
// Needs Java 21 (JAVA_HOME or on the PATH) and, the first time, the internet: Paper fetches Minecraft from Mojang.
// Takes about 6 minutes. Exit code 0 means every check passed.
//   --minutes 2     how long to watch the town in the first run
//   --port 26100    first of three free ports to use: game, dashboard, AI
//   --dir <folder>  where to work, emptied first. Without it a temporary folder is used, and removed if all went well
if (process.env.NODE_TEST_CONTEXT) process.exit(0); // a bare "node --test" finds every file in test/; this one only runs when asked
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), { spawn } = require('child_process');
const opt = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; }, wait = ms => new Promise(f => setTimeout(f, ms));
const repo = path.join(__dirname, '..', '..'), minutes = Number(opt('minutes', 2)), game = Number(opt('port', 26100)), dash = game + 1, ai = game + 2;
const own = opt('dir'), dir = own ? path.resolve(own) : fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-live-')), data = path.join(dir, 'data'), srv = path.join(dir, 'server'), logFile = path.join(dir, 'app.log');
if (own) { if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(logFile)) { console.error(`${dir} is not empty and not from an earlier live test, so it is left alone.`); process.exit(2); } fs.rmSync(dir, { recursive: true, force: true }); }
fs.mkdirSync(data, { recursive: true }); const log = fs.createWriteStream(logFile);
fs.cpSync(path.join(repo, 'server'), srv, { recursive: true, filter: f => !/^(world\w*|logs|launcher\.pid)([\\/]|$)/.test(path.relative(path.join(repo, 'server'), f)) });
// server.properties keeps its usual port on purpose: gamePort alone must be enough.
fs.writeFileSync(path.join(data, 'config.json'), JSON.stringify({ aiUrl: `http://127.0.0.1:${ai}`, model: 'stub', gamePort: game, dashboardPort: dash }));

const failed = []; let app = null, java = 0;
const check = (ok, what, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail !== '' ? ': ' + detail : ''}`); if (!ok) failed.push(what); return ok; };
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await wait(250)) { const v = await f(); if (v) return v; } return null; };
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
const saved = f => { try { return JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')); } catch { return null; } };

// ---- the AI: answers every question with something that fits ----
let asked = 0;
const fake = (s, k = '') => s.type === 'object' ? Object.fromEntries(Object.entries(s.properties).map(([n, v]) => [n, fake(v, n)])) : s.type === 'array' ? [fake(s.items)] : s.type === 'integer' ? s.minimum + Math.floor(Math.random() * (s.maximum - s.minimum + 1)) : s.enum ? s.enum[Math.floor(Math.random() * s.enum.length)] : `This is a test ${k} line ${asked}.`;
const stub = http.createServer(async (q, r) => {
  let b = ''; for await (const d of q) b += d;
  if (q.url === '/api/tags') return r.end(JSON.stringify({ models: [{ name: 'stub:latest' }] }));
  const { format } = JSON.parse(b || '{}'); if (!format) return r.end('{}');
  asked++; await wait(300); r.end(JSON.stringify({ message: { content: JSON.stringify(fake(format)) } }));
});

// ---- the launcher, watched through its own dashboard ----
function launch() {
  const me = { state: null, problems: [], slow: 20, exit: null }, head = { host: `127.0.0.1:${dash}` };
  app = spawn(process.execPath, ['app/main.js', '--no-browser', '--start'], { cwd: repo, env: { ...process.env, AICIV_DATA: data, AICIV_SERVER: srv }, windowsHide: true });
  me.exit = new Promise(f => app.on('exit', f)); me.app = app; app.on('exit', c => { me.code = c; });
  for (const o of [app.stdout, app.stderr]) o.on('data', d => { log.write(d); for (const l of String(d).split('\n')) if (/^(Error|Unhandled|TypeError|ReferenceError):/.test(l)) me.problems.push(l.trim()); });
  const watch = () => http.get({ host: '127.0.0.1', port: dash, path: '/events', headers: head }, r => {
    let buf = ''; r.setEncoding('utf8'); r.on('error', () => {});
    r.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) {
      const m = buf.slice(0, i), type = m.match(/^event: (\w+)/)?.[1], v = JSON.parse(m.slice(m.indexOf('data: ') + 6)); buf = buf.slice(i + 2);
      if (type === 'state') { me.state = v; if (v.phase === 'running' && typeof v.tps === 'number') me.slow = Math.min(me.slow, v.tps); } else if (type === 'console') log.write('[mc] ' + v + '\n'); else if (type === 'feed') log.write(`[feed] ${v.who || ''}: ${v.text}\n`);
    } });
  }).on('error', () => { if (me.code === undefined) setTimeout(watch, 500); });
  watch();
  me.press = what => new Promise((res, rej) => { const q = http.request({ host: '127.0.0.1', port: dash, path: '/api/' + what, method: 'POST', headers: { ...head, origin: 'http://' + head.host, 'content-type': 'application/json' } }, r => { r.resume(); r.on('end', res); }); q.on('error', rej); q.end('{}'); });
  me.running = async ms => { const ok = await until(() => me.state?.phase === 'running' || me.state?.phase === 'failed' || me.code !== undefined, ms) && me.state?.phase === 'running'; java = Number(fs.existsSync(path.join(srv, 'launcher.pid')) && fs.readFileSync(path.join(srv, 'launcher.pid'), 'utf8')) || java; return check(ok, 'the town wakes up', `${me.state?.phase} ${me.state?.error || ''}`); };
  me.stop = async () => { await me.press('stop'); check(await until(() => me.state.phase === 'stopped', 130000), 'the server stops cleanly', `${me.state.phase} ${me.state.error}`); check(!alive(java), 'Java has closed'); me.app.kill(); await me.exit; };
  return me;
}
/** A real player joins, and leaves again when `visit` is done. */
async function player(visit) {
  const heard = [], p = require('mineflayer').createBot({ host: '127.0.0.1', port: game, username: 'TestPlayer', version: '1.21.1', auth: 'offline', hideErrors: true }); let here = false;
  p.on('error', e => heard.push(e.message)); p.on('kicked', r => heard.push('kicked ' + JSON.stringify(r))); p.on('message', m => { heard.push(m.toString()); log.write('[player] ' + m + '\n'); }); p.once('spawn', () => { here = true; });
  if (check(await until(() => here, 60000), 'a player can join', heard.join(' | '))) await visit(p, heard); p.quit();
}

async function main() {
  await new Promise((res, rej) => stub.on('error', rej).listen(ai, '127.0.0.1', res));

  console.log('\nFirst start, new world'); let a = launch(); if (!await a.running(600000)) return;
  const seen = Date.now(); check(await until(() => a.state.other, 240000), 'the second town wakes up');
  const all = () => [...a.state.citizens, ...(a.state.other?.citizens || [])]; check(await until(() => all().length === 15 && all().every(c => c.online), 180000), 'all 15 citizens join', all().filter(c => !c.online).map(c => c.name).join(', ') + ' missing');
  await player(async (p, heard) => {
    await wait(5000); for (const [say, want] of [['/town', /Treasury \d+ gold/], ['/citizens', /PixelPete/], ['/jobs', /gold/i], ['/me', /gold/i], ['/realm', /Ravenhold/]]) { const n = heard.length; p.chat(say); check(await until(() => heard.slice(n).some(x => want.test(x)), 10000), `${say} answers`, heard.slice(n).join(' | ').slice(0, 200) || 'nothing'); }
    check(await until(() => a.state.players.some(x => x.name === 'TestPlayer'), 10000), 'the dashboard shows the player');
  });
  await wait(Math.max(0, seen + minutes * 60000 - Date.now()));
  check(a.state.phase === 'running', 'the town is still awake', `${a.state.phase} ${a.state.error}`); check(asked > 0, 'citizens think with the AI'); check(a.state.projects.some(p => p.done), 'something is built'); console.log(`     slowest moment: ${a.slow} ticks a second, ${asked} questions to the AI`);
  await a.stop(); check(!a.problems.length, 'no errors in the launcher', a.problems.slice(0, 5).join(' | '));
  const town = saved('town.json'), rival = saved('rival.json'); check(town?.center && rival?.center, 'both towns are saved'); check(town?.people.testplayer, 'the player is remembered');

  console.log('\nSecond start, same world'); a = launch(); if (!await a.running(300000)) return;
  check(a.state.center.x === town.center.x && a.state.center.z === town.center.z && a.state.day >= town.day, 'the same town carries on'); check(a.state.projects.length >= town.projects.length, 'its buildings are still there');
  check(!fs.readdirSync(data).some(f => /-old-/.test(f)), 'no town was archived by mistake'); check(await until(() => a.state.citizens.every(c => c.online), 120000), 'the citizens come back');

  console.log('\nThe launcher is killed'); a.app.kill('SIGKILL'); await a.exit; await wait(2000); check(alive(java), 'the server is not killed with it');
  const closed = await until(() => !alive(java), 150000); check(closed, 'the server closes by itself'); const last = path.join(srv, 'logs', 'latest.log'); check(closed && /All dimensions are saved|All chunks are saved/.test(fs.readFileSync(last, 'utf8')), 'the world was saved');

  console.log('\nThird start, after the crash'); a = launch(); if (!await a.running(300000)) return; check(a.state.center.x === town.center.x && a.state.center.z === town.center.z, 'the same town carries on'); await a.stop();
}

const limit = setTimeout(() => { check(false, 'finished in time'); end(); }, 25 * 60000);
let ending = false;
async function end() {
  if (ending) return; ending = true; clearTimeout(limit); if (app?.exitCode === null && app.signalCode === null) app.kill('SIGKILL'); if (java && alive(java)) { try { process.kill(java, 'SIGKILL'); } catch { /* closed just now */ } }
  await wait(1000); if (failed.length) console.log(`\n${failed.length} failed: ${failed.join('; ')}\nLog: ${logFile}\n${fs.readFileSync(logFile, 'utf8').split('\n').slice(-60).join('\n')}`); else { console.log('\nEverything passed.'); if (!own) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
  process.exit(failed.length ? 1 : 0);
}
process.on('SIGINT', () => { failed.push('interrupted'); end(); });
main().catch(e => check(false, 'the test itself ran', e.stack)).then(end);
