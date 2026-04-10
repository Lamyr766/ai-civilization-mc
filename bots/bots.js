// AI Civilization Bots - with Jail Warden System
// 10 personality bots that build their own districts + one acts as jail warden
// Governor can no longer permanently ban - exiled players are jailed for 5 minutes instead

const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals: { GoalXZ } } = require('mineflayer-pathfinder');
const fetch = (...args) => import('node-fetch').then(({ default: f }) => f(...args));

// ─── Server Config ───────────────────────────────────────────────────────────
const HOST    = 'localhost';
const PORT    = 25565;
const VERSION = '1.21.1';

// ─── AI Config ───────────────────────────────────────────────────────────────
const OLLAMA_URL   = 'http://127.0.0.1:11434/api/chat';
const OLLAMA_MODEL = 'llama3.2:1b';
const THINK_MS     = 28000;   // how often each bot speaks
const BUILD_CMD_MS = 2500;    // ms between /fill commands
const WANDER_MS    = 14000;   // how often bots wander

// ─── Jail Config ─────────────────────────────────────────────────────────────
const JAIL_X        = 200;
const JAIL_Y        = 65;
const JAIL_Z        = 0;
const JAIL_DURATION = 5 * 60 * 1000; // 5 minutes in ms
const RELEASE_X     = 0;
const RELEASE_Y     = 65;
const RELEASE_Z     = 0;

// Tracks players currently in jail { playerName: releaseTimestamp }
const jailedPlayers   = {};
// Tracks players awaiting jail on next login (they were kicked+banned and we pardoned them)
const pendingJail     = {};

// ─── Bot Personas ─────────────────────────────────────────────────────────────
const BOTS = [
  { username: 'PixelPete',     style: 'builder',  dx:  60, dz:   0, districtName: 'Innovation Quarter' },
  { username: 'CaveExplorer',  style: 'miner',    dx:  42, dz:  42, districtName: 'Mining District'    },
  { username: 'WoodlandWitch', style: 'hermit',   dx:   0, dz:  60, districtName: 'Forest Enclave'     },
  { username: 'TradeKing99',   style: 'gatherer', dx: -42, dz:  42, districtName: 'Grand Bazaar'       },
  { username: 'RedstoneRita',  style: 'engineer', dx: -60, dz:   0, districtName: 'Tech District'      },
  { username: 'GrumpyGravel',  style: 'survivor', dx: -42, dz: -42, districtName: 'Stone Fortress'     },
  { username: 'LuckyLlama',    style: 'explorer', dx:   0, dz: -60, districtName: 'Lucky Beacon'       },
  { username: 'ShadowNinja',   style: 'stealth',  dx:  42, dz: -42, districtName: 'Shadow Temple'      },
  { username: 'FarmerFinn',    style: 'farmer',   dx:  22, dz:  22, districtName: 'Golden Farm'        },
  { username: 'WarriorWendy',  style: 'fighter',  dx: -22, dz: -22, districtName: 'Battle Arena'       },
];

// ─── Ollama Serial Queue ──────────────────────────────────────────────────────
let _ollamaQueue = Promise.resolve();
function queueOllama(fn) {
  _ollamaQueue = _ollamaQueue.then(fn).catch(() => {});
  return _ollamaQueue;
}

// ─── Ollama Chat ──────────────────────────────────────────────────────────────
async function askOllama(systemPrompt, userMsg) {
  const res = await fetch(OLLAMA_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      stream: false,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userMsg }
      ]
    })
  });
  const data = await res.json();
  return (data.message?.content || '').trim();
}

// ─── Structure Build Commands ─────────────────────────────────────────────────
function getStructureCmds(style, cx, cz) {
  const y = 64;
  switch (style) {

    case 'builder': { // Rainbow Skyscraper
      const cmds = [];
      cmds.push(`/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} quartz_block`);
      const colors = ['diamond_block','gold_block','emerald_block','lapis_block','redstone_block','glowstone','sea_lantern'];
      for (let i = 0; i < 15; i++) {
        const yy = y + 1 + i;
        const col = colors[i % colors.length];
        cmds.push(`/fill ${cx-2} ${yy} ${cz-2} ${cx+2} ${yy} ${cz+2} ${col} outline`);
      }
      cmds.push(`/setblock ${cx} ${y+16} ${cz} beacon`);
      cmds.push(`/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y} ${cz+6} glass`);
      return cmds;
    }

    case 'miner': { // Mine Complex
      const cmds = [];
      cmds.push(`/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y} ${cz+5} stone_bricks`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+4} ${cz+4} air`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+4} ${cz+4} stone_bricks hollow`);
      cmds.push(`/fill ${cx-1} ${y+3} ${cz-4} ${cx+1} ${y+5} ${cz-4} air`); // arch entrance
      cmds.push(`/fill ${cx-1} ${y} ${cz} ${cx+1} ${y-8} ${cz} air`); // mineshaft
      cmds.push(`/setblock ${cx} ${y-4} ${cz} coal_ore`);
      cmds.push(`/setblock ${cx+1} ${y-6} ${cz} iron_ore`);
      cmds.push(`/setblock ${cx-1} ${y-8} ${cz} gold_ore`);
      return cmds;
    }

    case 'hermit': { // Forest Cottage
      const cmds = [];
      cmds.push(`/fill ${cx-3} ${y} ${cz-3} ${cx+3} ${y} ${cz+3} dirt`);
      cmds.push(`/fill ${cx-3} ${y} ${cz-3} ${cx+3} ${y} ${cz+3} oak_planks hollow`);
      cmds.push(`/fill ${cx-3} ${y+1} ${cz-3} ${cx+3} ${y+4} ${cz+3} oak_log hollow`);
      cmds.push(`/fill ${cx-2} ${y+1} ${cz-3} ${cx+2} ${y+3} ${cz-3} glass_pane`);
      cmds.push(`/fill ${cx-2} ${y+1} ${cz+3} ${cx+2} ${y+3} ${cz+3} glass_pane`);
      cmds.push(`/fill ${cx-3} ${y+5} ${cz-3} ${cx+3} ${y+9} ${cz+3} oak_leaves hollow`);
      cmds.push(`/fill ${cx-2} ${y+6} ${cz-2} ${cx+2} ${y+9} ${cz+2} oak_leaves hollow`);
      cmds.push(`/fill ${cx-1} ${y+7} ${cz-1} ${cx+1} ${y+9} ${cz+1} oak_leaves hollow`);
      cmds.push(`/setblock ${cx} ${y+9} ${cz} oak_leaves`);
      // garden
      cmds.push(`/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y} ${cz+5} grass_block`);
      cmds.push(`/setblock ${cx-4} ${y+1} ${cz} oak_sapling`);
      cmds.push(`/setblock ${cx+4} ${y+1} ${cz} birch_sapling`);
      return cmds;
    }

    case 'gatherer': { // Grand Market
      const cmds = [];
      cmds.push(`/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y} ${cz+6} stone_bricks`);
      // 4 pillars
      for (const [px, pz] of [[cx-4,cz-4],[cx+4,cz-4],[cx-4,cz+4],[cx+4,cz+4]]) {
        cmds.push(`/fill ${px} ${y+1} ${pz} ${px} ${y+5} ${pz} oak_log`);
      }
      // stalls
      cmds.push(`/setblock ${cx-2} ${y+1} ${cz-2} barrel`);
      cmds.push(`/setblock ${cx+2} ${y+1} ${cz-2} chest`);
      cmds.push(`/setblock ${cx-2} ${y+1} ${cz+2} barrel`);
      cmds.push(`/setblock ${cx+2} ${y+1} ${cz+2} chest`);
      // roof
      cmds.push(`/fill ${cx-5} ${y+6} ${cz-5} ${cx+5} ${y+6} ${cz+5} oak_planks`);
      // lanterns
      for (const [lx, lz] of [[cx-4,cz],[cx+4,cz],[cx,cz-4],[cx,cz+4]]) {
        cmds.push(`/setblock ${lx} ${y+2} ${lz} lantern`);
      }
      return cmds;
    }

    case 'engineer': { // Tech Lab
      const cmds = [];
      cmds.push(`/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} iron_block`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+5} ${cz+4} iron_block hollow`);
      cmds.push(`/fill ${cx-3} ${y+1} ${cz-4} ${cx+3} ${y+4} ${cz-4} iron_bars`);
      cmds.push(`/fill ${cx-3} ${y+1} ${cz+4} ${cx+3} ${y+4} ${cz+4} iron_bars`);
      // interior
      cmds.push(`/setblock ${cx-2} ${y+1} ${cz-2} redstone_block`);
      cmds.push(`/setblock ${cx+2} ${y+1} ${cz-2} observer`);
      cmds.push(`/setblock ${cx-2} ${y+1} ${cz+2} piston`);
      cmds.push(`/setblock ${cx+2} ${y+1} ${cz+2} dispenser`);
      // ceiling lights
      cmds.push(`/fill ${cx-3} ${y+5} ${cz-3} ${cx+3} ${y+5} ${cz+3} redstone_lamp`);
      return cmds;
    }

    case 'survivor': { // Stone Fortress
      const cmds = [];
      cmds.push(`/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y+6} ${cz+5} cobblestone hollow`);
      // 4 corner towers
      for (const [tx, tz] of [[cx-5,cz-5],[cx+5,cz-5],[cx-5,cz+5],[cx+5,cz+5]]) {
        cmds.push(`/fill ${tx-1} ${y} ${tz-1} ${tx+1} ${y+9} ${tz+1} cobblestone hollow`);
      }
      // crenelations
      for (let i = cx-5; i <= cx+5; i += 2) {
        cmds.push(`/setblock ${i} ${y+7} ${cz-5} cobblestone`);
        cmds.push(`/setblock ${i} ${y+7} ${cz+5} cobblestone`);
      }
      for (let i = cz-5; i <= cz+5; i += 2) {
        cmds.push(`/setblock ${cx-5} ${y+7} ${i} cobblestone`);
        cmds.push(`/setblock ${cx+5} ${y+7} ${i} cobblestone`);
      }
      cmds.push(`/setblock ${cx} ${y+1} ${cz} campfire`);
      return cmds;
    }

    case 'explorer': { // Lucky Beacon
      const cmds = [];
      cmds.push(`/fill ${cx-3} ${y} ${cz-3} ${cx+3} ${y+2} ${cz+3} gold_block`);
      for (let i = 0; i < 20; i++) {
        const yy = y + 3 + i;
        cmds.push(`/setblock ${cx} ${yy} ${cz} glass`);
        if (i % 4 === 0) {
          cmds.push(`/fill ${cx-1} ${yy} ${cz-1} ${cx+1} ${yy} ${cz+1} glowstone hollow`);
        }
      }
      cmds.push(`/setblock ${cx} ${y+23} ${cz} beacon`);
      cmds.push(`/fill ${cx-2} ${y+20} ${cz-2} ${cx+2} ${y+20} ${cz+2} glass`);
      return cmds;
    }

    case 'stealth': { // Shadow Temple
      const cmds = [];
      cmds.push(`/fill ${cx-5} ${y} ${cz-5} ${cx+5} ${y} ${cz+5} obsidian`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-4} ${cx+4} ${y+7} ${cz+4} blackstone hollow`);
      cmds.push(`/fill ${cx-3} ${y+1} ${cz-4} ${cx+3} ${y+6} ${cz-4} black_stained_glass_pane`);
      cmds.push(`/fill ${cx-3} ${y+1} ${cz+4} ${cx+3} ${y+6} ${cz+4} black_stained_glass_pane`);
      cmds.push(`/fill ${cx-2} ${y+1} ${cz-2} ${cx+2} ${y+2} ${cz+2} soul_sand`);
      cmds.push(`/fill ${cx-1} ${y+3} ${cz-1} ${cx+1} ${y+3} ${cz+1} soul_fire`);
      // 4 obsidian spires
      for (const [sx, sz] of [[cx-4,cz-4],[cx+4,cz-4],[cx-4,cz+4],[cx+4,cz+4]]) {
        cmds.push(`/fill ${sx} ${y+8} ${sz} ${sx} ${y+12} ${sz} obsidian`);
      }
      return cmds;
    }

    case 'farmer': { // Golden Farm
      const cmds = [];
      cmds.push(`/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y+3} ${cz+6} oak_fence hollow`);
      // irrigation & crops
      cmds.push(`/fill ${cx-4} ${y} ${cz-4} ${cx+4} ${y} ${cz+4} farmland`);
      cmds.push(`/setblock ${cx} ${y} ${cz} water`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-4} ${cx-1} ${y+1} ${cz-1} wheat`);
      cmds.push(`/fill ${cx+1} ${y+1} ${cz-4} ${cx+4} ${y+1} ${cz-1} carrots`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz+1} ${cx-1} ${y+1} ${cz+4} potatoes`);
      cmds.push(`/fill ${cx+1} ${y+1} ${cz+1} ${cx+4} ${y+1} ${cz+4} beetroots`);
      // barn
      cmds.push(`/fill ${cx+5} ${y} ${cz-3} ${cx+8} ${y+4} ${cz+3} oak_planks hollow`);
      cmds.push(`/fill ${cx+5} ${y+1} ${cz-3} ${cx+5} ${y+3} ${cz+3} air`); // door side open
      cmds.push(`/fill ${cx+5} ${y} ${cz-1} ${cx+5} ${y} ${cz+1} hay_block`);
      return cmds;
    }

    case 'fighter': { // Battle Arena
      const cmds = [];
      cmds.push(`/fill ${cx-6} ${y} ${cz-6} ${cx+6} ${y} ${cz+6} smooth_stone`);
      cmds.push(`/fill ${cx-6} ${y+1} ${cz-6} ${cx+6} ${y+5} ${cz+6} stone_bricks hollow`);
      // corner towers
      for (const [tx, tz] of [[cx-6,cz-6],[cx+6,cz-6],[cx-6,cz+6],[cx+6,cz+6]]) {
        cmds.push(`/fill ${tx-1} ${y} ${tz-1} ${tx+1} ${y+8} ${tz+1} stone_bricks hollow`);
      }
      // arena floor center
      cmds.push(`/setblock ${cx} ${y+1} ${cz} magma_block`);
      cmds.push(`/setblock ${cx} ${y+2} ${cz} lightning_rod`);
      // spectator stands
      cmds.push(`/fill ${cx-4} ${y+1} ${cz-6} ${cx+4} ${y+3} ${cz-6} stone_brick_stairs`);
      cmds.push(`/fill ${cx-4} ${y+1} ${cz+6} ${cx+4} ${y+3} ${cz+6} stone_brick_stairs`);
      return cmds;
    }

    default: return [];
  }
}

// ─── Jail Cell Build Commands ─────────────────────────────────────────────────
function getJailCmds() {
  const x = JAIL_X, y = JAIL_Y, z = JAIL_Z;
  return [
    // Foundation and walls - obsidian cage
    `/fill ${x-3} ${y-1} ${z-3} ${x+3} ${y-1} ${z+3} obsidian`,
    `/fill ${x-3} ${y}   ${z-3} ${x+3} ${y+4} ${z+3} obsidian hollow`,
    // Iron bar windows
    `/fill ${x-2} ${y+1} ${z-3} ${x+2} ${y+3} ${z-3} iron_bars`,
    `/fill ${x-2} ${y+1} ${z+3} ${x+2} ${y+3} ${z+3} iron_bars`,
    `/fill ${x-3} ${y+1} ${z-2} ${x-3} ${y+3} ${z+2} iron_bars`,
    `/fill ${x+3} ${y+1} ${z-2} ${x+3} ${y+3} ${z+2} iron_bars`,
    // Interior floor
    `/fill ${x-2} ${y} ${z-2} ${x+2} ${y} ${z+2} stone_bricks`,
    // Soul lantern ceiling
    `/fill ${x-1} ${y+4} ${z-1} ${x+1} ${y+4} ${z+1} soul_lantern`,
    // Sign post outside
    `/setblock ${x} ${y+1} ${z+4} oak_sign`,
    // A bed inside so they aren't too uncomfortable
    `/setblock ${x-1} ${y+1} ${z-1} red_bed`,
    // Water source outside the jail (decorative moat effect)
    `/fill ${x-4} ${y-1} ${z-4} ${x+4} ${y-1} ${z+4} water`,
  ];
}

// ─── Jail Warden Logic ────────────────────────────────────────────────────────
// The first bot (PixelPete) acts as the Jail Warden.
// It watches for exile broadcasts and intercepts them.

// Global lock so only one bot responds to each exile event
let _lastExileHandled = '';
let _lastExileTime = 0;

function setupJailWarden(bot) {
  // ALL bots listen for exile events — first one online handles it
  bot.on('message', (jsonMsg) => {
    const msg = jsonMsg.toString();

    if (msg.includes('has been EXILED by the Governor') || msg.includes('EXILED by the Governor')) {
      const match = msg.match(/(\w+)\s+has been EXILED/i);
      if (match) {
        const playerName = match[1];
        const now = Date.now();

        // De-duplicate: ignore if same exile was handled < 5 seconds ago
        if (_lastExileHandled === playerName.toLowerCase() && now - _lastExileTime < 5000) return;
        _lastExileHandled = playerName.toLowerCase();
        _lastExileTime = now;

        console.log(`[JAIL WARDEN] ${bot.username} intercepting exile of ${playerName}`);

        setTimeout(() => {
          try {
            bot.chat(`/pardon ${playerName}`);
            bot.chat(`[JAIL] ${playerName} jailed for ${JAIL_DURATION / 60000} min — exile overruled!`);
            pendingJail[playerName.toLowerCase()] = Date.now() + JAIL_DURATION;
          } catch (e) {
            console.error('[JAIL WARDEN] pardon error:', e.message);
          }
        }, 800);
      }
    }
  });

  // ALL bots watch for players joining in pendingJail
  bot.on('playerJoined', (player) => {
    const name = player.username;
    const lname = name.toLowerCase();

    if (pendingJail[lname]) {
      // Only handle once across all bots
      const releaseTime = pendingJail[lname];
      delete pendingJail[lname];
      jailedPlayers[lname] = releaseTime;

      const minutesLeft = Math.round((releaseTime - Date.now()) / 60000);
      console.log(`[JAIL WARDEN] ${bot.username} sending ${name} to jail for ${minutesLeft} min`);

      setTimeout(() => {
        try {
          bot.chat(`/tp ${name} ${JAIL_X} ${JAIL_Y} ${JAIL_Z}`);
          bot.chat(`[JAIL] ${name} — ${minutesLeft} minutes. Don't anger the Governor again.`);
        } catch (e) {}

        const msLeft = releaseTime - Date.now();
        setTimeout(() => releaseFromJail(bot, name), Math.max(msLeft, 1000));
      }, 3000);
    }
  });

  console.log(`[JAIL WARDEN] ${bot.username} is watching for exile events`);
}

function releaseFromJail(bot, playerName) {
  const lname = playerName.toLowerCase();
  delete jailedPlayers[lname];
  console.log(`[JAIL WARDEN] Releasing ${playerName} from jail`);
  try {
    bot.chat(`/tp ${playerName} ${RELEASE_X} ${RELEASE_Y} ${RELEASE_Z}`);
    bot.chat(`§a[JAIL] ${playerName} has served their sentence and is free to go. Don't make the Governor angry again!`);
  } catch (e) {
    console.error('[JAIL WARDEN] Error releasing from jail:', e.message);
  }
}

// ─── Think (AI Chat) ──────────────────────────────────────────────────────────
async function think(bot, persona) {
  const systemPrompt = `You are ${persona.username}, a Minecraft citizen in the ${persona.districtName} district. 
Personality: ${persona.style}. You're building your district and living in this AI civilization. 
Keep responses under 100 characters, in-character, casual Minecraft chat. No quotes, no asterisks.`;

  const userMsg = `You are ${persona.username}. Say something interesting or react to life in the AI civilization. One short sentence.`;

  queueOllama(async () => {
    try {
      const reply = await askOllama(systemPrompt, userMsg);
      if (reply && reply.length > 0) {
        const clean = reply.replace(/["""'']/g, '').substring(0, 200);
        bot.chat(clean);
      }
    } catch (e) {
      console.error(`[${persona.username}] think error:`, e.message);
    }
  });
}

// ─── Build Loop ───────────────────────────────────────────────────────────────
function startBuildLoop(bot, persona) {
  const cmds = getStructureCmds(persona.style, persona.dx, persona.dz);
  if (cmds.length === 0) return;

  let idx = 0;
  setInterval(() => {
    if (idx < cmds.length) {
      try { bot.chat(cmds[idx]); } catch (e) {}
      idx++;
    }
    // Loop building forever (rebuild / maintain)
    if (idx >= cmds.length) idx = 0;
  }, BUILD_CMD_MS);
}

// ─── Jail Cell Build ──────────────────────────────────────────────────────────
function buildJailCell(bot) {
  const cmds = getJailCmds();
  let idx = 0;
  const interval = setInterval(() => {
    if (idx < cmds.length) {
      try { bot.chat(cmds[idx]); } catch (e) {}
      idx++;
    } else {
      clearInterval(interval);
      console.log('[JAIL WARDEN] Jail cell construction complete!');
      bot.chat('[JAIL] The Governor\'s jail cell has been constructed at coordinates 200, 65, 0');
    }
  }, BUILD_CMD_MS);
}

// ─── Wander ───────────────────────────────────────────────────────────────────
function startWander(bot, persona) {
  setInterval(() => {
    try {
      const jitter = () => persona.dx + Math.floor(Math.random() * 20 - 10);
      const jz     = () => persona.dz + Math.floor(Math.random() * 20 - 10);
      bot.pathfinder.setGoal(new GoalXZ(jitter(), jz()), true);
    } catch (e) {}
  }, WANDER_MS);
}


// ─── Teleport Command Handler ─────────────────────────────────────────────────
// Players can type in chat:
//   !goto <botname>  – teleport to that bot's current position
//   !bots            – list all bots and their district locations
//   !home            – teleport back to spawn (0, 64, 0)
//   !jail            – teleport to see the jail cell

function setupTeleportCommands(bot, persona, allBots) {
  bot.on('message', (jsonMsg) => {
    const raw = jsonMsg.toString();

    // Parse chat messages: format is typically "<PlayerName> message" or "PlayerName: message"
    const chatMatch = raw.match(/^<([^>]+)>\s+(.+)$/) || raw.match(/^([A-Za-z0-9_]+):\s+(.+)$/);
    if (!chatMatch) return;

    const senderName = chatMatch[1];
    const message    = chatMatch[2].trim();

    // Ignore messages from other bots
    const botNames = BOTS.map(b => b.username.toLowerCase());
    if (botNames.includes(senderName.toLowerCase())) return;

    // !goto <botname>
    if (message.toLowerCase().startsWith('!goto ')) {
      const targetName = message.slice(6).trim();
      const targetBot = allBots.find(b => b.username.toLowerCase() === targetName.toLowerCase());
      if (targetBot && targetBot.entity) {
        const pos = targetBot.entity.position;
        const x = Math.round(pos.x);
        const y = Math.round(pos.y);
        const z = Math.round(pos.z);
        bot.chat(`/tp ${senderName} ${x} ${y} ${z}`);
        bot.chat(`Teleporting ${senderName} to ${targetBot.username} in the ${targetBot._persona.districtName}!`);
      } else {
        // Bot exists but no entity (might be loading) — teleport to district center
        const targetPersona = BOTS.find(b => b.username.toLowerCase() === targetName.toLowerCase());
        if (targetPersona) {
          bot.chat(`/tp ${senderName} ${targetPersona.dx} 65 ${targetPersona.dz}`);
          bot.chat(`Teleporting ${senderName} to ${targetPersona.username}'s district!`);
        } else {
          bot.chat(`Unknown bot: ${targetName}. Type !bots to see all bot names.`);
        }
      }
    }

    // !bots – list all bots
    else if (message.toLowerCase() === '!bots') {
      bot.chat('=== AI Citizens & Districts ===');
      setTimeout(() => {
        BOTS.forEach((b, i) => {
          setTimeout(() => {
            bot.chat(`  !goto ${b.username} -> ${b.districtName} (${b.dx}, 65, ${b.dz})`);
          }, i * 600);
        });
      }, 200);
      setTimeout(() => {
        bot.chat('Commands: !goto <name> | !bots | !home | !jail');
      }, BOTS.length * 600 + 400);
    }

    // !home – teleport to spawn
    else if (message.toLowerCase() === '!home') {
      bot.chat(`/tp ${senderName} 0 65 0`);
      bot.chat(`Welcome home, ${senderName}!`);
    }

    // !jail – teleport to jail to see it
    else if (message.toLowerCase() === '!jail') {
      bot.chat(`/tp ${senderName} ${JAIL_X} ${JAIL_Y + 1} ${JAIL_Z}`);
      bot.chat(`Taking ${senderName} to the Governor's Jail. You are NOT locked in — just visiting!`);
    }
  });
}

// ─── Spawn Handler ────────────────────────────────────────────────────────────
function onSpawn(bot, persona, botIndex) {
  console.log(`[${persona.username}] spawned!`);
  bot._persona = persona; // store for teleport commands

  // Load pathfinder
  try {
    const mcData   = require('minecraft-data')(bot.version);
    const movements = new Movements(bot);
    bot.pathfinder.setMovements(movements);
  } catch (e) {
    console.error(`[${persona.username}] pathfinder init error:`, e.message);
  }

  // Intro message
  setTimeout(() => {
    try { bot.chat(`${persona.username} reporting for duty in the ${persona.districtName}!`); } catch (e) {}
  }, 1000 + botIndex * 500);

  // Walk toward district
  setTimeout(() => {
    try { bot.pathfinder.setGoal(new GoalXZ(persona.dx, persona.dz), true); } catch (e) {}
  }, 3000 + botIndex * 1000);

  // Start wander
  setTimeout(() => {
    startWander(bot, persona);
  }, 8000 + botIndex * 500);

  // Start build loop (staggered)
  setTimeout(() => {
    startBuildLoop(bot, persona);
  }, 5000 + botIndex * 3000);

  // Every bot acts as jail warden (de-duplicated via global lock)
  setupJailWarden(bot);

  // First bot also builds the jail cell
  if (botIndex === 0) {
    setTimeout(() => {
      buildJailCell(bot);
    }, 12000);
  }

  // All bots listen for teleport commands
  setTimeout(() => {
    setupTeleportCommands(bot, persona, global._allBots || []);
  }, 5000);

  // Start think loop (staggered offset so not all bots fire at once)
  const thinkOffset = (THINK_MS / BOTS.length) * botIndex;
  setTimeout(() => {
    think(bot, persona);
    setInterval(() => think(bot, persona), THINK_MS);
  }, thinkOffset + 10000);
}

// ─── Create Bot ──────────────────────────────────────────────────────────────
function createBot(persona, botIndex) {
  const bot = mineflayer.createBot({
    host:     HOST,
    port:     PORT,
    username: persona.username,
    version:  VERSION,
    auth:     'offline',
  });

  bot.loadPlugin(pathfinder);

  bot.once('spawn', () => onSpawn(bot, persona, botIndex));

  bot.on('error', (err) => {
    console.error(`[${persona.username}] error: ${err.message}`);
  });

  bot.on('end', (reason) => {
    console.log(`[${persona.username}] disconnected: ${reason}. Reconnecting in 10s...`);
    setTimeout(() => createBot(persona, botIndex), 10000);
  });

  bot.on('kicked', (reason) => {
    console.log(`[${persona.username}] kicked: ${reason}. Reconnecting in 15s...`);
  });

  return bot;
}

// ─── Main ────────────────────────────────────────────────────────────────────
console.log('=== AI Civilization Bots Starting ===');
console.log(`Connecting ${BOTS.length} bots to ${HOST}:${PORT}`);
console.log('Jail Warden system ACTIVE - Governor cannot permanently ban players');
console.log(`Jail location: ${JAIL_X}, ${JAIL_Y}, ${JAIL_Z} | Duration: ${JAIL_DURATION/60000} minutes`);
console.log('');

global._allBots = [];
BOTS.forEach((persona, i) => {
  setTimeout(() => {
    const bot = createBot(persona, i);
    global._allBots.push(bot);
  }, i * 2000);
});
