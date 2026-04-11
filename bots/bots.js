/**
 * AI Governor - 10 Autonomous Bot Players
 * Powered by Ollama (local AI, completely free, no API keys)
 * 
 * Requirements: Ollama running locally with llama3.2 pulled
 * Install: https://ollama.com  then run: ollama pull llama3.2
 */

const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { GoalXZ, GoalFollow, GoalBlock } = goals;
const vec3    = require('vec3');
const http    = require('http');

// ── CONFIG ─────────────────────────────────────────────────────────────────
const MC_HOST     = 'localhost';
const MC_PORT     = 25565;
const MC_VERSION  = '1.21.1';
const OLLAMA_HOST = 'localhost';
const OLLAMA_PORT = 11434;
const OLLAMA_MODEL = 'llama3.2';  // Change to 'mistral' or 'llama3.1' if you prefer
const THINK_MS    = 25000;         // How often each bot makes a decision (ms)

// ── PERSONALITIES ──────────────────────────────────────────────────────────
const BOTS = [
  { name:'PixelPete',     trait:'Enthusiastic builder who loves making big colorful towers',    style:'builder'  },
  { name:'CaveExplorer',  trait:'Brave spelunker obsessed with finding diamonds underground',   style:'miner'    },
  { name:'WoodlandWitch', trait:'Mysterious hermit who collects plants and lives in the forest',style:'hermit'   },
  { name:'TradeKing99',   trait:'Shrewd merchant obsessed with accumulating resources',         style:'gatherer' },
  { name:'RedstoneRita',  trait:'Tech-obsessed engineer who only cares about automation',       style:'engineer' },
  { name:'GrumpyGravel',  trait:'Grumpy veteran who complains about everything',               style:'survivor' },
  { name:'LuckyLlama',    trait:'Optimistic explorer who finds joy in everything',             style:'explorer' },
  { name:'ShadowNinja',   trait:'Silent collector who gathers resources without being noticed', style:'stealth'  },
  { name:'FarmerFinn',    trait:'Calm patient farmer who loves crops and animals',             style:'farmer'   },
  { name:'WarriorWendy',  trait:'Fierce fighter who wants to battle every mob she sees',       style:'fighter'  },
];

// ── OLLAMA AI ──────────────────────────────────────────────────────────────
function askOllama(prompt) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: OLLAMA_MODEL,
      prompt: prompt,
      stream: false,
      options: { temperature: 0.9, num_predict: 120 }
    });

    const req = http.request({
      hostname: OLLAMA_HOST,
      port: OLLAMA_PORT,
      path: '/api/generate',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body)
      },
      timeout: 45000  // Ollama can take time on first call
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const p = JSON.parse(d);
          if (p.error) return reject(new Error('Ollama: ' + p.error));
          resolve(p.response || '');
        } catch(e) {
          reject(new Error('Ollama bad JSON: ' + d.slice(0, 100)));
        }
      });
    });

    req.on('error', (e) => {
      if (e.code === 'ECONNREFUSED') {
        reject(new Error('Ollama not running! Start it with: ollama serve'));
      } else {
        reject(e);
      }
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('Ollama timeout')); });
    req.write(body);
    req.end();
  });
}

// ── SAFE ACTION EXECUTOR ───────────────────────────────────────────────────
function safeAction(bot, action, param) {
  if (!bot || !bot.entity) return;
  try {
    switch (action) {

      case 'chat':
        if (param && typeof param === 'string') {
          bot.chat(param.replace(/[\n\r]/g, ' ').trim().slice(0, 200));
        }
        break;

      case 'walk': {
        const x = bot.entity.position.x + (Math.random() - 0.5) * 60;
        const z = bot.entity.position.z + (Math.random() - 0.5) * 60;
        bot.pathfinder.setGoal(new GoalXZ(Math.floor(x), Math.floor(z)));
        break;
      }

      case 'mine': {
        const ores = [
          'diamond_ore','deepslate_diamond_ore','gold_ore','deepslate_gold_ore',
          'iron_ore','deepslate_iron_ore','coal_ore','deepslate_coal_ore',
          'oak_log','birch_log','spruce_log','jungle_log'
        ];
        let found = false;
        for (const name of ores) {
          const bt = bot.registry.blocksByName[name];
          if (!bt) continue;
          const blk = bot.findBlock({ matching: bt.id, maxDistance: 28 });
          if (blk) {
            bot.pathfinder.setGoal(new GoalBlock(blk.position.x, blk.position.y, blk.position.z));
            setTimeout(() => {
              try {
                if (bot.entity && bot.canDigBlock && bot.canDigBlock(blk)) {
                  bot.dig(blk).catch(() => {});
                }
              } catch(e) {}
            }, 3500);
            found = true;
            break;
          }
        }
        if (!found) {
          const x = bot.entity.position.x + (Math.random() - 0.5) * 40;
          const z = bot.entity.position.z + (Math.random() - 0.5) * 40;
          bot.pathfinder.setGoal(new GoalXZ(Math.floor(x), Math.floor(z)));
        }
        break;
      }

      case 'build': {
        const mats = ['dirt','cobblestone','oak_planks','oak_log','stone','gravel'];
        for (const mat of mats) {
          const item = bot.inventory.items().find(i => i.name === mat);
          if (!item) continue;
          bot.equip(item, 'hand').then(() => {
            try {
              const pos = bot.entity.position.floored().offset(
                Math.floor(Math.random() * 3) - 1, 0, Math.floor(Math.random() * 3) - 1
              );
              const ref = bot.blockAt(pos.offset(0, -1, 0));
              if (ref && ref.name !== 'air') {
                bot.placeBlock(ref, vec3(0, 1, 0)).catch(() => {});
              }
            } catch(e) {}
          }).catch(() => {});
          break;
        }
        break;
      }

      case 'fight': {
        const mob = Object.values(bot.entities).find(e =>
          e && e.type === 'mob' && e.position &&
          e.position.distanceTo(bot.entity.position) < 16
        );
        if (mob) {
          bot.pathfinder.setGoal(new GoalFollow(mob, 2));
          setTimeout(() => { try { if (bot.entity) bot.attack(mob); } catch(e) {} }, 1500);
        } else {
          const x = bot.entity.position.x + (Math.random() - 0.5) * 50;
          const z = bot.entity.position.z + (Math.random() - 0.5) * 50;
          bot.pathfinder.setGoal(new GoalXZ(Math.floor(x), Math.floor(z)));
        }
        break;
      }

      case 'follow': {
        const players = Object.values(bot.entities).filter(e =>
          e && e.type === 'player' && e.username && e.username !== bot.username
        );
        if (players.length > 0) {
          const t = players[Math.floor(Math.random() * players.length)];
          bot.pathfinder.setGoal(new GoalFollow(t, 3));
          setTimeout(() => { try { bot.pathfinder.setGoal(null); } catch(e) {} }, 12000);
        }
        break;
      }

      case 'look':
        bot.look(Math.random() * Math.PI * 2, (Math.random() - 0.5) * Math.PI * 0.5, false).catch(() => {});
        break;

      default:
        try { bot.clearControlStates(); } catch(e) {}
    }
  } catch(err) {
    console.log(`[${bot.username}] action error (${action}): ${err.message}`);
  }
}

// ── BOT BRAIN ──────────────────────────────────────────────────────────────
async function think(bot, persona, state) {
  if (!state.alive || !bot.entity) return;

  let pos, nearby, mobs;
  try {
    pos    = bot.entity.position;
    nearby = Object.values(bot.entities)
      .filter(e => e && e.type === 'player' && e.username && e.username !== bot.username)
      .map(e => e.username).slice(0, 4);
    mobs   = Object.values(bot.entities)
      .filter(e => e && e.type === 'mob' && e.position && e.position.distanceTo(pos) < 16)
      .map(e => e.name || 'mob').slice(0, 3);
  } catch(e) { return; }

  // Compact prompt for Ollama - shorter = faster
  const prompt =
    `You are ${bot.username} in Minecraft.\n` +
    `Personality: ${persona.trait}\n` +
    `Position: x=${Math.round(pos.x)} y=${Math.round(pos.y)} z=${Math.round(pos.z)}\n` +
    `Health: ${Math.round(bot.health||20)}/20  Food: ${Math.round(bot.food||20)}/20\n` +
    `Nearby players: ${nearby.join(', ')||'none'}\n` +
    `Nearby mobs: ${mobs.join(', ')||'none'}\n` +
    `\nChoose ONE action. Reply with ONLY valid JSON, nothing else:\n` +
    `{"action":"ACTION","param":"OPTIONAL"}\n` +
    `Actions: chat, walk, mine, build, fight, follow, look, idle\n` +
    `Only use chat if you have something genuine in character to say (max 150 chars).`;

  try {
    const raw = await askOllama(prompt);
    if (!state.alive) return;

    const match = raw.match(/\{[^{}]*\}/);
    if (!match) return;

    let parsed;
    try { parsed = JSON.parse(match[0]); } catch(e) { return; }

    const action = (parsed.action || 'idle').toLowerCase().trim();
    const param  = parsed.param ? String(parsed.param).trim() : '';

    console.log(`[${bot.username}] ${action}${param ? ' → ' + param.slice(0, 60) : ''}`);
    safeAction(bot, action, param);

  } catch(err) {
    if (err.message.includes('not running')) {
      console.log(`\n  ⚠  ${err.message}`);
      console.log('  Run: ollama serve\n');
    } else if (!err.message.includes('timeout')) {
      console.log(`[${bot.username}] think error: ${err.message}`);
    }
  }
}

// ── RECONNECT TRACKING ─────────────────────────────────────────────────────
const reconnects = {};

function scheduleReconnect(persona, idx, baseMs) {
  reconnects[persona.name] = (reconnects[persona.name] || 0) + 1;
  const delay = Math.min(baseMs * Math.pow(1.5, reconnects[persona.name] - 1), 120000);
  console.log(`[RECONNECT] ${persona.name} in ${Math.round(delay/1000)}s (attempt #${reconnects[persona.name]})`);
  setTimeout(() => spawnBot(persona, idx), delay);
}

// ── SPAWN BOT ──────────────────────────────────────────────────────────────
function spawnBot(persona, idx) {
  console.log(`[SPAWN] Creating ${persona.name}...`);

  let bot;
  try {
    bot = mineflayer.createBot({
      host: MC_HOST, port: MC_PORT,
      username: persona.name,
      version: MC_VERSION,
      auth: 'offline',
      checkTimeoutInterval: 30000,
      hideErrors: false,
    });
  } catch(e) {
    console.log(`[ERROR] Can't create ${persona.name}: ${e.message}`);
    scheduleReconnect(persona, idx, 15000);
    return;
  }

  const state = { alive: false, thinkInterval: null };
  bot.loadPlugin(pathfinder);

  bot.once('spawn', () => {
    state.alive = true;
    reconnects[persona.name] = 0; // reset counter on successful connect
    console.log(`[ONLINE] ${persona.name} joined!`);

    try {
      const mv = new Movements(bot);
      mv.canDig        = true;
      mv.allowSprinting = true;
      mv.allowParkour  = false;
      mv.maxDropDown   = 3;
      bot.pathfinder.setMovements(mv);
    } catch(e) {}

    // Stagger think loops across all bots so Ollama isn't overloaded
    const offset = idx * Math.floor(THINK_MS / BOTS.length);
    setTimeout(() => {
      if (!state.alive) return;
      think(bot, persona, state);
      state.thinkInterval = setInterval(() => {
        if (state.alive) think(bot, persona, state);
      }, THINK_MS);
    }, 6000 + offset);

    // Intro message
    setTimeout(() => {
      if (!state.alive) return;
      try {
        const intros = [
          `${persona.name} has arrived!`,
          `Hey everyone, ${persona.name} here.`,
          `*${persona.name} looks around curiously*`,
          `${persona.name} is ready to play!`,
        ];
        bot.chat(intros[Math.floor(Math.random() * intros.length)]);
      } catch(e) {}
    }, 3000 + idx * 700);
  });

  // Respond to chat mentioning this bot
  bot.on('chat', (username, message) => {
    try {
      if (!state.alive || username === bot.username) return;
      if (!message.toLowerCase().includes(bot.username.toLowerCase())) return;
      if (Math.random() > 0.65) return;
      setTimeout(async () => {
        if (!state.alive) return;
        try {
          const reply = await askOllama(
            `You are ${bot.username}: ${persona.trait}\n` +
            `${username} said to you: "${message.slice(0, 100)}"\n` +
            `Reply in 1 short sentence in character. No quotes. Just the reply.`
          );
          if (reply && state.alive) {
            const clean = reply.replace(/^["'`*]+|["'`*]+$/g, '').trim().slice(0, 200);
            if (clean) bot.chat(clean);
          }
        } catch(e) {}
      }, 1500 + Math.random() * 2000);
    } catch(e) {}
  });

  bot.on('death', () => {
    console.log(`[DEATH] ${persona.name} died — respawning`);
    setTimeout(() => { try { if (state.alive) bot.respawn(); } catch(e) {} }, 1000);
  });

  bot.on('entityHurt', (entity) => {
    try {
      if (!state.alive || entity !== bot.entity) return;
      if ((bot.health || 20) < 7) {
        bot.pathfinder.setGoal(null);
        bot.clearControlStates();
        const x = bot.entity.position.x + (Math.random() - 0.5) * 40;
        const z = bot.entity.position.z + (Math.random() - 0.5) * 40;
        bot.pathfinder.setGoal(new GoalXZ(Math.floor(x), Math.floor(z)));
      }
    } catch(e) {}
  });

  bot.on('kicked', (reason) => {
    if (!state.alive) return;
    state.alive = false;
    clearInterval(state.thinkInterval);
    const msg = typeof reason === 'string' ? reason : JSON.stringify(reason);
    console.log(`[KICK] ${persona.name}: ${msg.slice(0, 100)}`);
    scheduleReconnect(persona, idx, 20000);
  });

  bot.on('error', (err) => {
    if (err.code === 'ECONNREFUSED') return;
    console.log(`[ERROR] ${persona.name}: ${err.message}`);
  });

  bot.on('end', (reason) => {
    if (!state.alive) return;
    state.alive = false;
    clearInterval(state.thinkInterval);
    console.log(`[DC] ${persona.name} disconnected (${reason || 'unknown'}) — reconnecting in 12s`);
    scheduleReconnect(persona, idx, 12000);
  });
}

// ── START ──────────────────────────────────────────────────────────────────
console.log('');
console.log('  ╔══════════════════════════════════════════════╗');
console.log('  ║   AI PLAYERS — 10 Autonomous Bots            ║');
console.log('  ║   Powered by Ollama (' + OLLAMA_MODEL + ')              ║');
console.log('  ╚══════════════════════════════════════════════╝');
console.log('');
console.log('  Connecting to Minecraft: ' + MC_HOST + ':' + MC_PORT);
console.log('  Using Ollama model: ' + OLLAMA_MODEL);
console.log('  Make sure START-SERVER.bat is running first!');
console.log('');

// Spawn bots 4 seconds apart so server isn't flooded
BOTS.forEach((p, i) => setTimeout(() => spawnBot(p, i), i * 4000));

process.on('SIGINT', () => { console.log('\n  Shutting down all bots...'); process.exit(0); });
process.on('uncaughtException',   err => console.log('  Uncaught: ' + err.message));
process.on('unhandledRejection',  r   => console.log('  Rejection: ' + (r?.message || r)));
