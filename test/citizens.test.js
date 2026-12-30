// The citizens' own logic, driven through a pretend body and a pretend server.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events');
process.env.AICIV_DATA ||= fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-'));
const { Vec3 } = require('vec3'), { goals } = require('mineflayer-pathfinder'), goto = require('mineflayer-pathfinder/lib/goto');
const { Town } = require('../app/town'), { Crew } = require('../app/citizen');
const wait = ms => new Promise(f => setTimeout(f, ms));

class FakeBridge extends EventEmitter {
  constructor() { super(); this.calls = []; this.bag = {}; }
  async op(op, a) { this.calls.push([op, a]); if (this.fail === op) throw new Error(op + ' timed out'); return op === 'drain' ? this.bag : op === 'prepare' ? 64 : op === 'missing' ? [] : true; }
  do(op, a) { this.op(op, a).catch(() => {}); }
  count(op) { return this.calls.filter(c => c[0] === op).length; }
}
/** A body whose pathfinder answers with the scripted plans, moving to `at` when it has walked one. */
function body(at = new Vec3(0, 64, 0)) {
  const b = new EventEmitter(); b.setMaxListeners(50);
  b.entity = { id: 0, position: at.clone(), isInWater: false }; b.entities = { 0: b.entity }; b.players = {}; b.health = 20; b.food = 20; b.controls = {}; b._client = new EventEmitter(); b.attacks = 0;
  b.items = []; b.inventory = { items: () => b.items }; b.equip = b.lookAt = b.look = async () => {}; b.swingArm = () => {}; b.setControlState = (k, v) => { b.controls[k] = v; };
  b.blocks = new Map(); b.registry = { blocksArray: [{ id: 5, name: 'oak_log' }] }; b.blockAt = p => b.blocks.get(String(p.floored())) || { name: 'air', type: 0, boundingBox: 'empty', position: p };
  
  b.canDigBlock = x => !!x && x.type !== 0 && x.position.distanceTo(b.entity.position) < 5; b.stopDigging = () => {}; b.dig = async x => { b.blocks.delete(String(x.position)); };
  b.attack = e => { b.attacks++; if (e.hp != null && --e.hp <= 0) delete b.entities[e.id]; };
  b.plans = []; b.goals = 0; let moving = false, g = null;
  b.pathfinder = { get goal() { return g; }, isMoving: () => moving, isMining: () => false, isBuilding: () => false, goto: x => goto(b, x),
    setGoal(x) { g = x; moving = false; b.emit('goal_updated', x); if (!x) return; b.goals++; const plan = b.plans.shift(); if (!plan) return;
      (async () => { for (const step of [].concat(plan)) { await wait(15); if (g !== x) return; b.emit('path_update', { status: step.status, path: step.to ? [1] : [] }); if (!step.to) continue; moving = true; await wait(15); if (g !== x) return; b.entity.position = step.to.clone(); moving = false; if (x.isEnd(step.to.floored())) { b.emit('goal_reached', x); g = null; } } })(); } };
  return b;
}
function make(names = 1) {
  const bridge = new FakeBridge(), t = new Town(bridge); t.state = t.fresh('w'); t.state.center = { x: 0, y: 64, z: 0 }; t.ready = true;
  t.state.projects.push({ type: 'jail', x: -19, y: 64, z: -19, placed: 1e6, done: true, repairs: [] });
  const crew = new Crew(t), cs = crew.all.slice(0, names); for (const c of cs) { const b = c.bot = body(); c.online = true; b.searches = 0; c.scan = () => { b.searches++; return [...b.blocks.values()].filter(x => x.type === 5).map(x => x.position); }; }
  return { bridge, t, crew, cs, c: cs[0], b: cs[0].bot };
}
const log = (b, x, y, z) => { const p = new Vec3(x, y, z); b.blocks.set(String(p), { name: 'oak_log', type: 5, boundingBox: 'block', position: p }); };

test('walking: an empty first plan means "still thinking", not "arrived"', async () => {
  const { c, b } = make(); b.plans = [[{ status: 'partial' }, { status: 'success', to: new Vec3(20, 64, 0) }]];
  await c.go(new goals.GoalNearXZ(20, 0, 2), 3000); assert.equal(b.entity.position.x, 20);
});
test('walking: half a plan is walked and then continued', async () => {
  const { c, b } = make(); b.plans = [{ status: 'timeout', to: new Vec3(10, 64, 0) }, { status: 'success', to: new Vec3(20, 64, 0) }];
  await c.go(new goals.GoalNearXZ(20, 0, 2), 3000); assert.equal(b.entity.position.x, 20);
});
test('walking: gives up quickly when no plan brings them closer, and leaves no listeners behind', async () => {
  const { c, b } = make(), before = b.eventNames().length, t0 = Date.now(); b.plans = [{ status: 'noPath' }, { status: 'noPath' }];
  await assert.rejects(c.go(new goals.GoalNearXZ(20, 0, 2), 5000)); assert.ok(Date.now() - t0 < 1500); assert.equal(b.eventNames().length, before);
});
test('walking: a lost connection ends the walk at once', async () => {
  const { c, b } = make(), t0 = Date.now(); setTimeout(() => b.emit('end'), 50);
  await assert.rejects(c.go(new goals.GoalNearXZ(20, 0, 2), 2500)); assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
});
test('a journey never spins on the spot', async () => {
  const { c, b, bridge } = make(); b.plans = Array(2000).fill([{ status: 'partial' }]); bridge.op = async (op, a) => { bridge.calls.push([op, a]); if (op === 'walkTo') b.entity.position = new Vec3(a.x, 64, a.z); return true; };
  const trip = c.travel(30, 0); await wait(1200); const n = b.goals; c.interrupt = true; b.pathfinder.setGoal(null); await trip; assert.ok(n < 10, `${n} plans in a second`);
});
test('an old life never steers the new body after a reconnect', async () => {
  const { c } = make(); const old = c.run; c.life = old; assert.ok(c.ok()); c.run += 2; c.online = true; assert.ok(!c.ok());
});
test('a sentence survives a lost connection and an escape', async () => {
  const { c, b, bridge } = make(); const first = c.do_jail({ minutes: 1 }); await wait(50); c.online = false; c.run++; await first;
  assert.ok(c.sentence, 'still to be served'); c.online = true; c.life = c.run; c.sentence.until = Date.now() + 1500; const n = bridge.count('tp'); b.entity.position = new Vec3(4, 65, 5);
  assert.match(await c.do_jail({}), /1 minutes in jail/); assert.ok(bridge.count('tp') > n + 1); assert.equal(c.sentence, null);
});
test('a pardoned citizen leaves jail at once', async () => {
  const { c } = make(); const me = { jailUntil: Date.now() + 600000 }; c.town.known = () => me; const served = c.do_jail({ minutes: 10 });
  await wait(50); delete me.jailUntil; assert.match(await served, /pardoned/); assert.equal(c.sentence, null);
});
test('an order that never began frees the road for the next envoy, and nobody talks their way out of jail', () => {
  const { c, crew } = make(); crew.realm = { busy: new Set(['home']), raiderDone() {} };
  c.order('caravan'); c.order('follow', 'Jay'); assert.equal(crew.realm.busy.size, 0);
  crew.realm.busy.add('home'); c.order('spy'); c.stop(); assert.equal(crew.realm.busy.size, 0);
  c.order('jail', null, 2); c.order('come', 'Jay'); assert.deepEqual(c.orders.map(o => o.action), ['jail', 'come']);
});
test('each load is described by what it is', async () => {
  const { c, bridge, t } = make(); bridge.bag = { cobblestone: 28, beef: 1 }; const said = []; t.on('feed', e => said.push(e.text));
  await c.deliver('hunted'); assert.match(said[0], /^hunted 4 food and brought back 28 stone for the town/);
});
test('the bag is emptied of junk but keeps tools and some dirt', async () => {
  const { c, b, bridge } = make(); b.items = [['iron_axe', 1], ['oak_sapling', 12], ['dirt', 40], ['white_wool', 3]].map(([name, count]) => ({ name, count }));
  await c.deliver('cut'); const asked = bridge.calls.find(x => x[0] === 'drain')[1].items; assert.ok(asked.includes('oak_sapling') && asked.includes('white_wool')); assert.ok(!asked.includes('iron_axe') && !asked.includes('dirt'));
});
test('a claim is let go when gathering breaks off, and a stand of trees is searched once', async () => {
  const { c, b } = make(); b.entity.position = new Vec3(100, 64, 0); for (let i = 0; i < 6; i++) log(b, 101 + i % 3, 64, i > 2 ? 1 : -1);
  assert.equal(await c.gather([5], '_axe', 5, 5000), 5); assert.equal(c.claim, null); assert.equal(b.searches, 1);
  for (let i = 0; i < 6; i++) log(b, 101, 64, i - 3); c.collect = async () => { throw new Error('gone'); }; await c.gather([5], '_axe', 5, 5000).catch(() => {}); assert.equal(c.claim, null);
});
test('a hunt picks up each animal and stops when the bag is full', { timeout: 60000 }, async () => {
  const { c, b } = make(); b.entity.position = new Vec3(100, 64, 0); let picked = 0; c.collect = async () => { picked++; }; c.deliver = async () => 'done';
  for (let i = 1; i <= 9; i++) b.entities[i] = { id: i, name: 'cow', type: 'animal', hp: 1, height: 1.4, position: new Vec3(101, 64, i % 2) };
  await c.do_hunt(); assert.equal(Object.keys(b.entities).length - 1, 4); assert.equal(picked, 5);
});
test('swimmers keep their head up, and the buried are dug out', async () => {
  const { c, b, bridge } = make(); b.entity.isInWater = true; c.float(b); assert.equal(b.controls.jump, true); b.entity.isInWater = false; c.float(b); assert.equal(b.controls.jump, false);
  log(b, 0, 65, 0); c.hurt(b); await wait(20); assert.equal(bridge.count('walkTo'), 1);
});
test('someone attacked on the road fights back and then walks on', async () => {
  const { c, b } = make(); b.entities[7] = { id: 7, name: 'zombie', type: 'hostile', hp: 2, height: 1.9, position: new Vec3(1, 64, 1) }; b.plans = [null, null, { status: 'success', to: new Vec3(20, 64, 0) }];
  const trip = c.go(new goals.GoalNearXZ(20, 0, 2), 9000); await wait(30); c.hurt(b); await trip; assert.ok(b.attacks >= 2); assert.equal(b.entity.position.x, 20);
});
test('a building whose last builder vanished still gets finished', async () => {
  const { c, t, bridge } = make(); const p = await t.plan('storehouse'); p.placed = t.size(p) - 1; bridge.fail = 'place'; c.go = async () => {};
  await assert.rejects(c.do_build()); assert.equal(p.done, false); bridge.fail = null; await c.do_build(); assert.equal(p.done, true);
});
test('a builder who cannot walk there is set on the surface, never inside a hill', async () => {
  const { c, t, bridge } = make(); await t.plan('storehouse'); c.go = async () => { throw new Error('no way through'); }; setTimeout(() => { c.interrupt = true; }, 200);
  await c.do_build(); assert.equal(bridge.count('walkTo'), 1); assert.equal(bridge.count('tp'), 0);
});
test('hunting stops being offered while the larder is full', () => {
  const { c, t } = make(); c.work = { hunt: 5, chop: 1, patrol: 2 }; t.time = 1000; assert.ok(c.choices().hunt); t.state.stock.food = 200; assert.ok(!c.choices().hunt);
});
test('looking around finds the nearest blocks, on both sides of zero', () => {
  const { c, b } = make(); delete c.scan; const reg = b.registry = require('prismarine-registry')('1.21.1'), Chunk = require('prismarine-chunk')(reg), cols = new Map(), log = reg.blocksByName.oak_log;
  b.game = { minY: -64 }; b.world = { getColumn: (x, z) => cols.get(`${x},${z}`) }; for (let x = -4; x < 4; x++) for (let z = -4; z < 4; z++) cols.set(`${x},${z}`, new Chunk({ minY: -64, worldHeight: 384 }));
  const put = [[-3, 70, -20], [5, 64, 5], [40, 64, 0], [0, -60, 0]]; for (const [x, y, z] of put) cols.get(`${x >> 4},${z >> 4}`).setBlockStateId(new Vec3(x & 15, y, z & 15), log.defaultState);
  assert.deepEqual(c.scan([log.id], 64, 9).map(String), ['(5, 64, 5)', '(-3, 70, -20)', '(40, 64, 0)']); assert.equal(c.scan([log.id], 30, 9).length, 2); assert.equal(c.scan([log.id], 64, 1).length, 1);
});
test('only logs that can be reached from the ground are worth cutting', () => {
  const { c, b } = make(); for (let y = 65; y < 80; y++) log(b, 3, y, 0); const p = new Vec3(3, 64, 0); b.blocks.set(String(p), { name: 'dirt', type: 9, boundingBox: 'block', position: p });
  assert.ok(c.low(new Vec3(3, 65, 0))); assert.ok(c.low(new Vec3(3, 70, 0))); assert.ok(!c.low(new Vec3(3, 75, 0)));
});
test('no route dives off a cliff, even with water far below', () => {
  const { c, b } = make(), reg = b.registry = require('prismarine-registry')('1.21.1'), Block = require('prismarine-block')(reg), Move = require('mineflayer-pathfinder/lib/move'), AStar = require('mineflayer-pathfinder/lib/astar');
  // high ground up to x = 4, then a lake seventy blocks down
  b.blockAt = p => { p = p.floored(); const k = p.x <= 4 ? (p.y <= 90 ? 'stone' : 'air') : p.y <= 15 ? 'stone' : p.y <= 20 ? 'water' : 'air', x = Block.fromStateId(reg.blocksByName[k].defaultState, 0); x.position = p; return x; };
  b.game = { minY: -64 }; b.entity.effects = {}; b.pathfinder.bestHarvestTool = () => null; let m; b.pathfinder.setMovements = x => { m = x; }; c.setup(b);
  const plan = new AStar(new Move(0, 91, 0, 0, 0), m, new goals.GoalNearXZ(12, 0, 2), 1500, 1500).compute(); let y = 91; for (const n of plan.path) { assert.ok(y - n.y <= 5, `a drop from ${y} to ${n.y}`); y = n.y; }
});
test('a citizen losing to a monster eats, even in wartime', { timeout: 20000 }, async () => {
  const { c, b, t, crew, bridge } = make(); crew.realm = { s: { war: {} }, isEnemy: () => false }; b.health = 5; bridge.op = async (op, a) => { bridge.calls.push([op, a]); if (op === 'heal') b.health = 20; return true; };
  b.entities[7] = { id: 7, name: 'zombie', type: 'hostile', hp: 3, height: 1.9, position: new Vec3(1, 64, 1) }; const food = t.state.stock.food; assert.equal(await c.fight(e => c.hostile(e), 8, 9000), 1); assert.equal(b.health, 20); assert.equal(t.state.stock.food, food - 1);
});
