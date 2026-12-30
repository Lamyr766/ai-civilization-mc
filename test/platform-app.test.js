// Runs the real app with stand-ins for Java and Ollama (test/live/fake.js): starting, stopping, crashing, coming back.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), net = require('net'), { spawn } = require('child_process');
const APP = path.join(__dirname, '..', 'app', 'main.js'), wait = ms => new Promise(f => setTimeout(f, ms));
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const until = async (what, f, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(40)) { const v = await f(); if (v) return v; } throw new Error('Waited too long for: ' + what); };

/** One launcher in its own folder. */
async function launcher(t, fake = {}, config = {}, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-app-'))) {
  const data = path.join(dir, 'data'), srv = path.join(dir, 'server'), log = path.join(dir, 'log'), port = await freePort(), gamePort = await freePort(); let pulls = 0, gone = 0, models = config.model === 'missing' ? [] : ['stub'];
  fs.mkdirSync(data, { recursive: true }); fs.mkdirSync(srv, { recursive: true }); fs.writeFileSync(path.join(srv, 'eula.txt'), 'eula=true'); fs.appendFileSync(log, '');
  const ai = http.createServer((q, r) => { if (q.url === '/api/tags') return r.end(JSON.stringify({ models: models.map(name => ({ name })) })); if (q.url === '/api/pull') { pulls++; r.write('{"status":"pulling","total":100,"completed":5}\n'); r.on('close', () => gone++); return; } r.end('{}'); });
  await new Promise(f => ai.listen(0, '127.0.0.1', f));
  fs.writeFileSync(path.join(data, 'config.json'), typeof config === 'string' ? config : JSON.stringify({ aiUrl: `http://127.0.0.1:${ai.address().port}`, model: 'stub', dashboardPort: port, gamePort, rival: false, citizens: 1, ...config }));
  const app = spawn(process.execPath, ['--require', path.join(__dirname, 'live', 'fake.js'), APP, '--no-browser'], { env: { ...process.env, AICIV_DATA: data, AICIV_SERVER: srv, FAKE: JSON.stringify({ log, ...fake }) } });
  const me = { dir, data, srv, app, port, gamePort, ai, out: '', phases: [], state: null, told: () => fs.readFileSync(log, 'utf8'), get pulls() { return pulls; }, get gone() { return gone; }, exit: new Promise(f => app.on('exit', f)) };
  app.stdout.on('data', d => { me.out += d; }); app.stderr.on('data', d => { me.out += d; });
  me.press = (what, body = {}) => new Promise((res, rej) => { const q = http.request({ host: '127.0.0.1', port, path: '/api/' + what, method: 'POST', headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, r => { r.resume(); r.on('end', () => res(r.statusCode)); }); q.on('error', rej); q.end(JSON.stringify(body)); });
  me.phase = (p, ms) => until(`phase ${p}, but it is ${me.state?.phase} (${me.state?.error})\n${me.out}`, () => me.state?.phase === p, ms);
  t.after(async () => { app.kill('SIGKILL'); await me.exit; ai.closeAllConnections(); ai.close(); for (const [, pid] of me.told().matchAll(/^launch (\d+)/gm)) try { process.kill(Number(pid), 'SIGKILL'); } catch { /* already closed */ } });
  await until('the dashboard\n' + me.out, () => /Dashboard:/.test(me.out));
  http.get({ host: '127.0.0.1', port, path: '/events' }, r => { let buf = ''; r.setEncoding('utf8'); r.on('error', () => {}); r.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n\n')) >= 0) { const m = buf.slice(0, i); buf = buf.slice(i + 2); if (m.startsWith('event: state')) { me.state = JSON.parse(m.slice(m.indexOf('data: ') + 6)); if (me.phases.at(-1) !== me.state.phase) me.phases.push(me.state.phase); } } }); }).on('error', () => {});
  await until('the first state', () => me.state); return me;
}

test('starts, uses the chosen game port, and saves on stop', async t => {
  const a = await launcher(t); await a.press('start'); await a.phase('running');
  assert.match(a.told(), new RegExp(`--port ${a.gamePort}\\b`)); await a.press('stop'); await a.press('stop'); await a.phase('stopped');
  assert.match(a.told(), /saved stop/); assert.equal(JSON.parse(fs.readFileSync(path.join(a.data, 'town.json'))).worldId, 'w1'); assert.equal(a.state.error, '');
});
test('a busy port is reported with its own number', async t => { const a = await launcher(t, { busy: true }); await a.press('start'); await a.phase('failed'); assert.match(a.state.error, new RegExp(`Port ${a.gamePort} `)); });
test('stop while Java is being checked really stops', async t => { const a = await launcher(t, { javaMs: 800 }); await a.press('start'); await a.phase('java'); await a.press('stop'); await wait(2000); assert.equal(a.state.phase, 'stopped'); assert.doesNotMatch(a.told(), /launch/); });
test('stop, then start, during the model download starts one server', async t => {
  const a = await launcher(t, {}, { model: 'missing' }); await a.press('start'); await until('the download', () => a.pulls === 1);
  await a.press('stop'); await until('the download to be cancelled', () => a.gone === 1, 5000); await a.press('config', { model: 'stub:latest' }).catch(() => {});
  a.ai.removeAllListeners('request'); a.ai.on('request', (q, r) => r.end('{"models":[{"name":"stub:latest"}]}')); await a.press('start'); await a.phase('running'); await wait(500); assert.equal(a.told().match(/^launch/gm).length, 1);
});
test('stop while the town is being founded is not called a crash', async t => { const a = await launcher(t, { foundMs: 1500 }); await a.press('start'); await until('founding', () => /founding/.test(a.told())); await a.press('stop'); await until('the save', () => /saved/.test(a.told())); await wait(500); assert.equal(a.state.phase, 'stopped', a.state.error); });
test('stop while the server is booting is not called a crash', async t => { const a = await launcher(t, { bootMs: 700, saveMs: 1500 }); await a.press('start'); await a.phase('server'); await a.press('stop'); await until('the save', () => /saved/.test(a.told())); await wait(500); assert.equal(a.state.phase, 'stopped', a.state.error); });
test('a slow server is never asked twice at once', async t => { const a = await launcher(t, { statusMs: 5000 }); await a.press('start'); await a.phase('running'); await wait(9000); assert.doesNotMatch(a.told(), /together 2/); });
test('the server outlives a killed launcher, saves, and the next launcher waits for it', async t => {
  const a = await launcher(t, { saveMs: 2500 }); await a.press('start'); await a.phase('running'); a.app.kill('SIGKILL'); await a.exit;
  const b = await launcher(t, {}, {}, a.dir); await b.press('start'); await b.phase('running'); const said = b.told().split('\n').filter(l => /^(launch|saved)/.test(l)).map(l => l.split(' ').slice(0, 2).join(' ').replace(/\d+/, '#')); assert.deepEqual(said, ['launch #', 'saved lost', 'launch #']);
});
test('a dashboard page that stops reading is let go', async t => {
  const a = await launcher(t, { chatty: true }); const s = net.connect(a.port, '127.0.0.1', () => s.write(`GET /events HTTP/1.1\r\nHost: 127.0.0.1:${a.port}\r\n\r\n`)); let got = 0, over = false; s.on('error', () => {}); s.on('close', () => { over = true; }); await wait(300); s.pause();
  await a.press('start'); await a.phase('running'); await wait(5000); s.on('data', d => { got += d.length; }); s.resume(); await until('the connection to be closed', () => over, 1500).catch(() => {}); s.destroy(); assert.ok(over, `still open after ${Math.round(got / 1e6)} MB had piled up`);
});
test('Ollama is started at the address in the settings', async t => { const p = await freePort(), a = await launcher(t, {}, { aiUrl: `http://127.0.0.1:${p}` }); await a.press('start'); await a.phase('running', 40000); assert.match(a.told(), new RegExp(`ollama 127.0.0.1:${p}`)); assert.equal(a.state.aiNote, ''); });
test('typing mistakes in config.json do not keep the launcher from opening', async t => { const a = await launcher(t, {}, { citizens: 'many', serverMemoryGB: 'lots', townName: 7, gamePort: 99999, language: null }); await a.press('start'); await a.phase('running'); assert.equal(a.state.config.gamePort, 25565); assert.equal(a.state.citizens.length, 10); assert.match(a.told(), /-Xmx3G/); });
