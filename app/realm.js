// The two towns: feelings, trade, spying and war. The AI rulers choose; this file decides what can happen and what it does.
const { config } = require('./config');
const { low, clamp } = require('./town');
const { ADULT } = require('./family');
const L = require('./llm');
const { obj, str, pick } = L;
const rand = a => a[Math.floor(Math.random() * a.length)];
const WAR_GOAL = 6;

class Realm {
  constructor(home, rival) { this.sides = { home, rival }; this.bridge = home.town.bridge; this.raid = null; this.busy = new Map(); this.foes = new Set(); for (const s of [home, rival]) { s.crew.realm = this; s.town.realm = this; s.society.realm = this; } }
  get home() { return this.sides.home.town; }
  get rival() { return this.sides.rival.town; }
  get open() { return config.rival && this.home.ready && this.rival.ready; }
  get s() { return this.home.state.realm ||= { rel: -5, war: null, lastWar: -99, wars: 0 }; }
  other(id) { return this.sides[id === 'home' ? 'rival' : 'home']; }
  sideOf(name) { return this.home.member(name) ? 'home' : this.rival.member(name) ? 'rival' : null; }
  isEnemy(id, name) { return !!this.s.war && (this.other(id).town.member(name) || (id === 'rival' && this.foes.has(low(name)))); }
  get mood() { const r = this.s.rel; return this.s.war ? 'at war' : r >= 40 ? 'allies' : r >= 12 ? 'friendly' : r > -12 ? 'wary neighbours' : r > -35 ? 'tense' : 'bitter enemies'; }
  change(d) { this.s.rel = clamp(Math.round(this.s.rel + d), -100, 100); this.home.touch(); }
  news(text, imp = 6) { this.home.news(text, imp); for (const c of this.rival.roster) this.rival.remember(c.name, text, imp); }
  brief(id) { if (!this.open) return ''; return ` The neighbouring town is ${this.other(id).town.name}, led by ${this.other(id).town.state.governor}. The two towns are ${this.mood}.`; }

  // ---- what a ruler may do today ----
  /** Is this town's traveller still out? One who was called away before leaving, or has died, doesn't count. */
  onRoad(id) { const c = this.busy.get(id); if (c && (!this.sides[id].crew.all.includes(c) || !c.away && !c.orders.some(o => ['caravan', 'spy'].includes(o.action)))) this.busy.delete(id); return this.busy.has(id); }
  options(id) {
    if (this.s.war) return ['fight on', 'peace'];
    const t = this.sides[id].town, o = ['nothing']; if (this.last?.[id] !== 'insult') o.push('insult'); if (t.state.treasury >= 100) o.push('gift'); if (!this.onRoad(id)) o.push('trade', 'spy');
    if (this.s.rel <= -30 && this.home.state.day - this.s.lastWar >= 2) o.push('war'); return o;
  }
  async dawn() {
    if (!this.open) return;
    if (!this.s.war) {
      this.change(-Math.sign(this.s.rel) * 1);
      if (Math.random() < .3) { const [what, d] = rand([['A cow from one town wandered into the other and nobody will say who ate it.', -8], ['Someone moved the boundary stones in the night.', -10], ['Woodcutters from both towns argued over the same oak.', -7], ['Travellers from both towns shared a fire on the road.', 8], ['A lost child was walked home by a stranger from the other town.', 10]]); this.change(d); this.news(what, 4); }
    } else if (this.home.state.day - this.s.war.day >= 2) return this.endWar('Both towns are exhausted.');
    for (const id of ['home', 'rival']) if (!(id === 'home' && this.home.humanGovernor)) await this.council(id);
  }
  async council(id) {
    const me = this.sides[id], foe = this.other(id).town, opts = this.options(id), g = me.society.official; let r;
    try {
      r = await L.ask('council', me.society.brief(g), `Decide what your town does about ${foe.name} today. Feelings between the towns: ${this.s.rel} on a scale from -100 (hatred) to 100 (love).${this.s.war ? ` War score: you ${this.s.war.score[id]}, them ${this.s.war.score[id === 'home' ? 'rival' : 'home']}.` : ''}\nWhat you remember:\n${me.town.recall(g.name, foe.name + ' war trade spy raid', 5).join('\n')}\nYour options: ${opts.join(', ')}.\nAct in character. "message" is one sentence your envoy will read aloud to them.`, obj({ action: pick(opts), message: str(170) }), 90);
    } catch { r = { action: this.s.war ? rand(opts) : this.s.rel < -30 ? rand(['spy', 'insult', 'war', 'nothing']) : this.s.rel > 10 ? rand(['trade', 'gift', 'trade']) : rand(['trade', 'spy', 'nothing', 'trade']), message: '' }; }
    if (r.message && !['nothing', 'spy'].includes(r.action)) me.society.voice(g.name, r.message, `${me.town.name} envoy`);
    this.act(id, opts.includes(r.action) ? r.action : 'nothing');
  }
  /** Returns a problem to show the player, or null when it's under way. */
  act(id, action) {
    const me = this.sides[id].town, foe = this.other(id).town; if (!this.open) return 'The other town is not settled yet.';
    if (['trade', 'spy'].includes(action) && this.onRoad(id) && !this.s.war) return 'Your last traveller is still on the road.';
    if (!this.options(id).includes(action)) return action === 'war' ? 'War needs a real grudge (feelings of -30 or worse) and time since the last one.' : `You can choose: ${this.options(id).join(', ')}.`;
    (this.last ||= {})[id] = action;
    switch (action) {
      case 'gift': { const n = Math.min(80, me.state.treasury); me.state.treasury -= n; foe.state.treasury += n; this.change(14); this.news(`${me.name} sent ${n} gold to ${foe.name} as a gift.`); break; }
      case 'insult': this.change(-10); this.news(`${me.name} publicly insulted ${foe.name}.`, 5); break;
      case 'trade': return this.send(id, 'caravan', c => c.role === 'Merchant' ? 9 : c.work.trade || 0, `A ${me.name} caravan sets out for ${foe.name}.`);
      case 'spy': return this.send(id, 'spy', c => c.role === 'Spy' ? 9 : c.work.explore || 0);
      case 'war': this.declare(id); break;
      case 'peace': { const w = this.s.war, them = id === 'home' ? 'rival' : 'home'; if (w.score[them] > w.score[id] + 2 && Math.random() < .6) { this.news(`${foe.name} refuses ${me.name}'s offer of peace.`); return null; } this.endWar(`${me.name} asked for peace.`); break; }
    }
    return null;
  }
  send(id, action, score, text) {
    if (this.onRoad(id)) return 'Your envoy is still on the road.';
    const c = this.sides[id].crew.awake().filter(c => c.info.age >= ADULT && c.doing !== 'in jail').map(c => [c, score(c.info) + Math.random()]).sort((a, b) => b[1] - a[1])[0]?.[0]; if (!c) return 'Nobody is free to go.';
    this.busy.set(id, c); if (text) this.news(text, 4); c.order(action); return null;
  }

  // ---- outcomes of journeys ----
  traded(c) {
    const id = c.town.id, a = c.town, b = this.other(id).town, kinds = ['wood', 'stone', 'food', 'ore'], give = [...kinds].sort((x, y) => a.state.stock[y] - a.state.stock[x])[0], get = kinds.filter(k => k !== give && b.state.stock[k] >= 3).sort((x, y) => a.state.stock[x] - a.state.stock[y])[0];
    if (this.s.war) { this.news(`${b.name} turned ${c.name}'s caravan away.`, 5); return `${b.name} turned me away because of the war`; }
    const most = Math.min(80, Math.floor(a.state.stock[give] / 2)), r = get ? Math.min(Math.ceil(most * .6), Math.floor(b.state.stock[get] / 3)) : 0, g = Math.min(most, Math.round(r / .6)); // short supplies shrink both sides of the deal
    if (!g) { this.change(2); return `I found nothing to trade in ${b.name}`; }
    a.state.stock[give] -= g; b.state.stock[give] += g; b.state.stock[get] -= r; a.state.stock[get] += r; a.touch(); b.touch(); this.change(9);
    this.news(`${c.name} traded ${g} ${give} for ${r} ${get} in ${b.name}.`, 5); return `I traded ${g} ${give} for ${r} ${get} in ${b.name}`;
  }
  spied(c) {
    const id = c.town.id, foe = this.other(id), report = x => c.town.humanGovernor ? this.bridge.do('tell', { player: c.town.state.governor, text: '§6Your spy: §f' + x }) : c.town.remember(c.town.state.governor, x, 7), guards = foe.crew.awake().filter(g => g.bot.entity.position.distanceTo(c.bot.entity.position) < 20).length;
    if (Math.random() < .25 + guards * .12) {
      this.change(-14); this.news(`${c.name} of ${c.town.name} was caught spying in ${foe.town.name}!`, 8); c.town.rep(c.name, -4);
      const by = foe.society.official; foe.society.line(by, `You just caught ${c.name}, a spy from ${c.town.name}, in your town. Say one sentence to them.`, `Lock ${c.name} up. Let their town wonder.`); return 'caught';
    }
    if (Math.random() < .5) { const n = Math.min(foe.town.state.treasury, 30 + Math.floor(Math.random() * 40)); foe.town.state.treasury -= n; c.town.state.treasury += n; c.town.touch(); foe.town.touch(); c.town.feed('event', `${c.name} slipped out of ${foe.town.name} with ${n} gold.`); report(`${c.name} took ${n} gold from ${foe.town.name}`); return `I stole ${n} gold from ${foe.town.name} and nobody saw`; }
    const st = foe.town.state.stock, weak = Object.entries(st).sort((a, b) => a[1] - b[1])[0]; c.town.feed('event', `${c.name} reports that ${foe.town.name} is running low on ${weak[0]} (${Math.round(weak[1])} left).`); report(`${c.name} says ${foe.town.name} is low on ${weak[0]}`); return `I learned ${foe.town.name} is low on ${weak[0]}`;
  }

  // ---- war ----
  sync() { this.bridge.do('war', { on: !!this.s.war, foes: [...this.foes] }); }
  declare(id) {
    if (this.s.war) return; const a = this.sides[id].town, b = this.other(id).town;
    this.s.war = { by: id, day: this.home.state.day, score: { home: 0, rival: 0 }, raids: 0, next: id }; this.nextRaid = Date.now() + 25000; this.change(-15); this.foes.clear(); this.sync();
    this.news(`${a.name} has declared war on ${b.name}!`, 10); this.bridge.do('title', { title: 'War', sub: `${a.name} against ${b.name}` }); this.bridge.do('event', { kind: 'horn' });
  }
  endWar(why) {
    const w = this.s.war; if (!w) return; const { home: h, rival: r } = w.score, win = h === r ? null : h > r ? 'home' : 'rival'; this.s.war = null; this.s.lastWar = this.home.state.day; this.s.wars++; this.raid = null; this.foes.clear(); this.s.rel = -15; this.home.raidUntil = this.rival.raidUntil = 0; this.sync();
    let text = `${why} The war is over, ${h} to ${r}.`;
    if (win) { const W = this.sides[win].town, X = this.other(win).town, n = Math.min(200, Math.floor(X.state.treasury / 4)); X.state.treasury -= n; W.state.treasury += n; text += ` ${W.name} won, and ${X.name} pays ${n} gold.`; } else text += ' Nobody won.';
    this.news(text, 10); this.bridge.do('title', { title: 'Peace', sub: win ? `${this.sides[win].town.name} won the war` : 'Nobody won' }); this.bridge.do('event', { kind: 'festival' }); this.home.touch();
  }
  score(id, n) { const w = this.s.war; if (!w) return; w.score[id] += n; this.home.touch(); if (w.score[id] >= WAR_GOAL) this.endWar(`${this.sides[id].town.name} has broken the enemy.`); }
  tick() {
    if (!this.open || !this.s.war) return; const now = Date.now();
    if (this.raid) { if (this.raid.out.size === 0 || now > this.raid.until) this.closeRaid(); return; }
    this.nextRaid ||= now + 20000; if (now < this.nextRaid) return;
    const id = this.s.war.next, me = this.sides[id], foe = this.other(id);
    const party = me.crew.awake().filter(c => c.info.age >= ADULT && c.doing !== 'in jail').sort((a, b) => (b.info.work.patrol || 0) + (b.info.work.hunt || 0) - (a.info.work.patrol || 0) - (a.info.work.hunt || 0)).slice(0, id === 'home' ? 4 : 3);
    this.s.war.next = id === 'home' ? 'rival' : 'home'; this.nextRaid = now + 60000; if (!party.length) return;
    this.raid = { by: id, out: new Set(party.map(c => c.name)), home: 0, until: now + 200000 }; this.s.war.raids++;
    this.news(`${me.town.name} raiders are marching on ${foe.town.name}: ${party.map(c => c.name).join(', ')}.`, 7); this.bridge.do('event', { kind: 'horn', town: foe.town.id });
    party.forEach(c => c.order('raid'));
  }
  /** Raiders reached the enemy gates, so the defenders drop what they're doing. */
  alarm(id) { const d = this.other(id); if (this.raid && !this.raid.alarmed) { this.raid.alarmed = true; d.town.raidUntil = Date.now() + 90000; d.crew.all.forEach(c => { if (c.online && c.doing !== 'in jail' && !c.away) c.stopNow(); }); } }
  raiderDone(c, alive) { if (!this.raid || !this.raid.out.delete(c.name)) return; if (alive) this.raid.home++; }
  closeRaid() {
    const r = this.raid; this.raid = null; this.nextRaid = Date.now() + 70000; const me = this.sides[r.by].town, foe = this.other(r.by).town; foe.raidUntil = 0; if (!this.s.war) return;
    if (r.home > 0 && r.alarmed) { let loot = []; for (const k of ['wood', 'stone', 'food']) { const n = Math.floor(foe.state.stock[k] * .08); foe.state.stock[k] -= n; me.state.stock[k] += n; if (n) loot.push(`${n} ${k}`); } foe.touch(); me.touch(); this.news(`The raid on ${foe.name} succeeded. ${me.name} carried off ${loot.join(', ') || 'nothing but pride'}.`, 7); this.score(r.by, 1); }
    else this.news(`${foe.name} beat back the raiders.`, 7);
  }
  onDeath(victim, killer) { // returns true when it was an act of war
    const v = this.sideOf(victim) || (this.home.known(victim) ? 'home' : null), k = this.sideOf(killer) || (this.home.known(killer) ? 'home' : null); if (!this.s.war || !v || !k || v === k) return false;
    this.sides[k].town.rep(killer, 2); if (!this.sideOf(killer)) { this.home.gold(killer, 25); this.bridge.do('tell', { player: killer, text: '§a+25 gold for the war effort' }); } this.score(k, 1); return true;
  }
  /** A player struck someone from the other town. True means it's allowed. */
  onPlayerHit(player, victim) {
    if (this.sideOf(victim) !== 'rival') return false; if (this.s.war) { if (!this.foes.has(low(player))) { this.foes.add(low(player)); this.sync(); } return true; }
    this.change(-7); this.news(`${player} attacked ${victim} of ${this.rival.name}. ${this.rival.name} is furious.`, 7); return false;
  }
}
module.exports = { Realm, WAR_GOAL };
