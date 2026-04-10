// ============================================================
// AI CIVILIZATION - FULL FEATURE SYSTEM v2.0
// Features: Memory | Economy | Elections | Relationships
//           Day/Night Schedules | Reputation | Jail | Teleport
// Model: llama3.1:8b
// ============================================================

const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals: { GoalXZ, GoalBlock } } = require('mineflayer-pathfinder');
const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));
const fs   = require('fs');
const path = require('path');

// ─── CONFIG ────────────────────────────────────────────────────────────────────
const HOST    = 'localhost';
const PORT    = 25565;
const VERSION = '1.21.1';
const MODEL   = 'llama3.1:8b';
const OLLAMA  = 'http://127.0.0.1:11434/api/chat';

const JAIL_X = 200, JAIL_Y = 65, JAIL_Z = 0;
const JAIL_DURATION     = 5 * 60 * 1000;
const ELECTION_INTERVAL = 30 * 60 * 1000;
const TAX_INTERVAL      = 10 * 60 * 1000;
const WORK_INCOME       = 50;
const THINK_MS          = 35000;
const BUILD_CMD_MS      = 2500;
const WANDER_MS         = 18000;

// ─── DATA DIRS ────────────────────────────────────────────────────────────────
const DATA_DIR   = path.join(__dirname, 'data');
const MEMORY_DIR = path.join(__dirname, 'memory');
[DATA_DIR, MEMORY_DIR].forEach(d => { try { if (!fs.existsSync(d)) fs.mkdirSync(d); } catch(e){} });

// ─── PERSONAS ─────────────────────────────────────────────────────────────────
const PERSONAS = [
  { username:'PixelPete',     role:'Governor',    style:'builder',  dx:60,  dz:0,   personality:'authoritative and just, believes in law and order. Commands respect.' },
  { username:'CaveExplorer',  role:'Miner',       style:'miner',    dx:42,  dz:42,  personality:'gruff and no-nonsense, loves deep caves and rare ores.' },
  { username:'WoodlandWitch', role:'Alchemist',   style:'hermit',   dx:0,   dz:60,  personality:'mysterious and cryptic, speaks in riddles and loves nature magic.' },
  { username:'TradeKing99',   role:'Merchant',    style:'gatherer', dx:-42, dz:42,  personality:'shrewd and fast-talking, always negotiating. Loves making deals.' },
  { username:'RedstoneRita',  role:'Engineer',    style:'engineer', dx:-60, dz:0,   personality:'precise and technical, obsessed with redstone and automation.' },
  { username:'GrumpyGravel',  role:'Guard',       style:'survivor', dx:-42, dz:-42, personality:'grumpy but loyal, very protective of the town. Speaks bluntly.' },
  { username:'LuckyLlama',    role:'Explorer',    style:'explorer', dx:0,   dz:-60, personality:'cheerful and adventurous, always finding lucky treasures.' },
  { username:'ShadowNinja',   role:'Spy',         style:'stealth',  dx:42,  dz:-42, personality:'secretive and cunning. Knows everyones secrets but shares few.' },
  { username:'FarmerFinn',    role:'Farmer',      style:'farmer',   dx:22,  dz:22,  personality:'gentle and hardworking, talks about crops and seasons.' },
  { username:'WarriorWendy',  role:'Champion',    style:'fighter',  dx:-22, dz:-22, personality:'bold and fierce, always ready for a challenge or competition.' },
];

// ─── GLOBAL STATE ─────────────────────────────────────────────────────────────
const jailedPlayers = {};
const pendingJail   = {};
let _lastExileHandled = '';
let _lastExileTime    = 0;
let currentGovernor   = 'PixelPete';
let electionActive    = false;
let electionCandidates = [];
let electionVotes     = {};
global._allBots = new Array(PERSONAS.length).fill(null);

// ─── OLLAMA QUEUE ─────────────────────────────────────────────────────────────
let _ollamaQueue = Promise.resolve();
function queueOllama(fn) {
  _ollamaQueue = _ollamaQueue.then(fn).catch(() => {});
}

// ─── JSON HELPERS ─────────────────────────────────────────────────────────────
function loadJSON(file, def) {
  try { if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file,'utf8')); } catch(e){}
  return typeof def === 'function' ? def() : JSON.parse(JSON.stringify(def));
}
function saveJSON(file, data) {
  try { fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch(e){}
}

// ─── ECONOMY ──────────────────────────────────────────────────────────────────
const ECO_FILE = path.join(DATA_DIR, 'economy.json');
let economy = loadJSON(ECO_FILE, {});
function getGold(n)       { return economy[n.toLowerCase()] ?? 100; }
function setGold(n, amt)  { economy[n.toLowerCase()] = Math.max(0, Math.floor(amt)); saveJSON(ECO_FILE, economy); }
function addGold(n, amt)  { setGold(n, getGold(n) + amt); }

// ─── RELATIONSHIPS ────────────────────────────────────────────────────────────
const REL_FILE = path.join(DATA_DIR, 'relationships.json');
let relationships = loadJSON(REL_FILE, {});
function relKey(a,b) { return [a,b].sort().join('__').toLowerCase(); }
function getRel(a,b)        { return relationships[relKey(a,b)] ?? 0; }
function changeRel(a,b,d)   {
  const k = relKey(a,b);
  relationships[k] = Math.max(-100, Math.min(100, (relationships[k]??0)+d));
  saveJSON(REL_FILE, relationships);
}

// ─── REPUTATION ───────────────────────────────────────────────────────────────
const REP_FILE = path.join(DATA_DIR, 'reputation.json');
let reputation = loadJSON(REP_FILE, {});
function getRep(p)       { return reputation[p.toLowerCase()] ?? 50; }
function changeRep(p, d) {
  reputation[p.toLowerCase()] = Math.max(0, Math.min(100, getRep(p)+d));
  saveJSON(REP_FILE, reputation);
}
function repTitle(p) {
  const r = getRep(p);
  if (r >= 80) return 'Beloved Hero';
  if (r >= 60) return 'Respected Citizen';
  if (r >= 40) return 'Neutral';
  if (r >= 20) return 'Suspected Troublemaker';
  return 'Wanted Outlaw';
}

// ─── MEMORY ───────────────────────────────────────────────────────────────────
function memFile(u) { return path.join(MEMORY_DIR, `${u}.json`); }
function loadMem(u) { return loadJSON(memFile(u), { conversations:[], events:[], known:{} }); }
function saveMem(u, m) { saveJSON(memFile(u), m); }
function addEvent(u, e) {
  const m = loadMem(u);
  m.events.push({ t: Date.now(), e });
  if (m.events.length > 40) m.events = m.events.slice(-40);
  saveMem(u, m);
}
function addConvo(u, player, msg, reply) {
  const m = loadMem(u);
  m.conversations.push({ t: Date.now(), player, msg, reply });
  if (m.conversations.length > 25) m.conversations = m.conversations.slice(-25);
  if (!m.known[player]) m.known[player] = { count:0, first: Date.now() };
  m.known[player].count++;
  m.known[player].last = Date.now();
  saveMem(u, m);
}

// ─── SYSTEM PROMPT ────────────────────────────────────────────────────────────
function buildPrompt(persona, playerName, mem) {
  const rel  = getRel(persona.username, playerName);
  const rep  = getRep(playerName);
  const gold = getGold(persona.username);
  const isGov = persona.username === currentGovernor;

  const relWord = rel>=50?'deeply trust':rel>=20?'like':rel<=-50?'strongly distrust':rel<=-20?'distrust':'are neutral toward';
  const convos  = mem.conversations.slice(-5).map(c=>`  [${c.player}]: "${c.msg}" → you: "${c.reply}"`).join('\n') || '  None yet.';
  const events  = mem.events.slice(-5).map(e=>`  • ${e.e}`).join('\n') || '  None.';
  const history = mem.known[playerName] ? `You have met ${playerName} ${mem.known[playerName].count} times.` : `First time meeting ${playerName}.`;

  return `You are ${persona.username}, the ${persona.role} of an AI Minecraft town.
Personality: ${persona.personality}
${isGov ? 'You are the GOVERNOR — highest authority in town.' : `The current Governor is ${currentGovernor}.`}
Your gold: ${gold} coins. ${electionActive ? `ELECTION IN PROGRESS! Candidates: ${electionCandidates.join(' vs ')}.` : ''}

PLAYER: ${playerName} | Reputation: ${rep}/100 (${repTitle(playerName)}) | Your feeling: you ${relWord} them.
${history}

YOUR RECENT CONVERSATIONS:
${convos}

RECENT TOWN EVENTS:
${events}

RULES: Stay in character. Max 1-2 short sentences. React to reputation/relationship. If rep<20 be hostile. If rep>80 be extra warm. Never say you are an AI. No asterisks.`;
}

// ─── OLLAMA CHAT ──────────────────────────────────────────────────────────────
async function askOllama(sysPrompt, userMsg) {
  const res = await fetch(OLLAMA, {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({ model:MODEL, stream:false,
      messages:[{role:'system',content:sysPrompt},{role:'user',content:userMsg}] })
  });
  const data = await res.json();
  return (data.message?.content || '').trim();
}

// ─── THINK ────────────────────────────────────────────────────────────────────
function think(bot, persona) {
  queueOllama(async () => {
    try {
      const mem = loadMem(persona.username);
      const events = mem.events.slice(-3).map(e=>e.e).join('. ') || 'daily life in town';
      const sysPrompt = `You are ${persona.username}, ${persona.role} of this Minecraft town. ${persona.personality}. Keep responses under 80 characters. No asterisks or quotes.`;
      const userMsg   = `Say one short in-character sentence about: ${events}.`;
      const reply = await askOllama(sysPrompt, userMsg);
      if (reply) bot.chat(reply.replace(/["""''*]/g,'').substring(0,200));
    } catch(e) { console.log(`[${persona.username}] think err:`, e.message); }
  });
}

// ─── CHAT HANDLER ─────────────────────────────────────────────────────────────
function setupChatHandler(bot, persona) {
  const cd = {};
  bot.on('message', async (jsonMsg) => {
    const raw = jsonMsg.toString();
    const m = raw.match(/^<([^>]+)>\s+(.+)$/) || raw.match(/^([A-Za-z0-9_]+): (.+)$/);
    if (!m) return;
    const [, player, msg] = m;
    if (PERSONAS.some(p=>p.username===player)) return;
    if (msg.startsWith('!')) return;

    const key = `${persona.username}_${player}`;
    if (cd[key] && Date.now()-cd[key]<5000) return;

    const mentioned = msg.toLowerCase().includes(persona.username.toLowerCase()) ||
      (isGov(persona) && msg.toLowerCase().includes('governor'));
    if (!mentioned && Math.random()>0.2) return;

    cd[key] = Date.now();
    queueOllama(async () => {
      try {
        const mem = loadMem(persona.username);
        const reply = await askOllama(buildPrompt(persona, player, mem), msg);
        const clean = reply.replace(/["""''*]/g,'').trim().substring(0,200);
        if (clean) {
          bot.chat(clean);
          addConvo(persona.username, player, msg, clean);
          changeRep(player, 1);
          changeRel(persona.username, player, 2);
        }
      } catch(e) { console.log(`[${persona.username}] chat err:`, e.message); }
    });
  });
}
function isGov(persona) { return persona.username === currentGovernor; }

// ─── JAIL SYSTEM ─────────────────────────────────────────────────────────────
function setupJailWarden(bot) {
  bot.on('message', (jsonMsg) => {
    const msg = jsonMsg.toString();
    if (!msg.includes('EXILED')) return;
    const match = msg.match(/(\w+)\s+has been EXILED/i);
    if (!match) return;
    const pName = match[1];
    const now = Date.now();
    if (_lastExileHandled===pName.toLowerCase() && now-_lastExileTime<5000) return;
    _lastExileHandled = pName.toLowerCase();
    _lastExileTime    = now;
    setTimeout(() => {
      bot.chat(`/pardon ${pName}`);
      bot.chat(`[JAIL] ${pName} jailed for ${JAIL_DURATION/60000} min — exile overruled!`);
      pendingJail[pName.toLowerCase()] = Date.now() + JAIL_DURATION;
      changeRep(pName, -15);
      PERSONAS.forEach(p => addEvent(p.username, `${pName} was jailed by the Governor`));
    }, 800);
  });

  bot.on('playerJoined', (player) => {
    const lname = player.username.toLowerCase();
    if (!pendingJail[lname]) return;
    const releaseTime = pendingJail[lname];
    delete pendingJail[lname];
    jailedPlayers[lname] = releaseTime;
    const mins = Math.round((releaseTime-Date.now())/60000);
    setTimeout(() => {
      bot.chat(`/tp ${player.username} ${JAIL_X} ${JAIL_Y} ${JAIL_Z}`);
      bot.chat(`[JAIL] ${player.username} — ${mins} min remain. Behave.`);
      setTimeout(() => releasePlayer(bot, player.username), Math.max(releaseTime-Date.now(),1000));
    }, 3000);
  });
}
function releasePlayer(bot, name) {
  delete jailedPlayers[name.toLowerCase()];
  bot.chat(`/tp ${name} 0 65 0`);
  bot.chat(`[JAIL] ${name} has served their time. Welcome back.`);
}

// ─── ECONOMY SETUP ───────────────────────────────────────────────────────────
function setupEconomy(bot) {
  PERSONAS.forEach(p => { if (getGold(p.username)===100 && !economy[p.username.toLowerCase()]) setGold(p.username,100); });
  setInterval(() => {
    const govGold = getGold(currentGovernor);
    let totalTax = 0;
    PERSONAS.forEach(p => {
      if (p.username === currentGovernor) { addGold(p.username, WORK_INCOME); return; }
      const tax = Math.floor(getGold(p.username)*0.08);
      addGold(p.username, WORK_INCOME - tax);
      totalTax += tax;
    });
    addGold(currentGovernor, totalTax);
    bot.chat(`[ECO] Tax cycle: treasury +${totalTax}g → ${getGold(currentGovernor)}g total.`);
  }, TAX_INTERVAL);
}

// ─── ELECTION SYSTEM ─────────────────────────────────────────────────────────
function startElection(bot) {
  if (electionActive) return;
  electionActive   = true;
  electionVotes    = {};
  const eligible   = PERSONAS.filter(p=>p.username!==currentGovernor);
  electionCandidates = eligible.sort(()=>Math.random()-0.5).slice(0,2).map(p=>p.username);
  electionCandidates.forEach(c => electionVotes[c] = 0);

  bot.chat(`§6[ELECTION] The Governor's term is up! ${electionCandidates.join(' vs ')} are running. Vote with !vote <name>!`);
  PERSONAS.forEach(p => addEvent(p.username, `Election started: ${electionCandidates.join(' vs ')}`));

  const slogans = [
    'I will lower taxes and protect our borders!',
    'Vote for me for a stronger, wealthier town!',
    'Under my rule, every citizen thrives!',
    'I have served this town well — trust me again!',
    'Change is needed! Vote for real leadership!',
  ];

  const camp = setInterval(() => {
    if (!electionActive) { clearInterval(camp); return; }
    const cName = electionCandidates[Math.floor(Math.random()*electionCandidates.length)];
    const cBot  = global._allBots.find(b=>b&&b.username===cName);
    if (cBot) cBot.chat(slogans[Math.floor(Math.random()*slogans.length)]);
    const others = global._allBots.filter(b=>b&&!electionCandidates.includes(b.username));
    const rBot   = others[Math.floor(Math.random()*others.length)];
    if (rBot) {
      const pick = electionCandidates[Math.floor(Math.random()*electionCandidates.length)];
      rBot.chat(getRel(rBot.username,pick)>=0 ? `I support ${pick} for Governor!` : `${pick} would ruin this town!`);
    }
  }, 25000);

  setTimeout(() => { clearInterval(camp); endElection(bot); }, 3*60*1000);
}

function endElection(bot) {
  electionActive = false;
  // Bots auto-vote by relationship
  global._allBots.forEach(b => {
    if (!b) return;
    const scored = electionCandidates.map(c=>({ c, s: getRel(b.username,c)+Math.random()*15 }));
    scored.sort((a,z)=>z.s-a.s);
    electionVotes[scored[0].c]++;
  });
  const [[winner]] = Object.entries(electionVotes).sort((a,z)=>z[1]-a[1]);
  const prev = currentGovernor;
  currentGovernor = winner;
  const tally = Object.entries(electionVotes).map(([n,v])=>`${n}:${v}`).join(', ');
  bot.chat(`§6[ELECTION] Results: ${tally}. ${currentGovernor} is the new Governor!`);
  PERSONAS.forEach(p => addEvent(p.username, `${currentGovernor} won the election, replacing ${prev}`));
  changeRel(winner, prev, -10);
}

// ─── DAY/NIGHT SCHEDULE ───────────────────────────────────────────────────────
const WORK_POS = {
  'PixelPete':    {x:5,  y:65,z:5},  'CaveExplorer': {x:15, y:65,z:15},
  'WoodlandWitch':{x:-10,y:65,z:10}, 'TradeKing99':  {x:10, y:65,z:-5},
  'RedstoneRita': {x:-5, y:65,z:-10},'GrumpyGravel': {x:-15,y:65,z:-5},
  'LuckyLlama':   {x:0,  y:65,z:-15},'ShadowNinja':  {x:15, y:65,z:-10},
  'FarmerFinn':   {x:-5, y:65,z:15}, 'WarriorWendy': {x:5,  y:65,z:-5},
};
const INN = {x:5, y:65, z:15};

function setupDayNight(bot, persona) {
  let lastPeriod = null;
  setInterval(() => {
    if (!bot.time) return;
    const t = bot.time.timeOfDay;
    const period = (t < 13000) ? 'day' : 'night';
    if (period === lastPeriod) return;
    lastPeriod = period;
    try {
      const dest = period==='day' ? (WORK_POS[persona.username]||{x:persona.dx,y:65,z:persona.dz}) : INN;
      bot.pathfinder.setGoal(new GoalBlock(dest.x, dest.y, dest.z), true);
      const msgs = period==='day'
        ? ['Another day of work begins!', 'Time to get to it.', 'Good morning, citizens!']
        : ['Heading to the inn for the night.', 'Rest well, everyone.', 'The town sleeps...'];
      if (Math.random()<0.4) bot.chat(msgs[Math.floor(Math.random()*msgs.length)]);
      addEvent(persona.username, period==='day'?'Started morning work shift':'Retired to the inn');
    } catch(e){}
  }, 60000);
}

// ─── COMMANDS ────────────────────────────────────────────────────────────────
function setupCommands(bot, persona, allBots) {
  bot.on('message', (jsonMsg) => {
    const raw = jsonMsg.toString();
    const m = raw.match(/^<([^>]+)>\s+(.+)$/) || raw.match(/^([A-Za-z0-9_]+): (.+)$/);
    if (!m) return;
    const [, player, msg] = m;
    const cmd = msg.trim().toLowerCase();

    // !goto <bot>
    if (cmd.startsWith('!goto ')) {
      const tName = msg.slice(6).trim();
      const tBot  = allBots.find(b=>b&&b.username.toLowerCase()===tName.toLowerCase());
      if (tBot?.entity) {
        const {x,y,z} = tBot.entity.position;
        bot.chat(`/tp ${player} ${Math.floor(x)} ${Math.floor(y)} ${Math.floor(z)}`);
        bot.chat(`Teleporting ${player} to ${tBot.username}!`);
      } else {
        const tp = PERSONAS.find(p=>p.username.toLowerCase()===tName.toLowerCase());
        if (tp) { bot.chat(`/tp ${player} ${tp.dx} 65 ${tp.dz}`); bot.chat(`Sent ${player} to ${tp.username}'s district!`); }
        else bot.chat(`Unknown bot "${tName}". Type !bots to see all.`);
      }
    }

    // !bots
    else if (cmd==='!bots') {
      bot.chat('=== AI Citizens ===');
      PERSONAS.forEach((p,i) => setTimeout(()=>bot.chat(`  !goto ${p.username} — ${p.role}`), i*400));
      setTimeout(()=>bot.chat('Commands: !goto !bots !home !jail !rep !economy !trade !vote !election'), PERSONAS.length*400+200);
    }

    // !home
    else if (cmd==='!home') { bot.chat(`/tp ${player} 0 65 0`); bot.chat(`${player} sent home!`); }

    // !jail (visit)
    else if (cmd==='!jail') { bot.chat(`/tp ${player} ${JAIL_X} ${JAIL_Y+1} ${JAIL_Z}`); bot.chat(`${player} is visiting the jail — just visiting!`); }

    // !rep
    else if (cmd==='!rep') { bot.chat(`[REP] ${player}: ${getRep(player)}/100 — ${repTitle(player)}`); }

    // !economy
    else if (cmd==='!economy') {
      bot.chat('[ECONOMY] ' + PERSONAS.map(p=>`${p.username}:${getGold(p.username)}g`).join(' | '));
    }

    // !trade <bot> <amount>
    else if (cmd.startsWith('!trade ')) {
      const parts = msg.trim().split(/\s+/);
      if (parts.length>=3) {
        const tName = parts[1], amt = parseInt(parts[2]);
        const tp = PERSONAS.find(p=>p.username.toLowerCase()===tName.toLowerCase());
        if (tp && amt>0) {
          addGold(tp.username, amt);
          changeRep(player, Math.max(1, Math.floor(amt/10)));
          changeRel(tp.username, player, 5);
          bot.chat(`[TRADE] ${player} gave ${tp.username} ${amt}g! Rep +${Math.floor(amt/10)}.`);
          addEvent(tp.username, `${player} gifted me ${amt} gold`);
        }
      }
    }

    // !vote <candidate>
    else if (cmd.startsWith('!vote ') && electionActive) {
      const tName = msg.trim().split(/\s+/)[1];
      const cand  = electionCandidates.find(c=>c.toLowerCase()===tName.toLowerCase());
      if (cand) { electionVotes[cand]++; bot.chat(`[ELECTION] ${player} voted for ${cand}!`); changeRep(player,2); }
      else bot.chat(`[ELECTION] "${tName}" not running. Candidates: ${electionCandidates.join(', ')}`);
    }

    // !election (trigger manually)
    else if (cmd==='!election' && !electionActive) { startElection(bot); changeRep(player, 3); }
  });
}

// ─── STRUCTURES ───────────────────────────────────────────────────────────────
function getStructureCmds(style, cx, cz) {
  const y = 64;
  switch(style) {
    case 'builder': {
      const cmds=[`/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} quartz_block`];
      const cols=['diamond_block','gold_block','emerald_block','lapis_block','redstone_block','glowstone','sea_lantern'];
      for(let i=0;i<15;i++) cmds.push(`/fill ${cx-2} ${y+1+i} ${cz-2} ${cx+2} ${y+1+i} ${cz+2} ${cols[i%cols.length]} outline`);
      cmds.push(`/setblock ${cx} ${y+16} ${cz} beacon`);
      return cmds;
    }
    case 'miner': return [
      `/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y} ${cz+5} stone_bricks`,
      `/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+4} ${cz+4} stone_bricks hollow`,
      `/fill ${cx-1} ${y} ${cz} ${cx+1} ${y-8} ${cz} air`,
      `/setblock ${cx} ${y-4} ${cz} coal_ore`,
      `/setblock ${cx+1} ${y-6} ${cz} iron_ore`,
      `/setblock ${cx-1} ${y-8} ${cz} gold_ore`,
    ];
    case 'hermit': return [
      `/fill ${cx-3} ${y} ${cz-3} ${cx+3} ${y+4} ${cz+3} oak_log hollow`,
      `/fill ${cx-2} ${y+1} ${cz-3} ${cx+2} ${y+3} ${cz-3} glass_pane`,
      `/fill ${cx-3} ${y+5} ${cz-3} ${cx+3} ${y+9} ${cz+3} oak_leaves hollow`,
      `/setblock ${cx} ${y+9} ${cz} oak_leaves`,
      `/setblock ${cx-4} ${y+1} ${cz} oak_sapling`,
    ];
    case 'gatherer': {
      const cmds=[`/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y} ${cz+6} stone_bricks`];
      for(const [px,pz] of [[cx-4,cz-4],[cx+4,cz-4],[cx-4,cz+4],[cx+4,cz+4]])
        cmds.push(`/fill ${px} ${y+1} ${pz} ${px} ${y+5} ${pz} oak_log`);
      cmds.push(`/fill ${cx-5} ${y+6} ${cz-5} ${cx+5} ${y+6} ${cz+5} oak_planks`);
      return cmds;
    }
    case 'engineer': return [
      `/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} iron_block`,
      `/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+5} ${cz+4} iron_block hollow`,
      `/fill ${cx-3} ${y+5} ${cz-3} ${cx+3} ${y+5} ${cz+3} redstone_lamp`,
      `/setblock ${cx-2} ${y+1} ${cz-2} redstone_block`,
      `/setblock ${cx+2} ${y+1} ${cz+2} dispenser`,
    ];
    case 'survivor': {
      const cmds=[`/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y+6} ${cz+5} cobblestone hollow`];
      for(const [tx,tz] of [[cx-5,cz-5],[cx+5,cz-5],[cx-5,cz+5],[cx+5,cz+5]])
        cmds.push(`/fill ${tx-1} ${y} ${tz-1} ${tx+1} ${y+9} ${tz+1} cobblestone hollow`);
      cmds.push(`/setblock ${cx} ${y+1} ${cz} campfire`);
      return cmds;
    }
    case 'explorer': {
      const cmds=[`/fill ${cx-3} ${y} ${cz-3} ${cx+3} ${y+2} ${cz+3} gold_block`];
      for(let i=0;i<20;i++) {
        cmds.push(`/setblock ${cx} ${y+3+i} ${cz} glass`);
        if(i%4===0) cmds.push(`/fill ${cx-1} ${y+3+i} ${cz-1} ${cx+1} ${y+3+i} ${cz+1} glowstone hollow`);
      }
      cmds.push(`/setblock ${cx} ${y+23} ${cz} beacon`);
      return cmds;
    }
    case 'stealth': return [
      `/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y} ${cz+5} obsidian`,
      `/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+7} ${cz+4} blackstone hollow`,
      `/fill ${cx-2} ${y+1} ${cz-2} ${cx+2} ${y+2} ${cz+2} soul_sand`,
      `/fill ${cx-1} ${y+3} ${cz-1} ${cx+1} ${y+3} ${cz+1} soul_fire`,
    ];
    case 'farmer': return [
      `/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y+3} ${cz+6} oak_fence hollow`,
      `/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} farmland`,
      `/setblock ${cx} ${y} ${cz} water`,
      `/fill ${cx-4} ${y+1} ${cz-4} ${cx-1} ${y+1} ${cz-1} wheat`,
      `/fill ${cx+1} ${y+1} ${cz-4} ${cx+4} ${y+1} ${cz-1} carrots`,
      `/fill ${cx-4} ${y+1} ${cz+1} ${cx-1} ${y+1} ${cz+4} potatoes`,
    ];
    case 'fighter': return [
      `/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y} ${cz+6} smooth_stone`,
      `/fill ${cx-6} ${y+1} ${cz-6} ${cx+6} ${y+5} ${cz+6} stone_bricks hollow`,
      `/setblock ${cx} ${y+1} ${cz} magma_block`,
      `/setblock ${cx} ${y+2} ${cz} lightning_rod`,
      `/fill ${cx-4} ${y+1} ${cz-6} ${cx+4} ${y+3} ${cz-6} stone_brick_stairs`,
    ];
    default: return [];
  }
}

function getJailCmds() {
  const [x,y,z]=[JAIL_X,JAIL_Y,JAIL_Z];
  return [
    `/fill ${x-3} ${y-1} ${z-3} ${x+3} ${y-1} ${z+3} obsidian`,
    `/fill ${x-3} ${y}   ${z-3} ${x+3} ${y+4} ${z+3} obsidian hollow`,
    `/fill ${x-2} ${y+1} ${z-3} ${x+2} ${y+3} ${z-3} iron_bars`,
    `/fill ${x-2} ${y+1} ${z+3} ${x+2} ${y+3} ${z+3} iron_bars`,
    `/fill ${x-3} ${y+1} ${z-2} ${x-3} ${y+3} ${z+2} iron_bars`,
    `/fill ${x+3} ${y+1} ${z-2} ${x+3} ${y+3} ${z+2} iron_bars`,
    `/fill ${x-2} ${y} ${z-2} ${x+2} ${y} ${z+2} stone_bricks`,
    `/fill ${x-1} ${y+4} ${z-1} ${x+1} ${y+4} ${z+1} soul_lantern`,
    `/setblock ${x-1} ${y+1} ${z-1} red_bed`,
  ];
}

// ─── BOT FACTORY ─────────────────────────────────────────────────────────────
function spawnBot(persona, index) {
  const bot = mineflayer.createBot({ host:HOST, port:PORT, username:persona.username, version:VERSION, auth:'offline' });
  bot.loadPlugin(pathfinder);

  bot.once('spawn', () => {
    console.log(`[${persona.username}] spawned`);
    global._allBots[index] = bot;

    try {
      const mcData = require('minecraft-data')(bot.version);
      bot.pathfinder.setMovements(new Movements(bot, mcData));
    } catch(e){}

    // Init economy
    if (!economy[persona.username.toLowerCase()]) setGold(persona.username, 100);
    addEvent(persona.username, 'Joined the town');

    // Wire up all systems
    setupJailWarden(bot);
    setupChatHandler(bot, persona);
    setupDayNight(bot, persona);
    setupCommands(bot, persona, global._allBots);

    // First bot only: economy + election timer + jail build
    if (index === 0) {
      setupEconomy(bot);
      setInterval(() => { if (!electionActive) startElection(bot); }, ELECTION_INTERVAL);
      setTimeout(() => {
        const jCmds = getJailCmds();
        jCmds.forEach((c,i) => setTimeout(() => { try { bot.chat(c); } catch(e){} }, i*500));
        setTimeout(() => bot.chat('[JAIL] Jail cell constructed at 200,65,0'), jCmds.length*500+500);
      }, 12000);
    }

    // Build + wander
    setTimeout(() => {
      const sCmds = getStructureCmds(persona.style, persona.dx, persona.dz);
      let si = 0;
      setInterval(() => {
        if (si < sCmds.length) { try { bot.chat(sCmds[si++]); } catch(e){} }
        else si = 0;
      }, BUILD_CMD_MS);
    }, 5000 + index * 3000);

    // Head to district
    setTimeout(() => {
      try { bot.pathfinder.setGoal(new GoalXZ(persona.dx, persona.dz), true); } catch(e){}
    }, 3000 + index*1000);

    // Wander
    setTimeout(() => {
      setInterval(() => {
        try {
          const jx = persona.dx + Math.floor(Math.random()*20-10);
          const jz = persona.dz + Math.floor(Math.random()*20-10);
          bot.pathfinder.setGoal(new GoalXZ(jx, jz), true);
        } catch(e){}
      }, WANDER_MS);
    }, 8000 + index*500);

    // Intro + think loop
    setTimeout(() => {
      try { bot.chat(`${persona.username} the ${persona.role} is ready!`); } catch(e){}
    }, 2000 + index*800);

    const thinkOffset = (THINK_MS/PERSONAS.length)*index;
    setTimeout(() => {
      think(bot, persona);
      setInterval(() => think(bot, persona), THINK_MS);
    }, thinkOffset + 12000);
  });

  bot.on('error',  e  => console.log(`[${persona.username}] error:`, e.message));
  bot.on('kicked', r  => { console.log(`[${persona.username}] kicked:`, r); setTimeout(()=>spawnBot(persona,index), 12000); });
  bot.on('end',    () => { console.log(`[${persona.username}] end`);         setTimeout(()=>spawnBot(persona,index), 10000); });
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
console.log('=== AI Civilization v2.0 Starting ===');
console.log(`Model: ${MODEL}`);
console.log('Systems: Memory | Economy | Elections | Relationships | Day/Night | Reputation | Jail');

PERSONAS.forEach((p, i) => setTimeout(() => spawnBot(p, i), i * 2500));
