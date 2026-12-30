// The town's memory and rules. This file never talks to the AI for facts: the AI makes choices, the numbers live here.
const path = require('path'), fs = require('fs'), { EventEmitter } = require('events');
const { DATA, readJSON, writeJSON, config } = require('./config');
const { HOME_FOUNDERS } = require('./people');
const BP = require('./blueprints');

const LAWS = {
  no_violence: 'No attacking other people',
  no_vandalism: 'No breaking town buildings',
  no_animals: 'No killing animals inside the town',
  quiet_nights: 'No shouting in chat after dark',
  no_tnt: 'No placing TNT',
  ore_levy: 'Diamonds, gold and emeralds pay a 10 gold levy',
  greet_town: 'Newcomers must greet the town within two minutes',
};
const SHOP = { bread: 4, cooked_beef: 8, torch: 1, oak_log: 3, cobblestone: 1, arrow: 2, iron_ingot: 15, shield: 40, bow: 45, iron_pickaxe: 60, iron_sword: 50, iron_chestplate: 120, golden_apple: 90, diamond: 160, ender_pearl: 70, name_tag: 80 };
const JOBS = [['oak_log', 16, 30], ['cobblestone', 48, 30], ['coal', 12, 35], ['raw_iron', 8, 60], ['wheat', 16, 35], ['beef', 8, 40], ['string', 6, 40], ['bone', 6, 30], ['gunpowder', 4, 60], ['white_wool', 8, 40], ['sugar_cane', 12, 35], ['pumpkin', 6, 40], ['leather', 5, 45], ['raw_gold', 5, 80], ['redstone', 16, 60], ['lapis_lazuli', 8, 60], ['honeycomb', 3, 70], ['ender_pearl', 2, 120], ['diamond', 2, 220]];
/** What one item is worth to the stockpile: [kind, units]. */
const MATERIALS = {};
for (const w of ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry']) { MATERIALS[w + '_log'] = ['wood', 6]; MATERIALS[w + '_planks'] = ['wood', 1]; }
Object.assign(MATERIALS, { cobblestone: ['stone', 1], stone: ['stone', 1], cobbled_deepslate: ['stone', 1], andesite: ['stone', 1], diorite: ['stone', 1], granite: ['stone', 1], tuff: ['stone', 1],
  coal: ['ore', 2], raw_copper: ['ore', 1], raw_iron: ['ore', 4], iron_ingot: ['ore', 5], raw_gold: ['ore', 6], gold_ingot: ['ore', 7], redstone: ['ore', 1], lapis_lazuli: ['ore', 1], diamond: ['ore', 20], emerald: ['ore', 20],
  wheat: ['food', 2], bread: ['food', 5], beef: ['food', 4], cooked_beef: ['food', 6], porkchop: ['food', 4], mutton: ['food', 3], chicken: ['food', 3], apple: ['food', 3], carrot: ['food', 1], potato: ['food', 1], rabbit: ['food', 2] });
const PAY = { wood: .25, stone: .2, ore: 1, food: .8 };

const low = s => String(s).toLowerCase();
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const COMMON = new Set('the and you for are was his her him she its our with that this have has had what said from they your about will would could there here them then just like know some how who why can not but les des une est que qui pour avec dans vous mon pas'.split(' '));
/** The telling words in a text. Names count in parts too, so "Pete" finds PixelPete. */
const keywords = s => new Set((low(String(s).replace(/(\p{Ll})(?=\p{Lu})/gu, '$1 ')).match(/[\p{L}\d_]{3,}/gu) || []).filter(w => !COMMON.has(w)));

class Town extends EventEmitter {
  constructor(bridge, { id = 'home', founders = HOME_FOUNDERS.slice(0, config.citizens), leader, name } = {}) {
    super(); this.setMaxListeners(50);
    this.id = id; this.main = id === 'home'; this.style = this.main ? undefined : 'raven'; this.founders = founders; this.leader = leader || founders[0].name; this.fixedName = name;
    this.bridge = bridge; this.file = path.join(DATA, this.main ? 'town.json' : `${id}.json`);
    this.state = this.upgrade(readJSON(this.file)) || this.fresh(null);
    this.online = new Map(); this.time = 1000; this.storm = false; this.raidUntil = 0; this.dirty = false;
    this.ready = false;
    this.saver = setInterval(() => this.save(), 10000); this.saver.unref();
  }
  get name() { return this.fixedName || config.townName; }
  get roster() { return this.state.roster; }
  member(name) { const k = low(name || ''); return this.state.roster.find(c => low(c.name) === k) || null; }
  everyone() { return [...this.state.roster, ...(this.state.ancestors || []), ...Object.values(this.state.people), ...(this.realm ? this.realm.other(this.id).town.roster : [])].map(c => c.name); }
  settlers() { return this.founders.map((f, i) => ({ ...f, traits: [...f.traits], work: { ...f.work }, age: 19 + (i * 7) % 18, lifespan: 71 + (i * 11) % 19 })); }
  /** Saves from version 3 keep their town: the same ten people become its founding generation. */
  upgrade(s) {
    for (const j of s?.jobs || []) delete j.busy; // older saves could keep a job locked
    if (!s || s.version >= 4) return s;
    s.roster = this.settlers(); s.ancestors = [];
    for (const p of s.projects) if (p.type === 'home') { const f = HOME_FOUNDERS[p.home]; p.owner = f.name; p.color = f.color; }
    for (const f of s.roster) s.people[low(f.name)] ||= { name: f.name, citizen: true, gold: 100, rep: 60, crimes: 0, given: 0 };
    s.version = 4; return s;
  }
  fresh(worldId) {
    const people = {}, roster = this.settlers();
    for (const c of roster) people[low(c.name)] = { name: c.name, citizen: true, gold: 100, rep: 60, crimes: 0, given: 0 };
    return { version: 4, roster, ancestors: [], worldId, center: null, day: 1, day0: null, governor: this.leader, termDay: 1, treasury: 800, tax: 5, stock: this.main ? { wood: 300, stone: 200, ore: 60, food: 60 } : { wood: 600, stone: 400, ore: 90, food: 60 },
      laws: ['no_violence', 'no_vandalism'], projects: [], people, rel: {}, minds: {}, jobs: [], jobSeq: 0, election: null, runners: [], log: [], gazette: [], wish: null, decree: '' };
  }
  save(force) {
    if (!this.dirty && !force) return;
    try { if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file + '.bak'); writeJSON(this.file, this.state); this.dirty = false; }
    catch (e) { console.error('Could not save the town:', e.message); }
  }
  touch() { this.dirty = true; }

  // ---- records ----
  feed(kind, text, who) { const e = { t: Date.now(), day: this.state.day, kind, text, who, ...(!this.main && { town: this.name }) }; this.state.log.push(e); if (this.state.log.length > 400) this.state.log.splice(0, 100); this.touch(); this.emit('feed', e); }
  news(text, imp = 4) { this.feed('news', text); if (this.main) this.bridge.do('announce', { text }); for (const c of this.roster) this.remember(c.name, text, imp); }
  /** The dead keep no purse, so business that finishes after a funeral can't bring them back. */
  gone(name) { const k = low(name); return !this.known(k) && (this.state.ancestors || []).some(a => low(a.name) === k); }
  person(name, arrived) {
    const k = low(name), p = { name, citizen: false, gold: 100, rep: 50, crimes: 0, given: 0 };
    if (!arrived && this.gone(name)) return { ...p, citizen: true, gold: 0 };
    if (!this.known(k)) { Object.defineProperty(this.state.people, k, { value: p, enumerable: true, writable: true, configurable: true }); this.touch(); } // even for a player called __proto__
    return this.state.people[k];
  }
  known(name) { const k = low(name); return Object.hasOwn(this.state.people, k) ? this.state.people[k] : null; }
  gold(name, d) { if (this.gone(name)) { this.state.treasury += Math.max(0, Math.round(d)); this.touch(); return 0; } const p = this.person(name); p.gold = Math.max(0, Math.round(p.gold + d)); this.touch(); return p.gold; }
  rep(name, d) { const p = this.person(name); p.rep = clamp(p.rep + d, 0, 100); this.touch(); return p.rep; }
  standing(r) { return r >= 85 ? 'beloved hero' : r >= 65 ? 'respected' : r >= 40 ? 'ordinary' : r >= 20 ? 'suspicious' : 'outlaw'; }
  relKey(a, b) { return [low(a), low(b)].sort().join('|'); }
  relation(a, b) { return this.state.rel[this.relKey(a, b)] || 0; }
  relate(a, b, d) { if (this.gone(a) || this.gone(b)) return; const k = this.relKey(a, b); this.state.rel[k] = clamp((this.state.rel[k] || 0) + d, -100, 100); this.touch(); }
  feeling(a, b) { const r = this.relation(a, b); return r >= 50 ? 'close friend' : r >= 15 ? 'friend' : r <= -50 ? 'enemy' : r <= -15 ? 'rival' : 'acquaintance'; }

  // ---- memory: recent, important and relevant things come back first ----
  mind(name) { return this.gone(name) ? { events: [], beliefs: [], weight: 0 } : this.state.minds[low(name)] ||= { events: [], beliefs: [], weight: 0 }; }
  remember(name, text, imp = 3) {
    const m = this.mind(name), gist = x => imp > 3 ? x : x.replace(/\d+/g, '#'), same = m.events.findIndex(e => gist(e.text) === gist(text.slice(0, 220)));
    if (same >= 0) m.events.splice(same, 1); // routine days blur into one, leaving room for what matters
    m.events.push({ t: Date.now(), day: this.state.day, text: text.slice(0, 220), imp }); m.weight += imp;
    if (m.events.length > 80) { let worst = 0, ws = 1e9; m.events.slice(0, -10).forEach((e, i) => { const s = e.imp - (this.state.day - e.day) * .3; if (s < ws) { ws = s; worst = i; } }); m.events.splice(worst, 1); }
    this.touch();
  }
  recall(name, about = '', n = 6) {
    const words = keywords(about), now = Date.now(), day = this.state.day;
    return this.mind(name).events
      .map(e => ({ e, s: e.imp * .6 + 3 * Math.exp(-(now - e.t) / 18e5) + 3 * .6 ** (day - e.day) + 3 * [...keywords(e.text)].filter(w => words.has(w)).length }))
      .sort((a, b) => b.s - a.s).slice(0, n).sort((a, b) => a.e.t - b.e.t).map(x => `Day ${x.e.day}: ${x.e.text}`);
  }

  // ---- starting up and reconnecting ----
  async begin(worldId, near) {
    this.ready = false;
    const b = this.bridge;
    if (this.state.worldId && this.state.worldId !== worldId) {
      fs.copyFileSync(this.file, path.join(DATA, `${this.id}-old-${Date.now()}.json`));
      this.state = this.fresh(worldId); this.feed('system', 'New world found, so a new town begins. The old town was archived.');
    }
    this.state.worldId = worldId; this.failed = {};
    const built = this.state.projects; if (!built.some(p => p.type === 'jail' && p.done) && built.every(p => ['plaza', 'jail'].includes(p.type))) { this.state.center = null; this.state.projects = []; } // founding was cut short
    if (!this.state.center) await this.found(near);
    const c = this.state.center;
    await b.op('town', { ...c, radius: BP.TOWN_RADIUS, town: this.id });
    let first = this.main;
    for (const p of this.state.projects) { const bl = this.absolute(p).slice(0, p.placed).map(x => x.slice(0, 3)); await b.op('structures', { blocks: bl, ...(first && { reset: true }) }); first = false; }
    if (this.main) await b.op('structures', { blocks: this.graveBlocks() });
    for (const p of Object.values(this.state.people)) if (p.jailUntil > Date.now()) this.holdPrisoner(p.name);
    this.clock(await b.op('status'));
    this.ready = true; this.save(true); this.emit('ready');
  }
  graveBlocks() { const m = this.state.projects.find(p => p.type === 'memorial'); return m ? this.state.ancestors.slice(-15).flatMap((_, i) => { const g = BP.graveSpot(i); return [[m.x + g.x, m.y + 1, m.z + g.z], [m.x + g.x, m.y + 1, m.z + g.z + 1]]; }) : []; }
  async found(near) {
    this.feed('system', 'Looking for good land...');
    const s = await this.bridge.op('findTown', near || {}, 180000);
    this.state.center = { x: s.x, y: 0, z: s.z };
    for (const type of ['plaza', 'jail']) {
      const p = await this.instant(type);
      if (type === 'plaza') this.state.center.y = p.y;
    }
    this.save(true);
    this.feed('news', `The town was founded at ${s.x}, ${s.z}.`);
  }
  async instant(type) { // raised by the town itself, not by builders
    const p = await this.plan(type), all = this.absolute(p);
    for (let i = 0; i < all.length; i += 300) await this.bridge.op('place', { blocks: all.slice(i, i + 300) });
    p.placed = all.length; p.done = true; this.touch(); return p;
  }
  async bury(a, i) {
    const m = this.state.projects.find(p => p.type === 'memorial' && p.done) || (this.state.projects.some(p => p.type === 'memorial') ? null : await this.instant('memorial')); if (!m) return;
    const g = BP.graveSpot(i); await this.bridge.op('grave', { x: m.x + g.x, y: m.y + 1, z: m.z + g.z, lines: [a.name, a.role, `aged ${a.age}`, `day ${a.day}`] });
  }
  completions() {
    const names = [...this.roster, ...(this.realm?.open ? this.realm.rival.roster : [])].map(c => c.name);
    return { visit: names, pay: this.roster.map(c => c.name), buy: Object.keys(SHOP), enact: Object.keys(LAWS), repeal: Object.keys(LAWS), project: Object.keys(BP.SLOTS).concat('home'), vote: this.roster.map(c => c.name), family: names, envoy: ['gift', 'trade', 'spy', 'insult', 'war', 'peace'], deliver: ['1', '2', '3'] };
  }
  clock(s) {
    this.time = s.time; this.storm = s.storm; this.tps = s.tps;
    const d = Math.floor(s.full / 24000);
    if (this.state.day0 == null) this.state.day0 = d - this.state.day + 1;
    const day = d - this.state.day0 + 1;
    this.online = new Map(s.players.map(p => [low(p.name), p]));
    if (day > this.state.day) { this.state.day = day; this.touch(); if (this.ready) this.emit('dawn'); }
    else if (day < this.state.day) this.state.day0 = d - this.state.day + 1; // someone set the clock back
  }
  get night() { return this.time >= 13000 && this.time < 23000; }

  // ---- building ----
  slot(p) { const [gx, gz] = p.type === 'plaza' ? [0, 0] : p.type === 'home' ? BP.HOMES[p.home] : BP.SLOTS[p.type]; return { x: this.state.center.x + gx * BP.GRID, z: this.state.center.z + gz * BP.GRID }; }
  color(p) { return p.color; }
  size(p) { return BP.blueprint(p.type, p.color, this.style).length; }
  homeless() { const own = n => this.state.projects.some(p => p.type === 'home' && p.owner === n); return this.roster.filter(c => c.age >= 16 && !own(c.name) && !(c.spouse && own(c.spouse))); }
  settleHomes() { for (const p of this.state.projects) if (p.type === 'home' && !this.member(p.owner)) p.owner = this.homeless()[0]?.name || null; }
  homeOf(c) { const homes = this.state.projects.filter(p => p.type === 'home' && p.done); for (const n of [c.name, c.spouse, ...(c.age < 25 && c.parents || [])]) { const h = n && homes.find(p => p.owner === n); if (h) return h; } return null; }
  label(p) { return p.type === 'home' ? p.owner ? `${p.owner}'s house` : 'Empty house' : BP.TYPES[p.type].label; }
  absolute(p) { return BP.blueprint(p.type, p.color, this.style).map(([x, y, z, b]) => [p.x + x, p.y + y, p.z + z, b]); }
  async plan(type) {
    const p = { type, placed: 0, done: false, repairs: [] };
    if (type === 'home') { const who = this.homeless()[0]; p.home = BP.HOMES.findIndex((_, i) => !this.state.projects.some(q => q.type === 'home' && q.home === i)); if (p.home < 0 || !who) throw new Error('no homes needed'); p.owner = who.name; p.color = who.color; }
    Object.assign(p, this.slot(p));
    p.y = await this.bridge.op('prepare', { x: p.x, z: p.z, r: type === 'plaza' ? 8 : 7 }, 60000);
    this.state.projects.push(p); this.touch();
    const c = this.state.center;
    if (type !== 'plaza') { // L-shaped road from the plot's south side to the plaza
      const door = p.z + 8;
      await this.bridge.op('path', { x1: p.x, z1: door, x2: c.x + 9, z2: door }).catch(() => {});
      await this.bridge.op('path', { x1: c.x + 9, z1: door, x2: c.x + 9, z2: c.z }).catch(() => {});
    }
    return p;
  }
  get active() { return this.state.projects.find(p => !p.done); }
  options() { // buildings that can still be started
    const have = t => this.state.projects.filter(p => p.type === t).length;
    return [...Object.keys(BP.SLOTS), 'home'].filter(t => t === 'home' ? have('home') < BP.HOMES.length && this.homeless().length > 0 : t !== 'memorial' && !have(t));
  }
  async nextProject() {
    if (this.active || this.planning) return this.active;
    const can = this.options(), open = can.filter(t => !(this.failed?.[t] > Date.now())); if (!open.length) return null;
    let type = open.includes(this.state.wish) ? this.state.wish : null;
    if (!type || !this.state.projects.some(p => p.type === 'storehouse')) {
      const n = {}; type = (this.main ? BP.ORDER : BP.RAVEN_ORDER).find(t => { n[t] = (n[t] || 0) + 1; return open.includes(t) && this.state.projects.filter(p => p.type === t).length < n[t]; }) || open[0];
    }
    this.planning = true;
    try { const p = await this.plan(type); if (type === this.state.wish || !can.includes(this.state.wish)) this.state.wish = null; this.news(`Work begins on ${this.label(p)}.`); return p; }
    catch (e) { (this.failed ||= {})[type] = Date.now() + 3 * 60000; throw e; } // build something else meanwhile
    finally { this.planning = false; }
  }
  /** Give a builder the next few blocks, paid from the stockpile. Returns null when there's nothing to do or pay with. */
  takeWork(n) {
    const broken = this.state.projects.find(p => p.repairs.length), p = broken || this.active;
    if (!p) return null;
    const all = this.absolute(p), out = [], st = this.state.stock;
    if (!broken && p.placed >= all.length) { this.finish(p); return null; } // the last block was laid just before a restart
    while (out.length < n) {
      const i = broken ? p.repairs[0] : p.placed;
      if (i === undefined || i >= all.length) break;
      const c = BP.cost(all[i][3]);
      if (c && st[c] < 1) { this.short = c; break; }
      if (c) st[c]--;
      out.push(all[i]); broken ? p.repairs.shift() : p.placed++;
    }
    this.touch();
    return out.length ? { p, blocks: out } : null;
  }
  finish(p, by) {
    if (p.done || p.placed < this.size(p)) return;
    p.done = true; this.short = null;
    this.news(`${this.label(p)} is finished!${by ? ` ${by} laid the last block.` : ''}`, 6); if (by) this.rep(by, 3); this.bridge.do('event', { kind: 'festival', town: this.id });
  }
  async inspect() { // find holes in finished buildings
    for (const p of this.state.projects.filter(p => p.done)) {
      const all = this.absolute(p);
      const miss = await this.bridge.op('missing', { blocks: all.map(b => b.slice(0, 3)) }).catch(() => []);
      p.repairs = miss.filter(i => BP.cost(all[i][3]));
    }
    this.touch();
  }
  deposit(name, items) {
    const sum = {}; let pay = 0;
    for (const [item, n] of Object.entries(items)) { const m = MATERIALS[item]; if (!m) continue; const u = m[1] * n; this.state.stock[m[0]] += u; sum[m[0]] = (sum[m[0]] || 0) + u; pay += u * PAY[m[0]]; }
    pay = Math.min(Math.round(pay), this.state.treasury); this.state.treasury -= pay; this.gold(name, pay); this.person(name).given += Object.values(sum).reduce((a, b) => a + b, 0);
    this.touch();
    return { sum, pay };
  }

  // ---- money ----
  pay(from, to, n) {
    const a = this.known(from), b = this.known(to);
    if (!b) return 'Nobody here goes by that name.';
    if (a === b) return 'Paying yourself changes nothing.';
    if (!Number.isInteger(n) || n < 1) return 'Use a whole number of gold.';
    if (a.gold < n) return `You only have ${a.gold} gold.`;
    a.gold -= n; b.gold += n; this.touch();
    if (b.citizen) { this.relate(from, to, Math.min(12, 1 + Math.floor(n / 5))); this.remember(b.name, `${from} gave me ${n} gold`, 5); }
    return null;
  }
  fillJobs() {
    while (this.state.jobs.length < 3 && this.state.treasury >= 10) {
      const hard = Math.random() * Math.random(), [item, count, gold] = JOBS[Math.floor(hard * JOBS.length)];
      if (this.state.jobs.some(j => j.item === item)) continue;
      const reward = Math.min(gold, this.state.treasury); this.state.treasury -= reward; // set aside now, so it is always there to pay
      const by = this.roster[Math.floor(Math.random() * this.roster.length)].name;
      this.state.jobs.push({ id: ++this.state.jobSeq, item, count, reward, by });
    }
    this.touch();
  }
  taxes() {
    let got = 0;
    for (const p of Object.values(this.state.people)) if (p.gold > 40 && (p.citizen || (this.main && this.online.has(low(p.name))))) { const t = Math.floor(p.gold * this.state.tax / 100); p.gold -= t; got += t; }
    const income = 60 + 25 * this.state.projects.filter(p => p.done).length;
    this.state.treasury += got + income; this.touch();
    return got;
  }

  // ---- justice ----
  cell() { const j = this.state.projects.find(p => p.type === 'jail'); return { x: j.x, y: j.y + 1, z: j.z - 2 }; }
  jail(name, minutes) { const p = this.person(name); p.jailUntil = Date.now() + minutes * 60000; p.crimes++; this.touch(); this.holdPrisoner(name); }
  holdPrisoner(name) { if (this.member(name)) this.emit('prisoner', name); else this.bridge.do('jail', { player: name, ...this.cell() }); }
  free(name) { const p = this.known(name); if (!p?.jailUntil) return false; delete p.jailUntil; this.touch(); this.bridge.do('unjail', { player: p.name }); return true; }
  releaseDue() { for (const p of Object.values(this.state.people)) if (p.jailUntil && p.jailUntil <= Date.now()) { this.free(p.name); this.news(`${p.name} has served their time and walks free.`, 2); } else if (p.jailUntil && this.member(p.name)) this.holdPrisoner(p.name); }

  // ---- elections ----
  get humanGovernor() { return !this.known(this.state.governor)?.citizen; }
  vote(voter, name) {
    const e = this.state.election; if (!e) return 'There is no election right now.';
    const c = e.candidates.find(x => low(x) === low(name)); if (!c) return `Candidates: ${e.candidates.join(', ')}`;
    const changed = !!e.votes[low(voter)]; e.votes[low(voter)] = c; this.touch();
    return { c, changed };
  }
  tally() { const e = this.state.election, t = Object.fromEntries(e.candidates.map(c => [c, 0])); for (const c of Object.values(e.votes)) if (c in t) t[c]++; return t; }
}
module.exports = { Town, LAWS, SHOP, MATERIALS, low, clamp };
