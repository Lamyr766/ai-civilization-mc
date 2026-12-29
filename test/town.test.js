const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AICIV_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-'));
const { Town, LAWS } = require('../app/town'), BP = require('../app/blueprints'), L = require('../app/llm'), { Society } = require('../app/society');
const { Family } = require('../app/family'), { Realm } = require('../app/realm'), { RIVAL_FOUNDERS } = require('../app/people');
const { EventEmitter } = require('events');
class FakeBridge extends EventEmitter { constructor() { super(); this.calls = []; } async op(op, a) { this.calls.push([op, a]); return op === 'prepare' ? 64 : op === 'take' ? { ok: true, have: 99 } : op === 'missing' ? [] : true; } do(op, a) { this.calls.push([op, a]); } }
const make = () => { const b = new FakeBridge(), t = new Town(b); t.state = t.fresh('w'); t.state.center = { x: 0, y: 64, z: 0 }; t.ready = true; t.state.projects.push({ type: 'jail', x: 0, y: 64, z: 0, placed: 1e6, done: true, repairs: [] }); const crew = { all: [], awake: () => [], near: () => [], get: () => null, sync() {} }, s = new Society(t, crew); crew.society = s; s.family = new Family(t, crew, s); s.line = async (c, p, f) => f; return { b, t, s, crew }; };
const pairUp = () => { const h = make(), rt = new Town(h.b, { id: 'rival', founders: RIVAL_FOUNDERS, name: 'Ravenhold' }); rt.state = rt.fresh('w'); rt.state.center = { x: 250, y: 64, z: 0 }; rt.ready = true; const crew = { all: [], awake: () => [], near: () => [], get: () => null, sync() {} }, society = new Society(rt, crew); return { ...h, rt, r: new Realm({ town: h.t, crew: h.crew, society: h.s }, { town: rt, crew, society }) }; };
const cmd = (s, player, cmd, args = '') => s.onCommand({ player, cmd, args });

test('buildings never overlap and stay on their plot', () => {
  const slots = [[0, 0], ...Object.values(BP.SLOTS), ...BP.HOMES].map(String); assert.equal(new Set(slots).size, slots.length);
  for (const t of Object.keys(BP.TYPES)) for (const [x, , z] of BP.blueprint(t, '#e53935')) assert.ok(Math.abs(x) <= 8 && Math.abs(z) <= 8, t);
  assert.equal(BP.ORDER.length, Object.keys(BP.SLOTS).length - 2 + BP.HOMES.length);
});
test('one vote each, and voting again moves the vote', () => {
  const { t } = make(); t.state.election = { candidates: ['FarmerFinn', 'Jay'], votes: {}, ends: 0 };
  for (let i = 0; i < 10; i++) t.vote('Jay', 'jay'); assert.equal(t.tally().Jay, 1);
  t.vote('Jay', 'FarmerFinn'); assert.deepEqual(t.tally(), { FarmerFinn: 1, Jay: 0 });
});
test('gold is never created by paying', () => {
  const { t } = make(); t.person('Jay'); const all = () => Object.values(t.state.people).reduce((a, p) => a + p.gold, 0), before = all();
  for (const n of [-5, 0, 1.5, NaN, Infinity, 1e9]) assert.ok(t.pay('Jay', 'FarmerFinn', n), String(n));
  assert.ok(t.pay('Jay', 'jay', 5)); assert.ok(t.pay('Jay', '__proto__', 5)); assert.equal(t.pay('Jay', 'FarmerFinn', 30), null); assert.equal(all(), before);
});
test('a job pays once even when delivered twice at the same moment', async () => {
  const { t, s } = make(); t.fillJobs(); const j = t.state.jobs[0]; await Promise.all([cmd(s, 'Jay', 'deliver', '1'), cmd(s, 'Jay', 'deliver', '1')]);
  assert.equal(t.person('Jay').gold, 100 + j.reward); assert.equal(t.state.jobs.length, 3);
});
test('a failed purchase is refunded', async () => { const { b, t, s } = make(); b.op = async () => { throw new Error('offline'); }; await cmd(s, 'Jay', 'buy', 'bread'); assert.equal(t.person('Jay').gold, 100); await cmd(s, 'Jay', 'buy', 'constructor'); assert.equal(t.person('Jay').gold, 100); });
test('only the Governor can use Governor commands', async () => {
  const { t, s } = make(); await cmd(s, 'Jay', 'tax', '30'); assert.equal(t.state.tax, 5);
  t.state.governor = 'Jay'; t.person('Jay'); await cmd(s, 'Jay', 'tax', '12'); assert.equal(t.state.tax, 12); await cmd(s, 'Jay', 'enact', 'quiet_nights'); assert.ok(t.state.laws.includes('quiet_nights'));
  t.jail('Jay', 5); await cmd(s, 'Jay', 'pardon', 'Jay'); assert.ok(t.person('Jay').jailUntil);
});
test('building stops when materials run out and never goes negative', async () => {
  const { t } = make(); const p = await t.plan('storehouse'); t.state.stock.wood = 10; let n = 0, w; while ((w = t.takeWork(3))) n += w.blocks.length; assert.equal(n, 10); assert.equal(t.state.stock.wood, 0); assert.equal(t.short, 'wood'); assert.equal(p.placed, 10);
});
test('prisoners are released when their time is up', () => { const { b, t } = make(); t.jail('Jay', 1); t.releaseDue(); assert.ok(t.person('Jay').jailUntil); t.person('Jay').jailUntil = Date.now() - 1; t.releaseDue(); assert.ok(!t.person('Jay').jailUntil); assert.ok(b.calls.some(c => c[0] === 'unjail')); });
test('AI answers are checked, clamped and cleaned', () => {
  const sch = L.obj({ say: L.str(20), n: L.int(-3, 3), a: L.pick('x', 'y') });
  assert.deepEqual(L.validate(L.parse('<think>hm {}</think> ok {"say":"\\"Hi §cthere*\\"","n":99,"a":"y"}'), sch), { say: 'Hi cthere', n: 3, a: 'y' });
  assert.throws(() => L.validate({ say: 'a', n: 1, a: 'rm -rf' }, sch)); assert.throws(() => L.parse('no json'));
});
test('important and relevant memories come back first', () => { const { t } = make(); t.remember('FarmerFinn', 'Jay burned the barn', 9); for (let i = 0; i < 100; i++) t.remember('FarmerFinn', 'pulled weed number ' + i, 1); assert.ok(t.recall('FarmerFinn', 'Jay barn', 3).some(x => x.includes('burned'))); assert.ok(t.mind('FarmerFinn').events.length <= 81); });
test('the town survives a damaged save', () => { const { t } = make(); t.state.treasury = 1234; t.save(true); t.save(true); fs.writeFileSync(t.file, '{"half'); assert.equal(new Town(new FakeBridge()).state.treasury, 1234); });
test('every law has a description players can read', () => { for (const l of Object.values(LAWS)) assert.ok(l.length > 5); });

test('two hundred days: people are born, trained and buried, and the town never dies out', async () => {
  const { t, s } = make(); let kids = 0, max = 0;
  for (let d = 0; d < 200; d++) {
    t.state.day++; await s.family.dawn(); const r = t.roster; max = Math.max(max, r.length);
    assert.ok(r.length >= 7 && r.length <= 14, `day ${d}: ${r.length}`); assert.equal(new Set(r.map(c => c.name.toLowerCase())).size, r.length);
    for (const c of r) { assert.match(c.name, /^\w{3,16}$/); assert.match(c.color, /^#[0-9a-f]{6}$/); assert.ok(t.known(c.name)); if (c.spouse) assert.equal(t.member(c.spouse)?.spouse, c.name); if (c.age >= 16) assert.ok(c.role !== 'Child' && Object.keys(c.work).length); }
    assert.ok(t.member(t.state.governor) || t.state.election, 'someone governs'); if (t.state.election) s.closeElection();
    const owners = t.state.projects.filter(p => p.type === 'home' && p.owner).map(p => p.owner); assert.equal(new Set(owners).size, owners.length);
    if (d < 15 && t.options().includes('home')) { const p = await t.plan('home'); p.done = true; p.placed = t.size(p); }
  }
  kids = t.state.ancestors.filter(a => a.parents).length; assert.ok(kids >= 3, 'later generations lived and died: ' + kids); assert.ok(!t.roster.some(c => c.name === 'PixelPete'));
  assert.ok(Object.keys(t.state.people).length === t.roster.length); assert.ok(Object.keys(t.state.rel).every(k => k.split('|').every(n => t.member(n))));
});
test('gold passes to heirs without being created', async () => { const { t, s } = make(); const sum = () => t.state.treasury + Object.values(t.state.people).reduce((a, p) => a + p.gold, 0), a = t.member('PixelPete'), b = t.member('RedstoneRita'); a.spouse = b.name; b.spouse = a.name; const k = s.family.born([a, b]), before = sum(); await s.family.farewell(a); assert.ok(Math.abs(sum() - before) <= 1); assert.equal(t.known(k.name).gold, 50); });
test('a version 3 save is carried over with its people, homes and gold', () => {
  const { t } = make(); const old = t.fresh('w'); old.version = 3; delete old.roster; delete old.ancestors; old.people.farmerfinn.gold = 777; old.projects.push({ type: 'home', home: 4, x: 0, y: 64, z: 0, placed: 9, done: true, repairs: [] });
  const n = t.upgrade(old); assert.equal(n.version, 4); assert.equal(n.roster.length, 10); assert.equal(n.people.farmerfinn.gold, 777); assert.equal(n.projects[0].owner, 'RedstoneRita');
});
test('the towns never share a save, a name or a building spot', () => { const { t, rt } = pairUp(); assert.notEqual(t.file, rt.file); assert.ok(!t.roster.some(c => rt.member(c.name))); for (const b of BP.blueprint('storehouse', null, 'raven')) assert.ok(b[3]); assert.notDeepEqual(BP.blueprint('hall', null, 'raven'), BP.blueprint('hall')); });
test('war needs a grudge, is scored once per kill, and ends with tribute', () => {
  const { t, rt, r } = pairUp(); t.state.day = 10; assert.ok(r.act('home', 'war')); r.s.rel = -40; assert.equal(r.act('home', 'war'), null); assert.ok(r.s.war); assert.ok(r.isEnemy('home', 'IronBjorn')); assert.ok(!r.isEnemy('home', 'PixelPete'));
  const purse = t.state.treasury + rt.state.treasury; assert.equal(r.onDeath('PixelPete', 'WarriorWendy'), false); for (let i = 0; i < 6; i++) assert.ok(r.onDeath('IronBjorn', 'WarriorWendy')); assert.equal(r.s.war, null); assert.equal(t.state.treasury + rt.state.treasury, purse); assert.ok(t.state.treasury > rt.state.treasury); assert.ok(!r.options('home').includes('war'));
});
test('hitting a neighbour in peacetime is a crime, in wartime it is not', () => { const { r } = pairUp(); r.home.person('Jay'); assert.equal(r.onPlayerHit('Jay', 'IronBjorn'), false); const rel = r.s.rel; r.declare('rival'); assert.equal(r.onPlayerHit('Jay', 'IronBjorn'), true); assert.ok(r.isEnemy('rival', 'Jay')); assert.ok(rel < -5); });
