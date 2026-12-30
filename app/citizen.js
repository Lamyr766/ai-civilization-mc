// One bot: a single life cycle (connect, live, reconnect) and the skills it can really perform in the world.
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { config } = require('./config');
const { MATERIALS } = require('./town');
const BP = require('./blueprints');
const L = require('./llm');
const { obj, str, pick } = L;
const wait = ms => new Promise(f => setTimeout(f, ms));
const rand = a => a[Math.floor(Math.random() * a.length)];
const KIT = ['iron_pickaxe', 'iron_axe', 'iron_sword', 'iron_shovel'];
const DID = { cut: ['wood'], mined: ['stone', 'ore'], hunted: ['food'], harvested: ['food'] };
const LABEL = { chop: 'cutting wood', mine: 'mining', farm: 'working the farm', hunt: 'hunting', build: 'building', patrol: 'on patrol', explore: 'exploring', trade: 'making a deal', talk: 'chatting', scheme: 'up to something', rest: 'resting', defend: 'defending the town', follow: 'keeping someone company', come: 'on the way over', jail: 'in jail', learn: 'learning a trade', play: 'playing', caravan: 'on a trade journey', spy: 'on a secret errand', raid: 'marching to war' };

/** The route planner looks at every block many times over. Remembering them for the length of one search makes planning several times cheaper. */
class Paths extends Movements {
  clearCollisionIndex() { super.clearCollisionIndex(); this.seen = new Map(); }
  getBlock(pos, dx, dy, dz) {
    if (!pos) return super.getBlock(pos, dx, dy, dz);
    const k = ((Math.floor(pos.x + dx) & 4095) * 4096 + (Math.floor(pos.z + dz) & 4095)) * 512 + pos.y + dy + 64, m = this.seen ||= new Map(); let e = m.get(k);
    if (!e) { const b = super.getBlock(pos, dx, dy, dz); if (!b.position) return b; m.set(k, e = { b, h: b.height }); } // blocks not loaded yet may still arrive
    e.b.height = e.h; return e.b; // the planner raises this on blocks it means to build on
  }
}

class Citizen {
  constructor(info, crew) {
    this.update(info); this.crew = crew; this.town = crew.town; this.bridge = crew.town.bridge;
    this.online = false; this.want = false; this.doing = 'away'; this.why = ''; this.tries = 0; this.run = 0; this.life = 0; this.orders = []; this.bad = new Map(); this.lastTalk = 0; this.fails = 0;
  }
  update(info) { this.info = info; for (const k of ['name', 'role', 'color', 'work']) this[k] = info[k]; }
  get child() { return this.info.age < 16; }
  // ---- life cycle: exactly one connection and one retry timer at a time ----
  start() { this.want = true; if (!this.bot && !this.timer) this.connect(); }
  stop() { this.want = false; clearTimeout(this.timer); this.timer = null; this.run++; this.dropOrders(); const b = this.bot; this.bot = null; this.online = false; this.doing = 'away'; try { b?.quit(); } catch { /* already gone */ } }
  retry() { if (!this.want || this.timer) return; const ms = Math.min(60000, 3000 * 1.6 ** this.tries++); this.timer = setTimeout(() => { this.timer = null; this.connect(); }, ms); }
  async connect() {
    if (!this.want || this.bot) return;
    try { await this.bridge.op('expect', { player: this.name }); } catch { return this.retry(); }
    if (!this.want || this.bot) return;
    const bot = this.bot = mineflayer.createBot({ host: '127.0.0.1', port: config.gamePort, username: this.name, version: '1.21.1', auth: 'offline', viewDistance: 4, checkTimeoutInterval: 60000, hideErrors: true, logErrors: false });
    bot.loadPlugin(pathfinder);
    bot.once('spawn', () => {
      if (this.bot !== bot) return;
      this.tries = 0; this.online = true; this.setup(bot);
      const id = ++this.run, before = this.loop; // whatever they were doing before the line dropped has to wind down first, or two lives would steer one body
      this.loop = Promise.resolve(before).then(() => this.live(id)).catch(e => console.error(this.name, e.message));
    });
    bot.on('kicked', r => { this.lastKick = typeof r === 'string' ? r : JSON.stringify(r); });
    bot.on('error', () => {}); // always followed by 'end'
    bot.on('end', () => { if (this.bot !== bot) return; this.bot = null; this.online = false; this.doing = 'away'; this.run++; if (this.lastKick) { console.log(`${this.name} was disconnected: ${this.lastKick.slice(0, 200)}`); this.lastKick = null; } this.retry(); });
  }
  setup(bot) {
    const m = new Paths(bot), inTown = b => this.crew.protectedAt(b.position) ? 100 : 0;
    m.allowParkour = false; m.maxDropDown = 4; m.infiniteLiquidDropdownDistance = false; /* diving off a cliff into water below too often misses the water */ m.allow1by1towers = true; m.liquidCost = 12;
    m.exclusionAreasBreak = [inTown]; m.exclusionAreasPlace = [inTown];
    bot.pathfinder.setMovements(m); bot.pathfinder.thinkTimeout = 4000; bot.pathfinder.tickTimeout = 8;
    this.bridge.do('kit', { player: this.name, items: this.child ? ['wooden_hoe'] : KIT });
    bot._client.removeAllListeners('update_light'); // nobody here reads light levels, and unpacking them is costly
    bot.on('physicsTick', () => this.float(bot)); bot.on('breath', () => { if (bot.oxygenLevel < 6) this.rescue(bot); }); let hp = 20;
    bot.on('health', () => { const hurt = bot.health < hp - .5; hp = bot.health; if (hurt && bot.health > 0) this.hurt(bot); });
    bot.on('death', () => { this.died = true; this.town.remember(this.name, 'I nearly died out there', 7); });
  }
  distance(x, z) { const p = this.bot?.entity?.position; return p ? Math.hypot(p.x - x, p.z - z) : 1e9; }
  /** Swimming citizens keep their head up. The pathfinder only does that while it has a path to walk. */
  float(bot) {
    const wet = !!bot.entity?.isInWater;
    if (wet && !bot.pathfinder.isMoving()) { bot.setControlState('jump', true); this.afloat = true; }
    else if (this.afloat && !wet) { this.afloat = false; if (!bot.pathfinder.isMoving()) bot.setControlState('jump', false); }
  }
  hurt(bot) {
    if (this.bot !== bot) return;
    const head = bot.blockAt(bot.entity.position.offset(0, 1.6, 0));
    if (bot.entity.isInLava || head?.boundingBox === 'block') return this.rescue(bot);
    if (this.child || this.fighting || this.attacked || !this.foe(6)) return;
    this.attacked = true; bot.pathfinder.setGoal(null); // whoever is walking stops and fights back
  }
  /** Buried, burning or out of breath: pull them out. */
  async rescue(bot) {
    if (this.bot !== bot || this.saving || this.sentence) return; this.saving = true; const p = bot.entity.position;
    try { if (bot.entity.isInLava) await this.sendHome(); else await this.bridge.op('walkTo', { player: this.name, x: Math.floor(p.x), z: Math.floor(p.z) }); await wait(1500); } catch { /* gone already */ } finally { this.saving = false; }
  }
  order(action, who, minutes) { const jail = action !== 'jail' && this.orders.find(o => o.action === 'jail'); this.dropOrders(); this.orders = [...(jail ? [jail] : []), { action, who, minutes }]; this.stopNow(); }
  /** Forget orders not yet begun, and tell the realm not to wait for them. */
  dropOrders() { const r = this.crew.realm; for (const o of this.orders.splice(0)) { if (/^(caravan|spy)$/.test(o.action)) r?.busy.delete(this.town.id); if (o.action === 'raid') r?.raiderDone(this, false); } }
  stopNow() { this.interrupt = true; try { this.bot?.pathfinder.setGoal(null); } catch { /* not moving */ } }

  // ---- the loop ----
  async live(id) {
    this.life = id; this.claim = null; this.attacked = false;
    await wait(1500 + Math.random() * 3000);
    while (this.run === id) {
      let a;
      try {
        this.away = false; this.interrupt = false; this.died = false; this.attacked = false;
        await this.needs();
        if (this.run !== id) return;
        a = this.sentence ? { action: 'jail' } : this.orders.shift() || await this.decide();
        if (this.run !== id) return;
        this.doing = LABEL[a.action] || a.action; this.why = a.why || '';
        const t0 = Date.now(), res = await this.perform(a);
        if (res) this.town.remember(this.name, res, 2);
        this.fails = res === false && !this.interrupt ? this.fails + 1 : 0;
        if (Date.now() - t0 < 3000) await wait(3000); // never spin
      } catch (e) {
        if (this.run !== id) return;
        this.fails++; if (process.env.AICIV_DEBUG) console.log(`${this.name} ${a?.action}: ${e.message}`);
        await wait(2000);
      }
      if (this.fails >= 3 && this.run === id) { this.fails = 0; this.bad.clear(); await this.sendHome(); } // stuck somewhere silly
      await wait(500 + Math.random() * 1500);
    }
  }
  async needs() {
    const s = this.town.state;
    if ((this.bot.food < 14 || this.bot.health < 12) && s.stock.food >= 1) { s.stock.food--; await this.bridge.op('heal', { player: this.name }); }
  }
  choices() {
    const t = this.town, s = t.state, w = { ...this.work, rest: 1 }, night = t.night;
    if (Date.now() < t.raidUntil) return !this.child && (w.patrol || w.hunt || w.mine || w.explore) ? { defend: 50 } : { rest: 5 };
    if (this.child) { const k = { play: 4, rest: 1 }; if (this.crew.awake().length > 1) k.talk = 1; if (this.info.mentor && t.member(this.info.mentor)) k.learn = 6; if (this.info.age >= 12 && s.projects.some(p => p.type === 'farm' && p.done)) k.farm = 2; return night ? { rest: 5, ...(k.talk && { talk: 1 }) } : k; }
    if (night) { for (const k of ['chop', 'mine', 'hunt', 'explore', 'farm']) delete w[k]; w.rest = 4; w.talk = 4; if (w.patrol) w.patrol *= 3; }
    if (s.stock.food > 150 && Object.keys(w).length > 2) delete w.hunt; // the larder is full
    const canBuild = s.projects.some(p => p.repairs.length) || (t.active && !(t.short && s.stock[t.short] < 1));
    if (canBuild) w.build = (w.build || 0) + 3; else delete w.build;
    if (!s.projects.some(p => p.type === 'farm' && p.done)) delete w.farm;
    if (!night) {
      if (s.stock.wood < 200) w.chop = (w.chop || 0) + 4; if (s.stock.stone < 150) w.mine = (w.mine || 0) + 3; if (s.stock.ore < 15) w.mine = (w.mine || 0) + 2;
      if (t.short && s.stock[t.short] < 1) { const k = t.short === 'wood' ? 'chop' : 'mine'; w[k] = (w[k] || 0) + 12; } // the builders are standing around waiting
      if (s.stock.food < 25) { w.hunt = (w.hunt || 0) + 3; if (w.farm) w.farm += 3; }
    }
    if (this.crew.awake().length > 1) w.talk = (w.talk || 0) + 1; else { delete w.talk; delete w.trade; }
    return w;
  }
  async decide() {
    const w = this.choices(), keys = Object.keys(w), t = this.town;
    const instinct = () => { let r = Math.random() * keys.reduce((a, k) => a + w[k], 0); return { action: keys.find(k => (r -= w[k]) < 0) || 'rest' }; };
    if (w.defend === 50 || keys.length === 1 || L.status().queued > 5) return instinct();
    if (Math.random() < (L.status().avgMs > 5000 ? .6 : 0) + (this.town.main && !this.child ? 0 : .5)) return instinct(); // slow AI: keep the town moving
    this.doing = 'thinking'; this.why = '';
    try {
      const others = this.crew.awake().filter(c => c !== this);
      const r = await L.ask('plan', this.crew.society.brief(this.info),
        `What you remember:\n${t.recall(this.name, '', 5).join('\n') || 'You have just arrived.'}\n\nThings you could do now: ${keys.map(k => `${k}${w[k] >= 5 ? ' (suits you or is badly needed)' : ''}`).join(', ')}.\nPeople around: ${others.map(c => c.name).join(', ') || 'nobody'}.\nChoose one. "with" is only for talk or trade. "why" is your private reason in under 12 words.`,
        obj({ action: pick(keys), with: pick('nobody', others.map(c => c.name)), why: str(110) }), 70);
      // A small model tends to pick the same thing forever, so instinct still gets a say.
      return Math.random() < .25 ? instinct() : { action: r.action, who: r.with, why: r.why };
    } catch { return instinct(); }
  }
  perform(a) { return this['do_' + a.action]?.(a) ?? false; }
  /** May the current activity go on? Not after a reconnect: that is a new life. */
  ok() { return this.online && this.life === this.run && !this.interrupt && !this.died; }

  // ---- movement ----
  async go(goal, ms = 30000) {
    for (const end = Date.now() + ms; ;) {
      try { return await this.walk(goal, end - Date.now()); }
      catch (e) { if (!this.attacked || !this.ok()) throw e; await this.fightBack(); if (Date.now() > end || !this.ok()) throw e; }
    }
  }
  /** Walk to a goal. When a plan only covers part of the way, walk that part and plan again, for as long as it brings them closer. */
  async walk(goal, ms) {
    const bot = this.bot, end = Date.now() + ms, off = []; let timer;
    const on = (e, f) => { bot.on(e, f); off.push(() => bot.removeListener(e, f)); }, left = () => goal.heuristic(bot.entity.position.floored());
    try {
      await new Promise((res, rej) => {
        let plan = null, best = left(), spot = bot.entity.position.clone(), since = Date.now(); const fail = m => rej(new Error(m));
        on('goal_reached', g => { if (g === goal) res(); }); on('goal_updated', g => { if (g !== goal) fail('called away'); });
        on('path_update', r => { plan = r.status; }); on('path_reset', () => { plan = null; }); on('path_stop', () => fail('stopped'));
        on('end', () => fail('disconnected')); on('death', () => fail('died'));
        timer = setInterval(() => {
          const now = Date.now(), p = bot.entity.position, f = bot.pathfinder; if (now > end) return fail('took too long');
          if (f.isMoving() || f.isMining() || f.isBuilding()) { if (p.distanceTo(spot) > 1 || !f.isMoving()) { spot = p.clone(); since = now; } else if (now - since > 9000) fail('stuck'); return; }
          since = now; if (!plan || plan === 'partial') return; // still thinking
          if (plan === 'success') return res();
          const d = left(); if (d > best - 2) return fail('no way through'); best = d; plan = null; f.setGoal(goal);
        }, 200);
        bot.pathfinder.setGoal(goal);
      });
    } finally { clearInterval(timer); off.forEach(f => f()); try { bot.pathfinder.setGoal(null); } catch { /* disconnected */ } }
  }
  /** Keep following someone. Setting the same goal again would make them stutter. */
  tail(e, r) { if (this.bot.pathfinder.goal?.entity !== e) this.bot.pathfinder.setGoal(new goals.GoalFollow(e, r), true); }
  near(x, z, r = 3) { return new goals.GoalNearXZ(x, z, r); }
  async goHome() {
    const s = this.town.state.projects.find(p => p.type === 'storehouse' && p.done), c = this.town.state.center, x = s ? s.x : c.x + 4, z = s ? s.z + 9 : c.z + 4;
    if (this.distance(x, z) < 6) return;
    try { await this.reach(x, z, 4, 45000); } catch { if (this.online) await this.sendHome(); }
  }
  /** Go somewhere that may be far off: the long part in short legs. */
  async reach(x, z, r, ms) { const end = Date.now() + ms; if (this.distance(x, z) > 40) await this.travel(x, z, ms); if (!this.ok()) throw new Error('called away'); return this.go(this.near(x, z, r), Math.max(3000, end - Date.now())); }
  async sendHome() { const c = this.town.state.center; await this.bridge.op('tp', { player: this.name, x: c.x + 4 + Math.floor(Math.random() * 3), y: c.y + 1, z: c.z + 5 }); await wait(500); }
  /** Seeds, saplings, wool and spare dirt would slowly fill the bag until nothing useful fits. */
  junk() { const n = {}; for (const i of this.bot?.inventory.items() || []) n[i.name] = (n[i.name] || 0) + i.count; return Object.keys(n).filter(k => !MATERIALS[k] && !/_(pickaxe|axe|sword|shovel|hoe|helmet|chestplate|leggings|boots)$/.test(k) && (k !== 'dirt' || n[k] > 128)); }
  async deliver(verb) {
    if (!this.online || this.life !== this.run || this.died) return false;
    await this.goHome(); const who = this.name;
    const got = await this.bridge.op('drain', { player: who, items: [...Object.keys(MATERIALS), ...this.junk()] }), r = this.town.deposit(who, got);
    this.bridge.do('kit', { player: who, items: this.child ? ['wooden_hoe'] : KIT }); // swap worn-out tools
    const own = DID[verb], part = f => Object.entries(r.sum).filter(([k]) => own.includes(k) === f).map(([k, n]) => `${n} ${k}`).join(' and '), mine = part(true), rest = part(false);
    const txt = [mine && `${verb} ${mine}`, rest && `brought back ${rest}`].filter(Boolean).join(' and ');
    if (!txt) return false;
    this.town.feed('work', `${txt} for the town (+${r.pay} gold)`, who);
    return `I ${txt} for the town and earned ${r.pay} gold`;
  }
  async outskirts() { // walk somewhere new outside town, onwards rather than back through it
    const c = this.town.state.center, p = this.bot.entity.position, out = Math.hypot(p.x - c.x, p.z - c.z) > BP.TOWN_RADIUS;
    const a = out ? Math.atan2(p.z - c.z, p.x - c.x) + Math.random() * 1.6 - .8 : Math.random() * Math.PI * 2, d = BP.TOWN_RADIUS + 15 + Math.random() * 40;
    return this.travel(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, 50000);
  }

  // ---- gathering ----
  find(ids, dist, filter = () => true) {
    const now = Date.now(); if (this.bad.size > 200) for (const [k, t] of this.bad) if (t < now) this.bad.delete(k);
    return this.scan(ids, dist, 120)
      .filter(p => !this.crew.protectedAt(p) && !((this.bad.get(String(p)) || 0) > now) && filter(p));
  }
  async dig(pos, tool) {
    const b = this.bot.blockAt(pos); if (!b || b.name === 'air') return false;
    const it = this.bot.inventory.items().find(i => i.name.endsWith(tool)); if (it && this.bot.heldItem !== it) await this.bot.equip(it, 'hand');
    if (!this.bot.canDigBlock(b)) return false;
    let timer; try { await Promise.race([this.bot.dig(b, true), new Promise((_, r) => { timer = setTimeout(() => { try { this.bot.stopDigging(); } catch { /* done */ } r(new Error('dig stalled')); }, 12000); })]); } finally { clearTimeout(timer); }
    return true;
  }
  async collect() {
    for (let i = 0; i < 6 && this.ok(); i++) {
      const me = this.bot.entity.position, e = Object.values(this.bot.entities).filter(e => e.name === 'item' && e.position.distanceTo(me) < 8).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0];
      if (!e) return; const p = e.position.floored();
      try { await this.go(new goals.GoalNear(p.x, p.y, p.z, 1), 4000); await wait(250); } catch { return; }
      if (!this.ok()) return; if (this.bot.entities[e.id] && this.bot.entity.position.distanceTo(e.position) < 1.6) await wait(500);
    }
  }
  /** Nearest blocks of these kinds. Reads the block numbers straight from the map: the library builds a full object for each of thousands of blocks, which held everyone up. */
  scan(ids, dist, count) {
    const bot = this.bot, me = bot.entity.position.floored(), want = new Set(ids), kinds = bot.registry.blocksByStateId, is = s => want.has(kinds[s]?.id), min = bot.game.minY, near = [], out = [];
    for (let cx = me.x - dist >> 4; cx <= me.x + dist >> 4; cx++) for (let cz = me.z - dist >> 4; cz <= me.z + dist >> 4; cz++) {
      const col = bot.world.getColumn(cx, cz); if (!col) continue;
      for (let i = Math.max(0, me.y - dist - min >> 4); i <= me.y + dist - min >> 4; i++) {
        const s = col.sections[i]; if (!s || s.palette && !s.palette.some(is)) continue;
        const at = new Vec3(cx * 16, i * 16 + min, cz * 16), gap = (p, a) => Math.max(a - p, p - a - 15, 0); near.push({ s, at, d: Math.hypot(gap(me.x, at.x), gap(me.y, at.y), gap(me.z, at.z)) });
      }
    }
    for (const { s, at, d } of near.sort((a, b) => a.d - b.d)) {
      if (d > dist || out.length >= count) break;
      for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) if (is(s.get({ x, y, z }))) { const p = at.offset(x, y, z); if (p.distanceTo(me) <= dist) out.push(p); }
    }
    return out.sort((a, b) => a.distanceTo(me) - b.distanceTo(me)).slice(0, count);
  }
  /** Can this log be reached from the ground? Going after treetops ends in long climbs and long falls. */
  low(p) { for (let d = 1; d < 7; d++) { const b = this.bot.blockAt(p.offset(0, -d, 0)); if (!b) return false; if (b.boundingBox === 'block' && !/_(log|leaves)$/.test(b.name)) return true; } return false; }
  /** The handiest of these spots: close by, and not high up a tree. */
  next(spots, ids) {
    const me = this.bot.entity.position, far = p => p.distanceTo(me) + Math.max(0, p.y - me.y - 3) * 3;
    return spots.filter(p => !this.bad.has(String(p)) && !this.crew.claimed(p, this) && ids.includes(this.bot.blockAt(p)?.type)).sort((a, b) => far(a) - far(b))[0];
  }
  async gather(ids, tool, goal, ms, filter) {
    const end = Date.now() + ms, known = this.crew.known; let n = 0, moved = 0, misses = 0, spots = [], from = null, tip = true;
    try {
      while (n < goal && Date.now() < end && this.ok() && misses < 5) {
        if (this.attacked) await this.fightBack(); if (!this.ok()) break; if (this.bot.health < 8) await this.needs(); if (!this.ok()) break;
        const me = this.bot.entity.position; let p = from && from.distanceTo(me) < 16 && this.next(spots, ids);
        if (!p) { spots = this.find(ids, 64, filter); from = me.clone(); p = this.next(spots, ids); } // looking around is slow, so remember what was seen
        if (!p) {
          if (moved++ >= 3) break; const k = tip && known[tool]; tip = false;
          if (k && this.distance(k.x, k.z) > 24) await this.travel(k.x, k.z, 50000); else await this.outskirts(); continue; // first try where the others found some
        }
        if (this.distance(p.x, p.z) > 28 && await this.travel(p.x, p.z, 40000)) { from = null; continue; }
        this.claim = p;
        try {
          if (!this.bot.canDigBlock(this.bot.blockAt(p))) await this.go(new goals.GoalGetToBlock(p.x, p.y, p.z), 15000).catch(e => { if (!this.bot?.canDigBlock(this.bot.blockAt(p))) throw e; });
          if (await this.dig(p, tool)) { n++; misses = 0; known[tool] = p; } else throw new Error('out of reach');
        } catch { misses++; this.bad.set(String(p), Date.now() + 5 * 60000); }
        if (n && n % 4 === 0 && !misses) await this.collect();
      }
      if (this.ok()) await this.collect();
    } finally { this.claim = null; }
    return n;
  }
  ids(re) { return this.bot.registry.blocksArray.filter(b => re.test(b.name)).map(b => b.id); }
  async do_chop() { await this.gather(this.ids(/^(oak|spruce|birch|jungle|acacia|dark_oak|cherry)_log$/), '_axe', 14, 150000, p => this.low(p)); return this.deliver('cut'); }
  async do_mine() { await this.gather(this.ids(/^(stone|andesite|diorite|granite|deepslate|(deepslate_)?(coal|iron|copper|gold)_ore)$/), '_pickaxe', 28, 170000, p => p.y > 30); return this.deliver('mined'); }
  async do_farm() {
    const f = this.town.state.projects.find(p => p.type === 'farm' && p.done); if (!f) return false;
    await this.reach(f.x, f.z + 6, 2, 40000);
    const crops = this.town.absolute(f).filter(b => b[3].startsWith('wheat')), wheat = this.bot.registry.blocksByName.wheat; let cut = 0;
    for (const [x, y, z] of crops.sort(() => Math.random() - .5)) {
      if (!this.ok() || cut >= 16) break;
      const v = new Vec3(x, y, z), b = this.bot.blockAt(v); if (b?.type !== wheat.id || b.metadata !== 7) continue;
      try { if (this.bot.entity.position.distanceTo(v) > 4) await this.go(new goals.GoalNear(x, y, z, 2), 8000); if (await this.dig(v, '_hoe')) cut++; } catch { /* next one */ }
    }
    if (cut) await this.collect();
    for (let i = 0; i < 4 && this.ok(); i++) { this.bot.swingArm(); await this.bridge.op('grow', { blocks: crops.map(c => c.slice(0, 3)) }); await wait(2500); }
    return cut ? this.deliver('harvested') : 'I tended the wheat';
  }

  // ---- fighting ----
  async fight(test, range, ms, max = Infinity) {
    if (!this.ok()) return 0;
    const end = Date.now() + ms, sword = this.bot.inventory.items().find(i => i.name.endsWith('_sword')), given = new Set(); let kills = 0;
    this.fighting = true;
    try {
      if (sword) await this.bot.equip(sword, 'hand');
      while (kills < max && Date.now() < end && this.ok()) {
        const e = this.foe(range, e => !given.has(e.id) && test(e)); if (!e) break;
        this.bot.pathfinder.setGoal(new goals.GoalFollow(e, 1), true); let hits = 0;
        for (let i = 0; i < 30 && this.ok() && this.bot.entities[e.id]; i++) {
          if (i > 15 && !hits) break; // can't get to it
          if (e.position.distanceTo(this.bot.entity.position) < 3.4) { await this.bot.lookAt(e.position.offset(0, (e.height || 1) * .7, 0), true).catch(() => {}); if (!this.ok()) break; this.bot.attack(e); hits++; }
          await wait(650);
          if (this.ok() && this.bot.health < 8 && !this.enemy(e)) await this.needs(); // a bite to eat between blows, but not in a duel
        }
        if (!this.bot) break; if (!this.bot.entities[e.id]) { if (hits) kills++; } else if (!hits) given.add(e.id);
      }
    } finally { this.fighting = false; try { this.bot?.pathfinder.setGoal(null); } catch { /* disconnected */ } }
    return kills;
  }
  /** The nearest creature that matters, hostile ones unless told otherwise. */
  foe(range, test = e => this.hostile(e)) { const me = this.bot.entity.position; return Object.values(this.bot.entities).filter(e => e !== this.bot.entity && test(e) && e.position.distanceTo(me) < range).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0]; }
  async fightBack() { this.attacked = false; await this.fight(e => this.hostile(e), 8, 12000); }
  enemy(e) { return e.type === 'player' && !!this.crew.realm?.isEnemy(this.town.id, e.username); }
  hostile(e) { return this.enemy(e) || e.type === 'hostile' && !/enderman|creeper|zombified/.test(e.name); }
  async do_hunt() {
    const prey = e => /^(cow|pig|sheep|chicken|rabbit)$/.test(e.name); const wild = e => prey(e) && !this.crew.protectedAt(e.position);
    const end = Date.now() + 110000; let bag = 0, moved = 0; // five animals fill a bag, and each is picked up where it falls
    while (bag < 5 && Date.now() < end && this.ok()) { if (await this.fight(wild, 48, 25000, 1)) { bag++; if (this.ok()) await this.collect(); } else if (moved++ < 3 && this.ok()) await this.outskirts(); else break; }
    return this.deliver('hunted');
  }
  async do_patrol() {
    const c = this.town.state.center, r = 30; let k = 0;
    for (const [x, z] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) { if (!this.ok()) break; await this.go(this.near(c.x + x * r, c.z + z * r, 4), 30000).catch(() => {}); k += await this.fight(e => this.hostile(e), 18, 20000); }
    if (k) { this.town.gold(this.name, k * 3); this.town.rep(this.name, 1); return `I killed ${k} monster${k > 1 ? 's' : ''} on patrol`; }
    return 'I walked the walls and all was quiet';
  }
  async do_defend() {
    const c = this.town.state.center; if (this.distance(c.x, c.z) > 40) await this.sendHome();
    const k = await this.fight(e => this.hostile(e), 48, 40000); if (!k) { await this.go(this.near(c.x + Math.random() * 40 - 20, c.z + Math.random() * 40 - 20, 4), 15000).catch(() => {}); return null; }
    this.town.rep(this.name, 1); return `I fought off ${k} raider${k > 1 ? 's' : ''}`;
  }

  // ---- town life ----
  async do_build() {
    const t = this.town; let placed = 0, p = null; const end = Date.now() + 100000;
    while (this.ok() && Date.now() < end) {
      if (this.attacked) { await this.fightBack(); if (!this.ok()) break; }
      const job = t.takeWork(3); if (!job) { const q = t.active; if (q && q.placed >= t.size(q) && !this.crew.all.some(c => c !== this && c.doing === LABEL.build)) t.finish(q, this.name); break; } // whoever laid the last block may have dropped off before saying so
      if (job.p !== p) { p = job.p; const side = rand([[8, 0], [-8, 0], [0, 9], [0, -9]]); if (this.distance(p.x, p.z) > 11) await this.reach(p.x + side[0], p.z + side[1], 2, 40000).catch(() => this.bridge.op('walkTo', { player: this.name, x: p.x + side[0], z: p.z + side[1] })); } // onto the surface: beside a hill, floor height is inside the rock
      const [x, y, z] = job.blocks[0]; await this.bot?.lookAt(new Vec3(x + .5, y + .5, z + .5)).catch(() => {});
      await this.bridge.op('place', { blocks: job.blocks, by: this.name });
      placed += job.blocks.length; t.finish(p, this.name); await wait(900);
    }
    if (!placed) return false;
    const pay = Math.min(t.state.treasury, Math.round(placed / 5)); t.state.treasury -= pay; t.gold(this.name, pay); t.person(this.name).given += placed;
    return `I placed ${placed} blocks on ${t.label(p)}`;
  }
  async do_explore() {
    const q = this.bot.entity.position.clone(); await this.outskirts(); if (this.ok()) await this.outskirts();
    if (!this.ok() || this.distance(q.x, q.z) < 10) return false; const b = this.bot.blockAt(this.bot.entity.position), biome = b?.biome?.name?.replace(/_/g, ' '); this.town.gold(this.name, 3);
    return `I explored ${biome ? 'the ' + biome : 'the wilds'} near ${Math.round(this.bot.entity.position.x)}, ${Math.round(this.bot.entity.position.z)}`;
  }
  partner(name) {
    const o = this.crew.awake().filter(c => c !== this && !c.away && c.doing !== 'in jail'), me = this.info, dear = [me.spouse, me.crush, me.mentor, ...(me.parents || [])];
    if (Math.random() < .4) { const d = o.filter(c => this.distanceTo(c) < 90 && (dear.includes(c.name) || c.info.parents?.includes(this.name))); if (d.length) return rand(d); }
    return o.find(c => c.name === name && this.distanceTo(c) < 90) || o.sort((a, b) => this.distance(a.bot.entity.position.x, a.bot.entity.position.z) - this.distance(b.bot.entity.position.x, b.bot.entity.position.z))[Math.floor(Math.random() * Math.min(3, o.length))]; }
  /** Walk up to someone who may be on the move. True once they're face to face. */
  async meet(c) {
    for (let i = 0; i < 4 && this.ok() && c.online && this.distanceTo(c) > 5; i++) { const p = c.bot.entity.position; await this.go(new goals.GoalNear(p.x, p.y, p.z, 2), 15000).catch(() => {}); }
    if (!this.ok() || !c.online || this.distanceTo(c) > 12) return false;
    await this.bot.lookAt(c.bot.entity.position.offset(0, 1.6, 0)).catch(() => {}); return this.ok() && c.online;
  }
  async do_talk(a) { const c = this.partner(a.who); if (!c) return false; if (Date.now() - this.lastTalk < 60000) return this.do_rest(); if (!await this.meet(c)) return null; this.lastTalk = c.lastTalk = Date.now(); await this.crew.society.converse(this, c); return null; }
  async do_trade(a) {
    const c = this.partner(a.who), t = this.town; if (!c) return false; if (!await this.meet(c)) return null;
    const n = 3 + Math.floor(Math.random() * 12), buyer = t.person(c.name); if (buyer.gold < n) return `${c.name} was too broke to buy anything`;
    t.gold(c.name, -n); t.gold(this.name, n); const good = Math.random() < .7; t.relate(this.name, c.name, good ? 3 : -4);
    t.feed('work', `sold something to ${c.name} for ${n} gold`, this.name); t.remember(c.name, `${this.name} sold me ${good ? 'something useful' : 'junk'} for ${n} gold`, 3); return `I sold ${c.name} ${good ? 'a fair bargain' : 'some junk'} for ${n} gold`;
  }
  async do_scheme() {
    const t = this.town; if (Math.random() < .5) { const v = this.partner(); if (!v) return false; if (!await this.meet(v)) return null; return `I overheard ${v.name}: ${t.recall(v.name, '', 1)[0] || 'nothing useful'}`; }
    await this.goHome(); const n = Math.min(t.state.treasury, 5 + Math.floor(Math.random() * 16)); if (!n) return false; t.state.treasury -= n; t.gold(this.name, n);
    const seen = this.crew.awake().find(c => c !== this && c.bot.entity.position.distanceTo(this.bot.entity.position) < 24 && Math.random() < .5);
    if (seen) { t.remember(seen.name, `I caught ${this.name} stealing ${n} gold from the treasury`, 8); t.relate(seen.name, this.name, -15); this.crew.society.accuse(this.name, `stole ${n} gold from the treasury, as ${seen.name} saw`); return `${seen.name} saw me take ${n} gold`; }
    return `I quietly took ${n} gold from the treasury`;
  }
  async do_rest() {
    const t = this.town, home = t.homeOf(this.info), inn = t.state.projects.find(p => p.type === 'tavern' && p.done), c = t.state.center;
    const spot = t.night && home ? [home.x, home.z + 1] : inn && Math.random() < .5 ? [inn.x, inn.z + 3] : [c.x + Math.random() * 10 - 5, c.z + 5];
    await this.reach(...spot, 1, 40000).catch(() => {}); for (let n = 0; n < (t.night ? 10 : 5) && this.ok(); n++) { await wait(3000); if (this.attacked && this.ok()) await this.fightBack(); if (Math.random() < .3) this.bot?.look(Math.random() * 6.28, 0).catch(() => {}); } return null;
  }
// ---- childhood ----
  async do_learn() {
    const m = this.crew.get(this.info.mentor); if (!m?.online || m.away || this.distanceTo(m) > 60) return this.do_play();
    const end = Date.now() + 50000;
    while (this.ok() && m.online && !m.away && Date.now() < end) { const e = this.bot.players[m.name]?.entity; if (e && this.crew.protectedAt(e.position)) { this.tail(e, 2); if (Math.random() < .3) this.bot.swingArm(); } else break; await wait(1500); }
    try { this.bot?.pathfinder.setGoal(null); } catch { /* disconnected */ }
    this.info.skill = (this.info.skill || 0) + 1; this.town.relate(this.name, m.name, 2); this.town.touch(); return `I watched ${m.name} work and learned a little more`;
  }
  async do_play() {
    const c = this.town.state.center, pal = this.crew.awake().find(k => k !== this && k.child);
    for (let i = 0; i < 4 && this.ok(); i++) {
      const p = pal?.bot?.entity?.position, x = (p ? p.x : c.x) + Math.random() * 14 - 7, z = (p ? p.z : c.z) + Math.random() * 14 - 7; await this.go(this.near(x, z, 1), 12000).catch(() => {});
      if (this.bot) { this.bot.setControlState('jump', true); await wait(900); this.bot?.setControlState('jump', false); }
    }
    if (pal) this.town.relate(this.name, pal.name, 3); return pal ? `I played with ${pal.name}` : 'I played by the fountain';
  }

  // ---- journeys to the other town ----
  distanceTo(c) { const p = c.bot?.entity?.position; return p ? this.distance(p.x, p.z) : 1e9; }
  async travel(x, z, ms = 0) { // short legs, so a long road never stalls. On a journey without a time limit the trail helps out when it's impassable
    const end = ms ? Date.now() + ms : Infinity;
    while (this.ok() && this.distance(x, z) > 7) {
      if (Date.now() > end) return false;
      const p = this.bot.entity.position, d = this.distance(x, z), k = Math.min(1, 36 / d), nx = Math.round(p.x + (x - p.x) * k), nz = Math.round(p.z + (z - p.z) * k);
      try { await this.go(this.near(nx, nz, 4), Math.min(20000, end - Date.now())); } catch { if (ms || !this.ok()) return false; await this.bridge.op('walkTo', { player: this.name, x: nx, z: nz }); await wait(600); }
    }
    return this.ok();
  }
  async journey(id, work) {
    const r = this.crew.realm, foe = r.other(this.town.id).town.state.center; this.away = true;
    try { return await this.travel(foe.x + 5, foe.z + 9) ? await work(r) : null; } finally { r.busy.delete(this.town.id); }
  }
  async back() { const c = this.town.state.center; if (this.ok()) await this.travel(c.x + 5, c.z + 9); }
  async do_caravan() { const res = await this.journey('caravan', async r => { await wait(5000); return r.traded(this); }); await this.back(); return res; }
  async do_spy() {
    const res = await this.journey('spy', async r => { await wait(6000); return this.ok() ? r.spied(this) : null; });
    if (res === 'caught') { this.doing = LABEL.jail; await this.do_jail({ minutes: 2, cell: this.crew.realm.other(this.town.id).town.cell() }); return 'I was caught spying and thrown in their jail'; }
    await this.back(); return res;
  }
  async do_raid() {
    const r = this.crew.realm, foe = r.other(this.town.id).town; this.away = true; let alive = false, k = 0; if (!r.s.war) return null;
    try {
      const c = foe.state.center, me = this.bot.entity.position, a = Math.atan2(me.z - c.z, me.x - c.x);
      if (!await this.travel(c.x + Math.cos(a) * 46, c.z + Math.sin(a) * 46)) return 'I fell before we reached them';
      r.alarm(this.town.id); await this.travel(c.x + 6, c.z + 8); const end = Date.now() + 50000;
      while (this.ok() && r.s.war && Date.now() < end) { k += await this.fight(e => this.enemy(e), 40, 15000); await wait(800); }
      alive = this.ok();
    } finally { r.raiderDone(this, alive); }
    if (alive) await this.sendHome(); return alive ? `I came back alive from the raid on ${foe.name}` : `I fell in the raid on ${foe.name}`;
  }
  async do_follow(a) {
    const end = Date.now() + 90000; let met = false;
    while (this.ok() && Date.now() < end) { const e = this.bot.players[a.who]?.entity; if (e) { met = true; this.tail(e, 3); } else { const p = this.town.online.get(a.who.toLowerCase()); if (!p) break; await this.go(this.near(p.x, p.z, 4), 20000).catch(() => {}); } await wait(1500); }
    try { this.bot?.pathfinder.setGoal(null); } catch { /* disconnected */ } return met ? `I spent time with ${a.who}` : null;
  }
  async do_come(a) { const p = this.town.online.get(a.who.toLowerCase()); if (!p) return false; await this.go(new goals.GoalNear(p.x, p.y, p.z, 2), 45000); await wait(6000); return `I went to see ${a.who}`; }
  async do_jail(a) { // a sentence is served in full, through lost connections and deaths too
    const d = this.sentence ||= { until: Date.now() + a.minutes * 60000, minutes: a.minutes, cell: a.cell || this.town.cell() }, here = () => this.online && this.life === this.run;
    const freed = () => { const until = this.town.known?.(this.name)?.jailUntil; if (until) d.booked = true; return d.booked && !until && d.until - Date.now() > 5000; }; let pardoned = false;
    while (here() && Date.now() < d.until && !(pardoned = freed())) { if (this.bot.health > 0 && this.distance(d.cell.x, d.cell.z) > 4) await this.bridge.op('tp', { player: this.name, ...d.cell }); await wait(1000); }
    if (!here()) return null; this.sentence = null; this.interrupt = false; await this.sendHome(); return pardoned ? 'I was pardoned and let out of jail early' : `I served ${d.minutes} minutes in jail`;
  }
}

class Crew {
  constructor(town) { this.town = town; this.known = {}; this.all = town.roster.map(p => new Citizen(p, this)); this.running = false; }
  get(name) { return this.all.find(c => c.name.toLowerCase() === String(name).toLowerCase()); }
  awake() { return this.all.filter(c => c.online && c.bot?.entity); }
  near(x, z, r) { return x == null ? [] : this.awake().filter(c => c.distance(x, z) < r); }
  claimed(p, me) { return this.all.some(c => c !== me && c.claim && c.claim.distanceTo(p) < 3); }
  /** Town land, theirs or ours, is never dug up or built over by a wandering citizen. */
  protectedAt(p) { const R = BP.TOWN_RADIUS; for (const t of this.realm ? [this.realm.home, this.realm.rival] : [this.town]) { const c = t.state.center; if (c && Math.abs(p.x - c.x) < R && Math.abs(p.z - c.z) < R) return true; } return false; }
  start(delay = 0) { this.running = true; this.all.forEach((c, i) => setTimeout(() => { if (this.running && this.all.includes(c)) c.start(); }, delay + i * 1500)); }
  stop() { this.running = false; this.all.forEach(c => c.stop()); }
  /** Match the bots to the town's people after births, arrivals and deaths. */
  sync() {
    const names = new Set(this.town.roster.map(c => c.name));
    for (const c of this.all) if (!names.has(c.name)) c.stop();
    this.all = this.town.roster.map(p => { const c = this.all.find(x => x.name === p.name); if (c) { c.update(p); return c; } return new Citizen(p, this); });
    if (this.running) Promise.resolve(this.onChange?.()).then(() => { if (this.running) this.all.forEach(c => { if (!c.want) c.start(); else if (c.online) this.town.bridge.do('kit', { player: c.name, items: c.child ? ['wooden_hoe'] : KIT }); }); }).catch(() => {});
  }
}
module.exports = { Crew };
