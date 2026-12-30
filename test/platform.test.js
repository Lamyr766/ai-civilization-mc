// Settings, saves, downloads and the link to the server. No network needed.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), net = require('net'), crypto = require('crypto'), { execFileSync, spawn } = require('child_process');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-')); process.env.AICIV_DATA = tmp(); process.env.AICIV_SERVER = tmp();
const C = require('../app/config'), S = require('../app/setup'), { Bridge } = require('../app/bridge'), { Voices } = require('../app/voice');
const load = text => { const d = tmp(); if (text != null) fs.writeFileSync(path.join(d, 'config.json'), text); const o = JSON.parse(execFileSync(process.execPath, ['-e', 'const c=require(process.argv[1]);console.log(JSON.stringify({c:c.config,fixed:c.fixed}))', path.join(__dirname, '../app/config.js')], { env: { ...process.env, AICIV_DATA: d }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })); return { ...o, d }; };
const serve = async (t, f) => { const s = http.createServer(f); await new Promise(r => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); }); return `http://127.0.0.1:${s.address().port}`; };
const quiet = () => {};

test('settings that make sense are kept exactly, unknown ones too', () => {
  const mine = { ...load().c, citizens: 4, serverMemoryGB: 24, yearsPerDay: .5, language: 'Deutsch', townName: 'Neu-Ulm', aiUrl: 'http://192.168.1.5:1234', gamePort: 25570, rival: false, extra: 1 };
  const { c, fixed } = load(JSON.stringify(mine)); assert.deepEqual(c, mine); assert.deepEqual(fixed, []);
});
test('settings that make no sense go back to their default, and it is said', () => {
  const { c, fixed } = load(JSON.stringify({ citizens: 'ten', serverMemoryGB: '8', dashboardPort: 0, gamePort: 70000, rival: 'false', voices: 'maybe', provider: 'gpt', aiUrl: 'localhost:1234/v1/', model: '', language: 5 }));
  assert.deepEqual([c.citizens, c.serverMemoryGB, c.dashboardPort, c.gamePort, c.rival, c.voices, c.provider, c.aiUrl, c.model, c.language], [10, 8, 3737, 25565, false, false, 'ollama', 'http://localhost:1234', 'llama3.2', 'English']); assert.equal(fixed.length, 10);
});
test('a config saved by Notepad with a byte order mark still counts', () => assert.equal(load('\uFEFF{"citizens":3}').c.citizens, 3));
test('a config with a typing mistake is kept aside, not lost', () => { const text = '{"citizens":3,}', { c, d } = load(text); assert.equal(c.citizens, 10); assert.equal(fs.readFileSync(path.join(d, 'config.json.damaged'), 'utf8'), text); });
test('a save waits for a virus scanner to let go', { skip: process.platform !== 'win32' && 'only Windows locks files like this' }, async () => {
  const f = path.join(tmp(), 'x.json'); C.writeJSON(f, { a: 1 });
  const p = spawn('powershell', ['-NoProfile', '-Command', `$h=[IO.File]::Open('${f}','Open','Read','Read'); 'held'; Start-Sleep -Milliseconds 150; $h.Close()`]); await new Promise(r => p.stdout.once('data', r));
  C.writeJSON(f, { a: 2 }); assert.equal(C.readJSON(f).a, 2); await new Promise(r => p.on('exit', r));
});
test('the town is backed up once a day and seven days are kept', () => {
  const all = path.join(C.DATA, 'backups'); fs.writeFileSync(path.join(C.DATA, 'town.json'), '{"day":1}'); for (let i = 10; i < 20; i++) fs.mkdirSync(path.join(all, `2020-01-${i}`), { recursive: true });
  C.backup(); fs.writeFileSync(path.join(C.DATA, 'town.json'), '{"day":2}'); C.backup(); const kept = fs.readdirSync(all).sort(); assert.equal(kept.length, 7); assert.equal(kept[0], '2020-01-14'); assert.equal(fs.readFileSync(path.join(all, kept.at(-1), 'town.json'), 'utf8'), '{"day":1}');
});

test('a download is complete or not there at all', async t => {
  const body = crypto.randomBytes(300000), sha256 = crypto.createHash('sha256').update(body).digest('hex'), dir = tmp(), f = path.join(dir, 'x'); let hits = 0;
  const url = await serve(t, (q, r) => { hits++; if (q.url === '/404') { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Length': body.length }); if (q.url === '/ok' || (q.url === '/flaky' && hits > 1)) return r.end(body); r.write(body.subarray(0, 9000)); if (q.url !== '/silent') setTimeout(() => r.destroy(), 50); });
  await S.download(url + '/ok', f, quiet, { sha256 }); assert.ok(fs.readFileSync(f).equals(body)); fs.rmSync(f);
  await assert.rejects(S.download(url + '/ok', f, quiet, { sha256: '0'.repeat(64), tries: 1 }), /damaged/); await assert.rejects(S.download(url + '/cut', f, quiet, { tries: 1 }), /internet connection/);
  await assert.rejects(S.download(url + '/silent', f, quiet, { tries: 1, silence: 200 }), /no answer/); hits = 0; await assert.rejects(S.download(url + '/404', f, quiet), /404/); assert.equal(hits, 1);
  const stop = new AbortController(); setTimeout(() => stop.abort(), 100); await assert.rejects(S.download(url + '/silent', f, quiet, { signal: stop.signal }), { name: 'AbortError' }); assert.deepEqual(fs.readdirSync(dir), []);
  hits = 0; await S.download(url + '/flaky', f, quiet); assert.equal(hits, 2); assert.deepEqual(fs.readdirSync(dir), ['x']);
});
test('a model download that fails is never called ready', async t => {
  let answer; const url = await serve(t, (q, r) => { if (q.url === '/api/tags') return r.end('{"models":[]}'); r.end(answer); }); C.config.aiUrl = url; const said = [];
  answer = '{"status":"pulling"}\n{"error":"file does not exist"}'; await assert.rejects(S.ensureAI(m => said.push(m)), /file does not exist/);
  answer = '{"status":"pulling","total":10,"completed":5}\n'; await assert.rejects(S.ensureAI(m => said.push(m)), /cut off/); assert.ok(!said.includes('Model is ready.'));
  answer = '{"status":"success"}'; await S.ensureAI(m => said.push(m)); assert.ok(said.includes('Model is ready.'));
});
test('two requests for voices share one download, and a failed one leaves nothing', async t => {
  const v = new Voices(quiet), real = S.download; t.after(() => { S.download = real; }); let n = 0, dir = path.join(tmp(), 'voice'); Object.defineProperty(v, 'dir', { get: () => dir });
  S.download = async (u, f) => { n++; await new Promise(r => setTimeout(r, 50)); fs.writeFileSync(f, 'not an archive'); };
  const both = await Promise.allSettled([v.install(), v.install()]); assert.equal(n, 1); assert.ok(both.every(x => x.status === 'rejected')); assert.deepEqual(fs.readdirSync(path.dirname(dir)), []);
});
test('when the server connects again, old questions fail at once', async t => {
  const b = new Bridge(); await b.listen(); t.after(() => { b.sock?.destroy(); b.server.close(); }); let downs = 0; b.on('down', () => downs++);
  const join = () => new Promise(r => { const s = net.connect(b.port, '127.0.0.1', () => { s.write(JSON.stringify({ t: 'hello', token: b.token }) + '\n{"t":"hi"}\n'); }); s.on('error', quiet); b.once('hi', () => r(s)); });
  await join(); const asked = b.op('status', {}, 3000), two = join(); await assert.rejects(asked, /server went away/); const s = await two; assert.equal(downs, 1); assert.ok(b.up); s.destroy(); await new Promise(r => b.once('down', r)); assert.ok(!b.up);
});
test('strangers cannot use the link', async t => { const b = new Bridge(); await b.listen(); t.after(() => b.server.close()); const s = net.connect(b.port, '127.0.0.1', () => s.write('{"t":"hello","token":"guess"}\n')); s.on('error', quiet); await new Promise(r => s.on('close', r)); assert.ok(!b.up); });
