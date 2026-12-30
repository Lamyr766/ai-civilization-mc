// Fair rules: money, court, jail, elections and inheritance.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AICIV_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-'));
const { Town } = require('../app/town'), L = require('../app/llm'), { Society } = require('../app/society'), { Family } = require('../app/family'), { HOME_FOUNDERS } = require('../app/people');
const { EventEmitter } = require('events');
class FakeBridge extends EventEmitter { constructor() { super(); this.calls = []; } async op(op, a) { this.calls.push([op, a]); return op === 'prepare' ? 64 : op === 'take' ? { ok: true, have: 99 } : op === 'missing' ? [] : true; } do(op, a) { this.calls.push([op, a]); } }
const make = (opts) => {
  const b = new FakeBridge(), t = new Town(b, opts); t.state = t.fresh('w'); t.state.center = { x: 0, y: 64, z: 0 }; t.ready = true; t.state.projects.push({ type: 'jail', x: 0, y: 64, z: 0, placed: 1e6, done: true, repairs: [] });
  const bots = {}, crew = { all: [], awake: () => [], near: () => [], sync() {}, get: n => t.member(n) && (bots[n] ||= { name: n, orders: [], doing: 'resting', order(action, who, minutes) { this.orders = [{ action, who, minutes }]; } }) };
  const s = new Society(t, crew); crew.society = s; s.family = new Family(t, crew, s); s.line = async (c, p, f) => f; s.defenceMs = 0; return { b, t, s, crew };
};
const cmd = (s, player, cmd, args = '') => s.onCommand({ player, cmd, args });
const wealth = t => t.state.treasury + Object.values(t.state.people).reduce((a, p) => a + p.gold, 0) + t.state.jobs.reduce((a, j) => a + j.reward, 0);
const online = (t, ...names) => { t.online = new Map(names.map(n => [n.toLowerCase(), { name: n }])); };
const said = b => b.calls.filter(c => c[0] === 'tell').map(c => c[1].text).join('\n');
const realAsk = L.ask; test.beforeEach(() => { L.ask = async () => { throw new Error('offline'); }; }); test.after(() => { L.ask = realAsk; });

test('the shop belongs to whoever is the merchant now, and a sale never creates gold', async () => {
  const { b, t, s } = make(); t.person('Jay').gold = 1000;
  await cmd(s, 'Jay', 'shop'); assert.match(said(b), /TradeKing99's shop/);
  await s.family.farewell(t.member('TradeKing99')); const before = wealth(t);
  await cmd(s, 'Jay', 'buy', 'shield'); assert.equal(wealth(t), before); assert.equal(t.known('TradeKing99'), null);
  b.calls.length = 0; await cmd(s, 'Jay', 'shop'); assert.doesNotMatch(said(b), /TradeKing99/);
  t.member('FarmerFinn').role = 'Merchant'; const had = t.person('FarmerFinn').gold; await cmd(s, 'Jay', 'buy', 'shield'); assert.equal(t.person('FarmerFinn').gold, had + 8);
});
test('late business with someone who has died does not bring them back', async () => {
  const { t, s } = make(); await s.family.farewell(t.member('TradeKing99')); const before = wealth(t);
  t.gold('TradeKing99', 7); t.rep('TradeKing99', 1); t.remember('TradeKing99', 'I sold a hat'); t.relate('TradeKing99', 'FarmerFinn', 5);
  assert.equal(t.known('TradeKing99'), null); assert.ok(!t.state.minds.tradeking99); assert.ok(!Object.keys(t.state.rel).some(k => k.includes('tradeking99')));
  assert.equal(wealth(t), before + 7, 'the payment goes to the town instead of vanishing');
  s.onJoin({ player: 'TradeKing99' }); assert.equal(t.known('TradeKing99').citizen, false, 'a real player may still use the name');
});
test('a player with an odd name has one ordinary purse', () => { const { t } = make(); t.person('__proto__'); t.gold('__proto__', -60); assert.equal(t.person('__proto__').gold, 40); assert.equal(JSON.parse(JSON.stringify(t.state)).people.farmerfinn.gold, 100); });
test('a crash during a delivery does not lock the job forever', async () => {
  const { b, t, s } = make(); t.fillJobs(); let mid; const op = b.op.bind(b); b.op = async (o, a) => { if (o === 'take') mid = JSON.stringify(t.state); return op(o, a); };
  await cmd(s, 'Jay', 'deliver', '1'); assert.doesNotMatch(mid, /busy/);
  const old = JSON.parse(mid); old.jobs[0].busy = true; assert.ok(!t.upgrade(old).jobs[0].busy, 'jobs already stuck in a save work again');
});
test('an empty treasury posts no jobs instead of inventing the reward', () => { const { t } = make(); t.state.treasury = 3; const before = wealth(t); t.fillJobs(); assert.equal(wealth(t), before); assert.equal(t.state.jobs.length, 0); t.state.treasury = 500; t.fillJobs(); assert.equal(t.state.jobs.length, 3); assert.equal(wealth(t), before + 497); });
test('an inheritance is split to the last coin, counting gold earned during the last words', async () => {
  const { t, s } = make(), [a, b] = ['PixelPete', 'RedstoneRita'].map(n => t.member(n)); a.spouse = b.name; b.spouse = a.name; for (let i = 0; i < 2; i++) s.family.born([a, b]);
  s.line = async (c, p, f) => { t.gold('PixelPete', 10); t.gold('FarmerFinn', -10); return f; };
  const before = wealth(t); await s.family.farewell(a); assert.equal(wealth(t), before);
  t.person(b.name).gold = 101; const now = wealth(t); s.line = async (c, p, f) => f; await s.family.farewell(b); assert.equal(wealth(t), now);
});
test('a citizen in jail stays there after a restart, and can be pardoned', async () => {
  const { t, s, crew } = make(); L.ask = async () => ({ verdict: 'jail', fine: 5, minutes: 4, reason: 'You did it.', speech: 'You did it.' });
  s.court.push({ name: 'ShadowNinja', law: 'theft', what: 'stole 9 gold', defence: [] }); await s.nextTrial();
  assert.equal(crew.get('ShadowNinja').orders[0].action, 'jail'); assert.ok(t.known('ShadowNinja').jailUntil > Date.now()); assert.equal(t.known('ShadowNinja').crimes, 1);
  crew.get('ShadowNinja').orders = []; t.state.worldId = 'w'; await t.begin('w').catch(() => {}); // a fresh start: the bot has forgotten its orders
  const o = crew.get('ShadowNinja').orders[0]; assert.equal(o?.action, 'jail'); assert.ok(o.minutes > 3.5 && o.minutes <= 4);
  t.state.governor = 'Jay'; await cmd(s, 'Jay', 'pardon', 'ShadowNinja'); assert.ok(!t.known('ShadowNinja').jailUntil);
});
test('a prisoner who slips out is taken back, but only once', () => { const { t, crew } = make(); t.jail('ShadowNinja', 3); const c = crew.get('ShadowNinja'); c.orders = []; let n = 0; const order = c.order; c.order = function (...a) { n++; order.apply(this, a); }; t.releaseDue(); t.releaseDue(); assert.equal(n, 1); c.orders = []; c.doing = 'in jail'; t.releaseDue(); assert.equal(n, 1); });
test('nobody judges their own trial', async () => { const { b, t, s } = make(); s.court.push({ name: t.state.governor, law: 'theft', what: 'stole 9 gold', defence: [] }); await s.nextTrial(); const judge = b.calls.find(c => c[0] === 'say' && c[1].title === 'Judge'); assert.ok(judge); assert.notEqual(judge[1].name, t.state.governor); });
test('someone without gold is not offered a fine of nothing', async () => { const { t, s } = make(); t.person('Jay').gold = 0; t.person('Jay').crimes = 1; let schema; L.ask = async (k, a, c, sch) => { schema = sch; throw new Error('offline'); }; s.court.push({ name: 'Jay', law: 'no_tnt', what: 'placed TNT', defence: [] }); await s.nextTrial(); assert.ok(!schema.properties.verdict.enum.includes('fine')); assert.ok(t.known('Jay').jailUntil); });
test('a case against someone who has died is dropped and the next one is heard', async () => { const { t, s } = make(); s.court.push({ name: 'TradeKing99', law: 'theft', what: 'stole 9 gold', defence: [] }, { name: 'ShadowNinja', law: 'theft', what: 'stole 5 gold', defence: [] }); await s.family.farewell(t.member('TradeKing99')); await s.nextTrial(); assert.ok(!t.state.log.some(e => e.kind === 'court' && e.text.includes('TradeKing99'))); assert.ok(t.state.log.some(e => e.kind === 'court' && e.text.includes('ShadowNinja'))); });
test('a Governor who left is not put back on the ballot, and absent runners wait for the next vote', () => {
  const { t, s } = make(); t.person('Jay'); t.person('Mia'); t.person('Leo'); t.state.governor = 'Jay'; t.state.runners = ['Mia', 'Leo']; online(t, 'Mia');
  s.startElection(); const c = t.state.election.candidates; assert.ok(!c.includes('Jay')); assert.ok(c.includes('Mia')); assert.ok(!c.includes('Leo')); assert.deepEqual(t.state.runners, ['Leo']);
});
test('when a candidate dies the election goes on, and their voters are not ignored', async () => {
  const { t, s } = make(); t.person('Jay'); online(t, 'Jay'); t.state.election = { candidates: ['TradeKing99', 'Jay'], votes: { mia: 'TradeKing99' }, ends: 0 };
  await s.family.farewell(t.member('TradeKing99')); const e = t.state.election; assert.ok(e); assert.ok(e.candidates.includes('Jay')); assert.equal(e.candidates.length, 2); assert.ok(!e.votes.mia);
  s.closeElection(); assert.ok(t.member(t.state.governor) || t.state.governor === 'Jay');
});
test('an election without candidates ends quietly', () => { const { t, s } = make(); const was = t.state.governor; t.state.election = { candidates: [], votes: {}, ends: 0 }; s.closeElection(); assert.equal(t.state.election, null); assert.equal(t.state.governor, was); });
test('campaign speeches stop when the election is over', async () => { const { b, t, s } = make(); t.state.election = { candidates: ['FarmerFinn', 'PixelPete'], votes: {}, ends: 0 }; L.ask = async () => { t.state.election = null; return { say: 'Vote for me please.' }; }; await s.campaign(); assert.ok(!b.calls.some(c => c[0] === 'say')); });
test('a town of one survives its founder', async () => { const { t, s } = make({ founders: HOME_FOUNDERS.slice(0, 1) }); t.fillJobs(); t.member('PixelPete').age = 99; await s.family.dawn(); assert.equal(t.roster.length, 1); assert.equal(t.state.governor, t.roster[0].name); assert.ok(t.state.jobs.every(j => t.member(j.by))); });
test('kind words alone never make a hero, but insults still cost', async () => {
  const { t, s, crew } = make(), c = { ...crew.get('FarmerFinn'), crew }; let feeling = 'delighted'; L.ask = async (k, a, b, sch) => ({ say: 'Why, thank you.', feeling: sch.properties.feeling.enum ? feeling : feeling === 'hurt' ? -3 : 3, action: 'none' });
  for (let i = 0; i < 80; i++) await s.reply(c, 'Jay', 'you are great'); assert.ok(t.person('Jay').rep <= 60, String(t.person('Jay').rep)); const r = t.person('Jay').rep; feeling = 'hurt'; await s.reply(c, 'Jay', 'you smell'); assert.ok(t.person('Jay').rep < r);
});
test('two mornings in a row wait for each other', async () => { const { t, s } = make(); let now = 0, most = 0; s.dawn = async () => { most = Math.max(most, ++now); await new Promise(f => setTimeout(f, 5)); now--; }; t.emit('dawn'); t.emit('dawn'); await new Promise(f => setTimeout(f, 40)); assert.equal(most, 1); });
