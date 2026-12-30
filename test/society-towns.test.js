// Building, founding and the two towns: nothing may get stuck, and dealings are fair.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AICIV_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-'));
const { Town } = require('../app/town'), { Society } = require('../app/society'), { Family } = require('../app/family'), { Realm } = require('../app/realm'), { RIVAL_FOUNDERS } = require('../app/people');
const { EventEmitter } = require('events');
class FakeBridge extends EventEmitter { constructor() { super(); this.calls = []; } async op(op, a) { this.calls.push([op, a]); return op === 'prepare' ? 64 : op === 'findTown' ? { x: 10, z: 20 } : op === 'missing' ? [] : op === 'status' ? { time: 1000, full: 1000, players: [] } : true; } do(op, a) { this.calls.push([op, a]); } }
const side = (b, opts) => {
  const t = new Town(b, opts); t.state = t.fresh('w'); t.state.center = { x: 0, y: 64, z: 0 }; t.ready = true; t.state.projects.push({ type: 'jail', x: 0, y: 64, z: 0, placed: 1e6, done: true, repairs: [] });
  const crew = { all: [], awake() { return this.all; }, near: () => [], get(n) { return this.all.find(c => c.name === n); }, sync() {} }; crew.all = t.roster.map(info => ({ name: info.name, info, town: t, doing: 'resting', away: false, orders: [], order(action) { this.orders = [{ action }]; } }));
  const society = new Society(t, crew); crew.society = society; society.family = new Family(t, crew, society); society.line = async (c, p, f) => f; return { town: t, crew, society };
};
const pair = () => { const b = new FakeBridge(), A = side(b), B = side(b, { id: 'rival', founders: RIVAL_FOUNDERS, name: 'Ravenhold' }); return { b, A, B, t: A.town, rt: B.town, r: new Realm(A, B) }; };

test('a building whose last block was laid as the server went away still gets finished', async () => { const { t } = pair(); const p = await t.plan('storehouse'); p.placed = t.size(p); assert.equal(t.takeWork(3), null); assert.ok(p.done); assert.equal(t.active, undefined); });
test('a plot that cannot be prepared does not hold up every other building, and the wish is kept', async () => {
  const { b, t } = pair(), op = b.op.bind(b), tried = []; b.op = async (o, a) => { if (o === 'prepare') { tried.push(a.x + ',' + a.z); if (tried.length === 1) throw new Error('prepare timed out'); } return op(o, a); };
  t.state.projects.push({ type: 'storehouse', x: 0, y: 64, z: 0, placed: 1e6, done: true, repairs: [] }); t.state.wish = 'tavern';
  await assert.rejects(t.nextProject()); assert.equal(t.state.wish, 'tavern'); const p = await t.nextProject(); assert.ok(p); assert.notEqual(p.type, 'tavern'); assert.notEqual(tried[0], tried[1]);
});
test('a founding that was cut short starts again instead of leaving a town without ground', async () => { const { t } = pair(); t.state.center = { x: 5, y: 0, z: 5 }; t.state.projects = [{ type: 'plaza', x: 5, y: 64, z: 5, placed: 0, done: false, repairs: [] }]; t.state.worldId = 'w'; await t.begin('w'); assert.equal(t.state.center.y, 64); assert.deepEqual(t.state.projects.map(p => p.type + p.done), ['plazatrue', 'jailtrue']); });
test('tab completion only offers people you can pay', () => { const { t, rt } = pair(); const c = t.completions(); assert.ok(!c.pay.some(n => rt.member(n))); assert.ok(c.visit.includes('IronBjorn')); });

test('an envoy called away before leaving does not block the road for good', () => { const { A, r } = pair(); assert.equal(r.act('home', 'trade'), null); assert.ok(r.act('home', 'spy'), 'one traveller at a time'); const c = A.crew.all.find(c => c.orders.length); c.order('follow'); assert.equal(r.act('home', 'spy'), null); });
test('an envoy on the road keeps the road busy', () => { const { A, r } = pair(); r.act('home', 'trade'); const c = A.crew.all.find(c => c.orders.length); c.orders = []; c.away = true; assert.ok(r.act('home', 'spy')); r.busy.delete('home'); assert.equal(r.act('home', 'spy'), null); });
test('a caravan never gives goods away for nothing', () => {
  const { A, t, rt, r } = pair(); t.state.stock = { wood: 400, stone: 100, ore: 5, food: 50 }; rt.state.stock = { wood: 0, stone: 100, ore: 0, food: 90 };
  r.traded(A.crew.get('TradeKing99')); assert.ok(t.state.stock.food > 50); assert.equal(t.state.stock.wood + rt.state.stock.wood, 400); assert.equal(t.state.stock.food + rt.state.stock.food, 140);
  rt.state.stock = { wood: 0, stone: 0, ore: 0, food: 0 }; const had = { ...t.state.stock }; r.traded(A.crew.get('TradeKing99')); assert.deepEqual(t.state.stock, had);
});
test('a caravan that arrives after war broke out is turned away', () => { const { A, t, r } = pair(); const had = { ...t.state.stock }; r.declare('rival'); const rel = r.s.rel; r.traded(A.crew.get('TradeKing99')); assert.deepEqual(t.state.stock, had); assert.equal(r.s.rel, rel); });
test('a player Governor hears what their spy found', () => {
  const { b, A, t, r } = pair(), rnd = Math.random; t.person('Jay'); t.state.governor = 'Jay'; const c = A.crew.get('ShadowNinja'); c.bot = { entity: { position: { distanceTo: () => 99 } } }; for (const x of r.sides.rival.crew.all) x.bot = c.bot;
  try { Math.random = () => .9; r.spied(c); } finally { Math.random = rnd; } assert.ok(b.calls.some(x => x[0] === 'tell' && x[1].player === 'Jay' && /low on/.test(x[1].text))); assert.ok(!t.state.minds.jay);
});
