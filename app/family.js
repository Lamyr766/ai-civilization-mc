// Growing up, learning a trade, falling in love, growing old. One Minecraft day is a few years of a citizen's life.
const { config } = require('./config');
const { HOME_FOUNDERS, RIVAL_FOUNDERS, COLORS, freshName, mix, words, rand } = require('./people');
const { low } = require('./town');
const L = require('./llm');
const ADULT = 16, APPRENTICE = 8, ELDER = 62;
const WORK = {}; for (const f of [...HOME_FOUNDERS, ...RIVAL_FOUNDERS]) WORK[f.role] ||= f.work;

class Family {
  constructor(town, crew, society) { Object.assign(this, { town, crew, society }); }
  get all() { return this.town.roster; }
  get(name) { return this.town.member(name); }
  kin(a, b) { const near = c => new Set([c.name, ...(c.parents || []), ...(c.parents || []).flatMap(p => this.get(p)?.parents || [])]); const A = near(a), B = near(b); return [...A].some(x => B.has(x)); }
  children(c) { return this.all.filter(k => k.parents?.includes(c.name)); }

  async dawn() {
    if (!config.yearsPerDay) return;
    const t = this.town;
    for (const c of [...this.all]) {
      const was = c.age; c.age += config.yearsPerDay;
      if (was < APPRENTICE && c.age >= APPRENTICE && c.age < ADULT) this.apprentice(c);
      if (was < ADULT && c.age >= ADULT) this.growUp(c);
      if (was < ELDER && c.age >= ELDER) t.news(`${c.name} is ${c.age} now, and a little slower than before.`, 3);
    }
    const old = this.all.filter(c => c.age >= c.lifespan).sort((a, b) => b.age - a.age)[0]; // at most one farewell a day
    if (old) await this.farewell(old);
    this.courtship(); this.births(); this.newcomers(); t.settleHomes(); t.touch();
    this.crew.sync();
  }
  apprentice(c) {
    const m = this.all.filter(a => a.age >= ADULT && a.name !== c.name).map(a => [a, this.town.relation(a.name, c.name) + (c.parents?.includes(a.name) ? 8 : 0) + Math.random() * 20]).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!m) return; c.mentor = m.name; c.trade = m.role; this.town.relate(c.name, m.name, 15);
    this.town.news(`${c.name} is now apprenticed to ${m.name}, the ${m.role}.`, 5);
  }
  growUp(c) {
    const m = this.get(c.mentor); c.role = c.trade || rand(['Builder', 'Farmer', 'Miner', 'Guard']);
    c.work = { ...(m?.work || WORK[c.role] || { build: 3, chop: 3, farm: 2, mine: 2 }) };
    c.persona = `${/^[aeiou]/.test(c.traits[0]) ? 'an' : 'a'} ${c.traits[0]}, ${c.traits[1]} ${c.role.toLowerCase()}, child of ${c.parents.join(' and ')}${m || c.mentor ? `, trained by ${c.mentor}` : ''}`;
    this.town.news(`${c.name} has come of age and takes up work as a ${c.role}.`, 6);
  }
  courtship() {
    const t = this.town, single = this.all.filter(c => c.age >= 18 && c.age < 60 && !c.spouse);
    for (const c of single) if (c.crush && !single.some(o => o.name === c.crush)) delete c.crush;
    for (let n = 0; n < 2; n++) { const free = single.filter(c => !c.crush), a = rand(free); if (!a) break;
       const b = free.filter(o => o !== a && !this.kin(a, o) && Math.abs(o.age - a.age) < 25).sort((x, y) => t.relation(a.name, y.name) - t.relation(a.name, x.name))[0]; if (b) { a.crush = b.name; b.crush = a.name; t.remember(a.name, `I can't stop thinking about ${b.name}`, 6); t.remember(b.name, `I feel different around ${a.name} lately`, 6); } }
    for (const c of single) if (c.crush) t.relate(c.name, c.crush, 3 * config.yearsPerDay); // love moves at the pace of their lives, counted from both sides
    const c = single.find(c => c.crush && t.relation(c.name, c.crush) >= 35); if (c) this.wed(c, this.get(c.crush));
  }
  wed(a, b) {
    const t = this.town; a.spouse = b.name; b.spouse = a.name; delete a.crush; delete b.crush; a.wedDay = b.wedDay = t.state.day; t.relate(a.name, b.name, 25);
    t.news(`${a.name} and ${b.name} are married!`, 8); if (t.main) t.bridge.do('event', { kind: 'festival' });
    this.society.line(a, `It is your wedding day. You just married ${b.name}. Say one short, heartfelt vow to them.`, `${b.name}, I choose you, in sunshine and in storm.`);
  }
  births() {
    const t = this.town, cap = t.founders.length + 3; if (this.all.length >= cap) return;
    const chance = Math.min(.85, .2 * config.yearsPerDay), c = this.all.find(c => { const s = this.get(c.spouse); return s && c.age < 52 && s.age < 52 && t.state.day > c.wedDay && this.children(c).length < 3 && Math.random() < chance; }); if (!c) return;
    const s = this.get(c.spouse); this.born([c, s]);
  }
  born(parents) {
    const t = this.town, [a, b] = parents, keep = rand(parents);
    const k = { name: freshName(t.everyone(), words(keep.name).at(-1)), sex: rand(['m', 'f']), role: 'Child', color: mix(a.color, b.color), traits: [rand(a.traits), rand(b.traits)], parents: [a.name, b.name], age: 0, lifespan: 70 + Math.floor(Math.random() * 22), work: {}, bornDay: t.state.day };
    if (k.traits[0] === k.traits[1]) k.traits[1] = rand(['curious', 'daring', 'quiet', 'clever']);
    k.persona = `a ${k.traits[0]}, ${k.traits[1]} child, the pride of ${a.name} and ${b.name}`;
    t.state.roster.push(k); t.person(k.name).citizen = true; Object.assign(t.person(k.name), { gold: 0, rep: 55 });
    for (const p of parents) { t.relate(p.name, k.name, 45); t.remember(p.name, `our child ${k.name} was born`, 9); }
    t.news(`${a.name} and ${b.name} welcome a child, ${k.name}.`, 8);
    return k;
  }
  newcomers() { // a town never dies out
    const t = this.town, adults = this.all.filter(c => c.age >= ADULT).length; if (adults >= Math.ceil(t.founders.length * .7)) return;
    const role = rand(Object.keys(WORK).filter(r => r !== 'Ruler' && !this.all.some(c => c.role === r))) || 'Farmer', traits = [rand(['quiet', 'jolly', 'proud', 'careful']), rand(['curious', 'homesick', 'hard-working', 'talkative'])];
    const c = { name: freshName(t.everyone()), sex: rand(['m', 'f']), role, color: rand(COLORS), traits, persona: `a ${traits[0]}, ${traits[1]} ${role.toLowerCase()} who arrived from far away to start again`, age: 18 + Math.floor(Math.random() * 12), lifespan: 70 + Math.floor(Math.random() * 20), work: { ...WORK[role] } };
    t.state.roster.push(c); Object.assign(t.person(c.name), { citizen: true, gold: 40, rep: 50 }); t.news(`${c.name}, a ${role}, has arrived from far away and wants to stay.`, 6);
  }
  async farewell(c) {
    const t = this.town, s = t.state, k = low(c.name), kids = this.children(c), heirs = [this.get(c.spouse), ...kids].filter(Boolean);
    const words = await this.society.line(c, `You are ${c.age} and dying peacefully in bed, surrounded by ${heirs.map(h => h.name).join(', ') || 'friends'}. Say your last words in one short sentence.`, 'Look after the town. It was a good life.');
    const purse = t.person(c.name).gold, share = Math.floor(purse / (heirs.length || 1)), wisdom = t.mind(c.name).beliefs.at(-1);
    s.roster = s.roster.filter(x => x !== c); this.society.said.delete(c.name);
    (s.ancestors ||= []).push({ name: c.name, role: c.role, color: c.color, age: c.age, day: s.day, parents: c.parents, spouse: c.spouse, words });
    for (const h of heirs) { t.gold(h.name, share + (h === heirs[0] ? purse - share * heirs.length : 0)); t.remember(h.name, `${c.name} died. Their last words were "${words}"`, 10); if (wisdom && kids.includes(h)) t.mind(h.name).beliefs = [...t.mind(h.name).beliefs, `${c.name} taught me: ${wisdom}`].slice(-4); }
    if (!heirs.length) s.treasury += purse;
    const w = this.get(c.spouse); if (w) delete w.spouse;
    for (const o of s.roster) if (o.mentor === c.name && o.age < ADULT) o.mentorGone = true;
    for (const p of s.projects) if (p.owner === c.name) p.owner = heirs.find(h => h.age >= ADULT && !s.projects.some(q => q.owner === h.name))?.name || null;
    delete s.people[k]; delete s.minds[k]; for (const r of Object.keys(s.rel)) if (r.split('|').includes(k)) delete s.rel[r];
    if (!this.all.some(a => a.age >= ADULT)) this.newcomers(); // someone has to keep the lights on
    for (const j of s.jobs) if (j.by === c.name) j.by = rand(s.roster).name;
    if (s.election) this.society.withdraw(c.name);
    t.news(`${c.name} the ${c.role} has died peacefully, aged ${c.age}.${heirs.length ? ` ${heirs.map(h => h.name).join(' and ')} will carry on.` : ''}`, 9);
    if (s.governor === c.name) this.society.succession(c, kids.filter(x => x.age >= ADULT));
    await t.bury(s.ancestors.at(-1), s.ancestors.length - 1).catch(e => console.error('grave', e.message));
    this.crew.sync();
  }
  describe(c) {
    const kids = this.children(c).map(k => k.name), bits = [`${c.age} years old`];
    if (c.spouse) bits.push(`married to ${c.spouse}`); else if (c.crush) bits.push(`secretly fond of ${c.crush}`);
    if (kids.length) bits.push(`parent of ${kids.join(' and ')}`); if (c.parents) bits.push(`child of ${c.parents.join(' and ')}`); if (c.mentor && c.age < 25) bits.push(`${c.age < ADULT ? 'learning from' : 'trained by'} ${c.mentor}`);
    return bits.join(', ');
  }
}
module.exports = { Family, ADULT, ELDER };
