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
const LABEL = { chop: 'cutting wood', mine: 'mining', farm: 'working the farm', hunt: 'hunting', build: 'building', patrol: 'on patrol', explore: 'exploring', trade: 'making a deal', talk: 'chatting', scheme: 'up to something', rest: 'resting', defend: 'defending the town', follow: 'keeping someone company', come: 'on the way over', jail: 'in jail' };

class Citizen {
  constructor(info, crew) {
    Object.assign(this, info); this.info = info; this.crew = crew; this.town = crew.town; this.bridge = crew.town.bridge;
    this.online = false; this.want = false; this.doing = 'away'; this.why = ''; this.tries = 0; this.run = 0; this.orders = []; this.bad = new Map(); this.lastTalk = 0; this.fails = 0;
  }
  // ---- life cycle: exactly one connection and one retry timer at a time ----
  start() { this.want = true; if (!this.bot && !this.timer) this.connect(); }
  stop() { this.want = false; clearTimeout(this.timer); this.timer = null; this.run++; const b = this.bot; this.bot = null; this.online = false; this.doing = 'away'; try { b?.quit(); } catch { /* already gone */ } }
  retry() { if (!this.want || this.timer) return; const ms = Math.min(60000, 3000 * 1.6 ** this.tries++); this.timer = setTimeout(() => { this.timer = null; this.connect(); }, ms); }
  async connect() {
    if (!this.want || this.bot) return;
    try { await this.bridge.op('expect', { player: this.name }); } catch { return this.retry(); }
    if (!this.want || this.bot) return;
    const bot = this.bot = mineflayer.createBot({ host: '127.0.0.1', port: config.gamePort, username: this.name, version: '1.21.1', auth: 'offline', viewDistance: 5, checkTimeoutInterval: 60000, hideErrors: true, logErrors: false });
    bot.loadPlugin(pathfinder);
    bot.once('spawn', () => {
      if (this.bot !== bot) return;
      this.tries = 0; this.online = true; this.setup(bot);
      const id = ++this.run; this.live(id).catch(e => console.error(this.name, e.message));
    });
    bot.on('kicked', r => { this.lastKick = typeof r === 'string' ? r : JSON.stringify(r); });
    bot.on('error', () => {}); // always followed by 'end'
    bot.on('end', () => { if (this.bot !== bot) return; this.bot = null; this.online = false; this.doing = 'away'; this.run++; if (this.lastKick) { console.log(`${this.name} was disconnected: ${this.lastKick.slice(0, 200)}`); this.lastKick = null; } this.retry(); });
  }
  setup(bot) {
    const m = new Movements(bot), c = this.town.state.center, inTown = (b, r) => Math.abs(b.position.x - c.x) < r && Math.abs(b.position.z - c.z) < r ? 100 : 0;
    m.allowParkour = false; m.maxDropDown = 4; m.allow1by1towers = true; m.liquidCost = 12;
    m.exclusionAreasBreak = [b => inTown(b, BP.TOWN_RADIUS)]; m.exclusionAreasPlace = [b => inTown(b, BP.TOWN_RADIUS)];
    bot.pathfinder.setMovements(m); bot.pathfinder.thinkTimeout = 4000; bot.pathfinder.tickTimeout = 8;
    this.bridge.do('kit', { player: this.name, items: KIT });
    bot.on('death', () => { this.died = true; this.town.remember(this.name, 'I nearly died out there', 7); });
  }
  distance(x, z) { const p = this.bot?.entity?.position; return p ? Math.hypot(p.x - x, p.z - z) : 1e9; }
  order(action, who, minutes) { this.orders = [{ action, who, minutes }]; this.interrupt = true; try { this.bot?.pathfinder.setGoal(null); } catch { /* not moving */ } }

  // ---- the loop ----
  async live(id) {
    await wait(1500 + Math.random() * 3000);
    while (this.run === id) {
      let a;
      try {
        await this.needs();
        this.interrupt = false; this.died = false;
        a = this.orders.shift() || await this.decide();
        if (this.run !== id) return;
        this.doing = LABEL[a.action] || a.action; this.why = a.why || '';
        const t0 = Date.now(), res = await this.perform(a);
        if (res) this.town.remember(this.name, res, 2);
        this.fails = res === false ? this.fails + 1 : 0;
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
    if (Date.now() < t.raidUntil) return /Guard|Champion|Miner|Explorer/.test(this.role) ? { defend: 50 } : { rest: 5, defend: 1 };
    if (night) { for (const k of ['chop', 'mine', 'hunt', 'explore', 'farm']) delete w[k]; w.rest = 4; w.talk = 4; if (w.patrol) w.patrol *= 3; }
    const canBuild = s.projects.some(p => p.repairs.length) || (t.active && !(t.short && s.stock[t.short] < 1));
    if (canBuild) w.build = (w.build || 0) + 3; else delete w.build;
    if (!s.projects.some(p => p.type === 'farm' && p.done)) delete w.farm;
    if (!night) {
      if (s.stock.wood < 200) w.chop = (w.chop || 0) + 4; if (s.stock.stone < 150) w.mine = (w.mine || 0) + 3; if (s.stock.ore < 15) w.mine = (w.mine || 0) + 2;
      if (s.stock.food < 25) { w.hunt = (w.hunt || 0) + 3; if (w.farm) w.farm += 3; }
    }
    if (this.crew.awake().length > 1) w.talk = (w.talk || 0) + 1; else { delete w.talk; delete w.trade; }
    return w;
  }
  async decide() {
    const w = this.choices(), keys = Object.keys(w), t = this.town;
    const instinct = () => { let r = Math.random() * keys.reduce((a, k) => a + w[k], 0); return { action: keys.find(k => (r -= w[k]) < 0) || 'rest' }; };
    if (w.defend === 50 || keys.length === 1 || L.status().queued > 5) return instinct();
    if (L.status().avgMs > 5000 && Math.random() < .6) return instinct(); // slow AI: keep the town moving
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
  ok() { return this.online && !this.interrupt && !this.died; }

  // ---- movement ----
  async go(goal, ms = 30000) {
    const bot = this.bot; let timer;
    try { await Promise.race([bot.pathfinder.goto(goal), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('took too long')), ms); })]); }
    finally { clearTimeout(timer); try { bot.pathfinder.setGoal(null); } catch { /* disconnected */ } }
  }
  near(x, z, r = 3) { return new goals.GoalNearXZ(x, z, r); }
  async goHome() {
    const s = this.town.state.projects.find(p => p.type === 'storehouse' && p.done), c = this.town.state.center, x = s ? s.x : c.x + 4, z = s ? s.z + 9 : c.z + 4;
    if (this.distance(x, z) < 6) return;
    try { await this.go(this.near(x, z, 4), 45000); } catch { if (this.online) await this.sendHome(); }
  }
  async sendHome() { const c = this.town.state.center; await this.bridge.op('tp', { player: this.name, x: c.x + 4 + Math.floor(Math.random() * 3), y: c.y + 1, z: c.z + 5 }); await wait(500); }
  async deliver(verb) {
    if (!this.online || this.died) return false;
    await this.goHome();
    const got = await this.bridge.op('drain', { player: this.name, items: Object.keys(MATERIALS) }), r = this.town.deposit(this.name, got);
    const txt = Object.entries(r.sum).map(([k, n]) => `${n} ${k}`).join(' and ');
    if (!txt) return false;
    this.town.feed('work', `${verb} ${txt} for the town (+${r.pay} gold)`, this.name);
    return `I ${verb} ${txt} for the town and earned ${r.pay} gold`;
  }
  async outskirts() { // walk somewhere new outside town
    const c = this.town.state.center, a = Math.random() * Math.PI * 2, d = BP.TOWN_RADIUS + 15 + Math.random() * 40;
    await this.go(this.near(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, 6), 50000);
  }

  // ---- gathering ----
  find(ids, dist, filter = () => true) {
    const c = this.town.state.center, me = this.bot.entity.position, now = Date.now();
    return this.bot.findBlocks({ matching: ids, maxDistance: dist, count: 120 })
      .filter(p => (Math.abs(p.x - c.x) > BP.TOWN_RADIUS || Math.abs(p.z - c.z) > BP.TOWN_RADIUS) && !((this.bad.get(String(p)) || 0) > now) && !this.crew.claimed(p, this) && filter(p))
      .sort((a, b) => a.distanceTo(me) - b.distanceTo(me));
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
      if (this.bot.entities[e.id] && this.bot.entity.position.distanceTo(e.position) < 1.6) await wait(500);
    }
  }
  async gather(ids, tool, goal, ms, filter) {
    const end = Date.now() + ms; let n = 0, moved = 0, misses = 0;
    while (n < goal && Date.now() < end && this.ok() && misses < 5) {
      const spots = this.find(ids, 40, filter);
      if (!spots.length) { if (moved++ >= 2) break; await this.outskirts().catch(() => {}); continue; }
      const p = this.claim = spots[0];
      try {
        if (!this.bot.canDigBlock(this.bot.blockAt(p)) || this.bot.entity.position.distanceTo(p) > 4) await this.go(new goals.GoalGetToBlock(p.x, p.y, p.z), 25000);
        if (await this.dig(p, tool)) { n++; misses = 0; } else throw new Error('out of reach');
      } catch { misses++; this.bad.set(String(p), Date.now() + 5 * 60000); }
      if (n && n % 4 === 0) await this.collect();
    }
    this.claim = null; if (this.ok()) await this.collect();
    return n;
  }
  ids(re) { return this.bot.registry.blocksArray.filter(b => re.test(b.name)).map(b => b.id); }
  async do_chop() { await this.gather(this.ids(/^(oak|spruce|birch|jungle|acacia|dark_oak|cherry)_log$/), '_axe', 14, 150000); return this.deliver('cut'); }
  async do_mine() { await this.gather(this.ids(/^(stone|andesite|diorite|granite|deepslate|(deepslate_)?(coal|iron|copper|gold)_ore)$/), '_pickaxe', 28, 170000, p => p.y > 30); return this.deliver('mined'); }
  async do_farm() {
    const f = this.town.state.projects.find(p => p.type === 'farm' && p.done); if (!f) return false;
    await this.go(this.near(f.x, f.z + 6, 2), 40000);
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
  async fight(test, range, ms) {
    const end = Date.now() + ms, sword = this.bot.inventory.items().find(i => i.name.endsWith('_sword')); let kills = 0;
    if (sword) await this.bot.equip(sword, 'hand');
    while (Date.now() < end && this.ok()) {
      const me = this.bot.entity.position, e = Object.values(this.bot.entities).filter(e => e !== this.bot.entity && test(e) && e.position.distanceTo(me) < range).sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0];
      if (!e) break;
      this.bot.pathfinder.setGoal(new goals.GoalFollow(e, 1), true);
      for (let i = 0; i < 30 && this.ok() && this.bot.entities[e.id]; i++) {
        if (e.position.distanceTo(this.bot.entity.position) < 3.4) { await this.bot.lookAt(e.position.offset(0, (e.height || 1) * .7, 0), true).catch(() => {}); this.bot.attack(e); }
        await wait(650);
      }
      if (!this.bot?.entities[e.id]) kills++;
    }
    try { this.bot?.pathfinder.setGoal(null); } catch { /* disconnected */ }
    return kills;
  }
  hostile(e) { return e.type === 'hostile' && !/enderman|creeper|zombified/.test(e.name); }
  async do_hunt() {
    const prey = e => /^(cow|pig|sheep|chicken|rabbit)$/.test(e.name); const c = this.town.state.center, wild = e => prey(e) && (Math.abs(e.position.x - c.x) > BP.TOWN_RADIUS || Math.abs(e.position.z - c.z) > BP.TOWN_RADIUS);
    for (let i = 0; i < 3 && this.ok(); i++) { if (await this.fight(wild, 48, 45000)) await this.collect(); else await this.outskirts().catch(() => {}); }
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
      const job = t.takeWork(3); if (!job) break;
      if (job.p !== p) { p = job.p; const side = rand([[8, 0], [-8, 0], [0, 9], [0, -9]]); if (this.distance(p.x, p.z) > 11) await this.go(this.near(p.x + side[0], p.z + side[1], 2), 40000).catch(() => this.bridge.op('tp', { player: this.name, x: p.x + side[0], y: p.y + 1, z: p.z + side[1] })); }
      const [x, y, z] = job.blocks[0]; await this.bot?.lookAt(new Vec3(x + .5, y + .5, z + .5)).catch(() => {});
      await this.bridge.op('place', { blocks: job.blocks, by: this.name });
      placed += job.blocks.length; t.finish(p, this.name); await wait(900);
    }
    if (!placed) return false;
    const pay = Math.min(t.state.treasury, Math.round(placed / 5)); t.state.treasury -= pay; t.gold(this.name, pay); t.person(this.name).given += placed;
    return `I placed ${placed} blocks on ${t.label(p)}`;
  }
  async do_explore() {
    await this.outskirts(); await this.outskirts().catch(() => {});
    if (!this.bot) return false; const b = this.bot.blockAt(this.bot.entity.position), biome = b?.biome?.name?.replace(/_/g, ' '); this.town.gold(this.name, 3);
    return `I explored ${biome ? 'the ' + biome : 'the wilds'} near ${Math.round(this.bot.entity.position.x)}, ${Math.round(this.bot.entity.position.z)}`;
  }
  partner(name) { const o = this.crew.awake().filter(c => c !== this && c.doing !== 'in jail'); return o.find(c => c.name === name) || o.sort((a, b) => this.distance(a.bot.entity.position.x, a.bot.entity.position.z) - this.distance(b.bot.entity.position.x, b.bot.entity.position.z))[Math.floor(Math.random() * Math.min(3, o.length))]; }
  async meet(c) { for (let i = 0; i < 3 && this.ok() && c.online; i++) { const p = c.bot.entity.position; if (p.distanceTo(this.bot.entity.position) < 5) break; await this.go(new goals.GoalNear(p.x, p.y, p.z, 2), 25000); } if (c.online && this.bot) await this.bot.lookAt(c.bot.entity.position.offset(0, 1.6, 0)).catch(() => {}); }
  async do_talk(a) { const c = this.partner(a.who); if (!c) return false; if (Date.now() - this.lastTalk < 60000) return this.do_rest(); this.lastTalk = c.lastTalk = Date.now(); await this.meet(c); await this.crew.society.converse(this, c); return null; }
  async do_trade(a) {
    const c = this.partner(a.who), t = this.town; if (!c) return false; await this.meet(c);
    const n = 3 + Math.floor(Math.random() * 12), buyer = t.person(c.name); if (buyer.gold < n) return `${c.name} was too broke to buy anything`;
    t.gold(c.name, -n); t.gold(this.name, n); const good = Math.random() < .7; t.relate(this.name, c.name, good ? 3 : -4);
    t.feed('work', `sold something to ${c.name} for ${n} gold`, this.name); t.remember(c.name, `${this.name} sold me ${good ? 'something useful' : 'junk'} for ${n} gold`, 3); return `I sold ${c.name} ${good ? 'a fair bargain' : 'some junk'} for ${n} gold`;
  }
  async do_scheme() {
    const t = this.town; if (Math.random() < .5) { const v = this.partner(); if (!v) return false; await this.meet(v); return `I overheard ${v.name}: ${t.recall(v.name, '', 1)[0] || 'nothing useful'}`; }
    await this.goHome(); const n = Math.min(t.state.treasury, 5 + Math.floor(Math.random() * 16)); if (!n) return false; t.state.treasury -= n; t.gold(this.name, n);
    const seen = this.crew.awake().find(c => c !== this && c.bot.entity.position.distanceTo(this.bot.entity.position) < 24 && Math.random() < .5);
    if (seen) { t.remember(seen.name, `I caught ${this.name} stealing ${n} gold from the treasury`, 8); t.relate(seen.name, this.name, -15); this.crew.society.accuse(this.name, `stole ${n} gold from the treasury, as ${seen.name} saw`); return `${seen.name} saw me take ${n} gold`; }
    return `I quietly took ${n} gold from the treasury`;
  }
  async do_rest() {
    const t = this.town, i = this.crew.all.indexOf(this), home = t.state.projects.find(p => p.type === 'home' && p.home === i && p.done), inn = t.state.projects.find(p => p.type === 'tavern' && p.done), c = t.state.center;
    const spot = t.night && home ? [home.x, home.z + 1] : inn && Math.random() < .5 ? [inn.x, inn.z + 3] : [c.x + Math.random() * 10 - 5, c.z + 5];
    await this.go(this.near(...spot, 1), 40000).catch(() => {}); for (let n = 0; n < (t.night ? 10 : 5) && this.ok(); n++) { await wait(3000); if (Math.random() < .3) this.bot?.look(Math.random() * 6.28, 0).catch(() => {}); } return null;
  }
  async do_follow(a) {
    const end = Date.now() + 90000; while (this.ok() && Date.now() < end) { const e = this.bot.players[a.who]?.entity; if (e) this.bot.pathfinder.setGoal(new goals.GoalFollow(e, 3), true); else { const p = this.town.online.get(a.who.toLowerCase()); if (!p) break; await this.go(this.near(p.x, p.z, 4), 20000).catch(() => {}); } await wait(1500); }
    try { this.bot?.pathfinder.setGoal(null); } catch { /* disconnected */ } return `I spent time with ${a.who}`;
  }
  async do_come(a) { const p = this.town.online.get(a.who.toLowerCase()); if (!p) return false; await this.go(new goals.GoalNear(p.x, p.y, p.z, 2), 45000); await wait(6000); return `I went to see ${a.who}`; }
  async do_jail(a) { const c = this.town.cell(); await this.bridge.op('tp', { player: this.name, ...c }); this.interrupt = false; const end = Date.now() + a.minutes * 60000; while (this.online && Date.now() < end) await wait(1000); if (this.online) await this.sendHome(); return `I served ${a.minutes} minutes in jail`; }
}

class Crew {
  constructor(town, people) { this.town = town; this.all = people.slice(0, config.citizens).map(p => new Citizen(p, this)); }
  get(name) { return this.all.find(c => c.name.toLowerCase() === String(name).toLowerCase()); }
  awake() { return this.all.filter(c => c.online && c.bot?.entity); }
  near(x, z, r) { return x == null ? [] : this.awake().filter(c => c.distance(x, z) < r); }
  claimed(p, me) { return this.all.some(c => c !== me && c.claim && c.claim.distanceTo(p) < 3); }
  start() { this.all.forEach((c, i) => setTimeout(() => { if (this.town.bridge.up) c.start(); }, i * 1500)); }
  stop() { this.all.forEach(c => c.stop()); }
}
module.exports = { Crew };
