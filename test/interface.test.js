const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), vm = require('vm');
const { EventEmitter } = require('events');
process.env.AICIV_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-ui-'));
const { DATA, config } = require('../app/config'), { Phone } = require('../app/phone');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'app', f), 'utf8'), PAGES = ['dashboard.html', 'phone.html'];
const freePort = () => new Promise(res => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => res(port)); }); });

/** A phone view on its own port, with helpers that behave like the page does. */
async function open(t, over = {}) {
  config.phonePort = await freePort(); config.phoneAnywhere = false; const acts = [];
  const p = new Phone({ live: () => ({ ok: 1 }), map: async () => null, clip: () => null, act: (a, b) => { acts.push([a, b]); }, log: () => {}, ...over }); await p.start(); t.after(() => { config.phoneAnywhere = false; p.stop(); });
  const at = `http://127.0.0.1:${config.phonePort}`, post = (u, body, head = {}) => fetch(at + u, { method: 'POST', headers: { origin: at, 'content-type': 'application/json', ...head }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const pair = key => post('/pair', { key }), cookie = async () => (await pair(p.key)).headers.get('set-cookie').split(';')[0]; return { p, at, post, pair, cookie, acts };
}

for (const f of PAGES) {
  test(`${f} never turns text into HTML and loads nothing from elsewhere`, () => {
    const s = read(f); assert.doesNotMatch(s, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|setHTML|\beval\(|new Function/); assert.doesNotMatch(s, /(?:src|href)\s*=\s*["'](?:https?:)?\/\/|@import|url\(/i);
  });
  test(`${f} has a working script, and every id it uses exists once`, () => {
    const s = read(f), code = s.match(/<script>([\s\S]*)<\/script>/)[1], ids = [...s.split('<script>')[0].matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]); new vm.Script(code); assert.equal(new Set(ids).size, ids.length, 'ids are unique');
    for (const [, id] of code.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.includes(id) || code.includes(`.id = '${id}'`), id);
  });
}
test('a flood of wrong keys never locks out the right one', async t => {
  const { p, pair } = await open(t); const seen = []; for (let i = 0; i < 15; i++) seen.push((await pair('wrong')).status);
  assert.deepEqual(seen.slice(0, 10), Array(10).fill(401)); assert.deepEqual(seen.slice(10), Array(5).fill(429)); assert.equal((await pair(p.key)).status, 200);
});
test('nothing but the page itself is served without the key', async t => {
  const { at, post, acts, cookie } = await open(t); assert.equal((await fetch(at + '/')).status, 200);
  for (const u of ['/live', '/map', '/voice/1', '/anything']) assert.equal((await fetch(at + u)).status, 401, u); assert.equal((await post('/do', { action: 'fate', kind: 'raid' })).status, 401); assert.equal(acts.length, 0);
  assert.equal((await fetch(at + '/live', { headers: { cookie: await cookie() } })).status, 200);
});
test('the phone cannot change settings, stop the town or be used by another website', async t => {
  const { post, cookie, acts } = await open(t), c = { cookie: await cookie() };
  for (const action of ['stop', 'start', 'config', 'phone', 'voices', 'council', 'constructor']) assert.equal((await post('/do', { action }, c)).status, 403, action);
  for (const origin of ['http://evil.example', 'null']) assert.equal((await post('/do', { action: 'election' }, { ...c, origin })).status, 403, origin); assert.equal(acts.length, 0);
});
test('a new code locks out old phones at once, and the key survives a restart', async t => {
  const { p, at, cookie } = await open(t), old = await cookie(), live = c => fetch(at + '/live', { headers: { cookie: c } }).then(r => r.status);
  assert.equal(await live(old), 200); const k = p.newKey(); assert.equal(await live(old), 401); assert.equal(await live('aiciv=' + k), 200); assert.equal(new Phone({}).key, k); assert.equal(fs.readFileSync(path.join(DATA, 'phone-key'), 'utf8'), k);
});
test('a key file that cannot be read is an error, not a new key', t => {
  const real = fs.readFileSync; t.after(() => { fs.readFileSync = real; }); const k = new Phone({}).key; fs.readFileSync = (f, ...a) => { if (String(f).endsWith('phone-key')) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real(f, ...a); };
  assert.throws(() => new Phone({}).key, /could not be read/); fs.readFileSync = real; assert.equal(new Phone({}).key, k);
});
test('odd requests get a short answer and the server carries on', async t => {
  const { at, post, cookie } = await open(t); for (const b of ['null', '5', '"x"', '[]']) assert.equal((await post('/pair', b)).status, 401, b); assert.equal((await post('/pair', '{bad')).status, 400); assert.equal((await fetch(at + '//')).status, 404);
  assert.equal((await post('/pair', { key: 'x'.repeat(9000) }).catch(() => ({ status: 413 }))).status, 413); assert.equal((await fetch(at + '/live', { headers: { cookie: await cookie() } })).status, 200);
});
test('pressing buttons non-stop is slowed down, per visitor', async t => {
  const { post, cookie, acts } = await open(t), c = await cookie(), go = ip => post('/do', { action: 'fate', kind: 'storm' }, { cookie: c, 'cf-connecting-ip': ip }).then(r => r.status);
  for (let i = 0; i < 30; i++) assert.equal(await go('1.1.1.1'), 200); assert.equal(await go('1.1.1.1'), 429); assert.equal(await go('2.2.2.2'), 200); assert.equal(acts.length, 31);
});
test('opening twice at once works, and so does closing and opening again', async t => { const { p, at } = await open(t); p.stop(); await Promise.all([p.start(), p.start()]); assert.equal((await fetch(at + '/')).status, 200); p.stop(); await p.start(); assert.equal((await fetch(at + '/')).status, 200); });
test('a busy port is explained in plain words', async t => { await open(t); const b = new Phone({ log: () => {} }); await assert.rejects(b.start(), /Another program is using port/); });

test('the tunnel comes back by itself after it fails to start, closes, or cannot be downloaded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); const { p } = await open(t), kids = [], turn = () => new Promise(f => setImmediate(() => setImmediate(f)));
  let downloads = 0; p.program = async () => { if (!downloads++) throw new Error('fetch failed'); return 'cloudflared'; };
  p.spawn = () => { const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() { this.killed = true; } }); kids.push(c); return c; };
  config.phoneAnywhere = true; await p.start(); await turn(); assert.match(p.problem, /could not be reached.*15 seconds/); await p.start(); await turn(); assert.equal(downloads, 1, 'asking again does not hurry it');
  t.mock.timers.tick(15000); await turn(); assert.equal(kids.length, 1); kids[0].emit('error', new Error('spawn ENOENT')); assert.equal(p.child, null); assert.match(p.problem, /30 seconds/);
  t.mock.timers.tick(30000); await turn(); assert.equal(kids.length, 2); kids[1].stderr.emit('data', 'https://a-b.trycloudflare.com'); assert.equal(p.url, null); kids[1].stderr.emit('data', 'Registered tunnel connection'); assert.equal(p.url, 'https://a-b.trycloudflare.com'); assert.equal(p.problem, '');
  assert.equal((await p.links())[0].label, 'From anywhere'); kids[1].emit('exit', 1); assert.equal(p.url, null); assert.match(p.problem, /closed.*15 seconds/);
  t.mock.timers.tick(15000); await turn(); assert.equal(kids.length, 3); config.phoneAnywhere = false; await p.start(); assert.ok(kids[2].killed); kids[2].emit('exit', 0); t.mock.timers.tick(600000); await turn(); assert.equal(kids.length, 3, 'turned off means off'); assert.equal(p.problem, '');
});
test('a damaged tunnel program is removed so it can be downloaded again', async t => {
  const { p } = await open(t), bin = path.join(DATA, 'cloudflared-test'); fs.writeFileSync(bin, 'half'); p.program = async () => bin; p.spawn = () => { throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' }); };
  config.phoneAnywhere = true; await p.tunnel(); assert.ok(!fs.existsSync(bin)); assert.ok(p.retry); assert.match(p.problem, /Trying again/);
});
test('an address Cloudflare has forgotten is replaced, but a lost internet connection is left alone', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] }); const { p } = await open(t), c = { killed: 0, kill() { this.killed++; } }, real = globalThis.fetch, turn = () => new Promise(f => setImmediate(f)); t.after(() => { globalThis.fetch = real; clearInterval(p.watch); p.child = null; });
  let answer = async () => { throw new Error('offline'); }; globalThis.fetch = () => answer(); p.child = c; p.url = 'https://x.trycloudflare.com'; p.guard(c);
  const minutes = async n => { while (n--) { t.mock.timers.tick(60000); await turn(); } }; await minutes(5); assert.equal(c.killed, 0); answer = async () => ({ status: 530 }); await minutes(2); assert.equal(c.killed, 0); await minutes(1); assert.equal(c.killed, 1);
});
