import sys
sys.stdout.reconfigure(encoding='utf-8')

path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots\bots.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Insert the teleport command handler function right before the "onSpawn" function
teleport_code = '''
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
    const chatMatch = raw.match(/^<([^>]+)>\\s+(.+)$/) || raw.match(/^([A-Za-z0-9_]+):\\s+(.+)$/);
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

'''

# Find insertion point: right before "function onSpawn"
insert_before = '// ─── Spawn Handler ──────────────────────────────────────────────────────────'
if insert_before in content:
    content = content.replace(insert_before, teleport_code + insert_before)
    print("Teleport commands block inserted successfully.")
else:
    print("ERROR: Could not find insertion point. Looking for:", repr(insert_before))
    sys.exit(1)

# Now patch the createBot function to:
# 1. Attach persona to bot object for reference
# 2. Pass allBots reference to setupTeleportCommands
# We need to store bots in an array after creation

# Patch onSpawn to store persona and call setupTeleportCommands
old_spawn_setup = '''function onSpawn(bot, persona, botIndex) {
  console.log(`[${persona.username}] spawned!`);'''

new_spawn_setup = '''function onSpawn(bot, persona, botIndex) {
  console.log(`[${persona.username}] spawned!`);
  bot._persona = persona; // store for teleport commands'''

content = content.replace(old_spawn_setup, new_spawn_setup)

# Patch: after setupJailWarden(bot), also call setupTeleportCommands
old_warden_call = '''  if (botIndex === 0) {
    setupJailWarden(bot);
    setTimeout(() => {
      buildJailCell(bot);
    }, 12000); // build jail after other setup
  }'''

new_warden_call = '''  if (botIndex === 0) {
    setupJailWarden(bot);
    setTimeout(() => {
      buildJailCell(bot);
    }, 12000); // build jail after other setup
  }

  // All bots listen for teleport commands (any opped bot can run /tp)
  // We pass the global allBots array so bots can find each other
  setTimeout(() => {
    setupTeleportCommands(bot, persona, global._allBots || []);
  }, 5000);'''

content = content.replace(old_warden_call, new_warden_call)

# Patch main section to store bots in global array
old_main = '''BOTS.forEach((persona, i) => {
  setTimeout(() => createBot(persona, i), i * 2000);
});'''

new_main = '''global._allBots = [];
BOTS.forEach((persona, i) => {
  setTimeout(() => {
    const bot = createBot(persona, i);
    global._allBots.push(bot);
  }, i * 2000);
});'''

content = content.replace(old_main, new_main)

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print("bots.js updated with teleport command system!")
print("Player commands available:")
print("  !goto <botname>  - teleport to that bot")
print("  !bots            - list all bots and districts")
print("  !home            - teleport to spawn")
print("  !jail            - visit the jail cell")
