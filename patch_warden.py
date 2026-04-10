import sys
sys.stdout.reconfigure(encoding='utf-8')

path = r'C:\Users\thebi\Desktop\AI-Governor-MC-FINAL\mc-ready\bots\bots.js'
with open(path, 'r', encoding='utf-8') as f:
    content = f.read()

# Replace the setupJailWarden function to use a global lock
# so ANY bot can handle exile events, not just PixelPete
old = '''function setupJailWarden(bot) {
  // Listen for chat messages
  bot.on('message', (jsonMsg) => {
    const msg = jsonMsg.toString();

    // Detect Governor exile broadcast: "&c[AI-GOV] &f<name> has been EXILED by the Governor!"
    // The color codes get stripped, so we look for "has been EXILED by the Governor"
    if (msg.includes('has been EXILED by the Governor') || msg.includes('EXILED by the Governor')) {
      // Extract player name — text before "has been EXILED"
      const match = msg.match(/(\\w+)\\s+has been EXILED/i);
      if (match) {
        const playerName = match[1];
        console.log(`[JAIL WARDEN] Intercepting exile of ${playerName}`);

        // Wait a tick then pardon + set up jail
        setTimeout(() => {
          try {
            bot.chat(`/pardon ${playerName}`);
            bot.chat(`[JAIL] ${playerName} has been sentenced to ${JAIL_DURATION / 60000} minutes in jail instead of permanent exile!`);
            pendingJail[playerName.toLowerCase()] = Date.now() + JAIL_DURATION;
            console.log(`[JAIL WARDEN] Pardoned ${playerName}, added to pendingJail`);
          } catch (e) {
            console.error('[JAIL WARDEN] Error during pardon:', e.message);
          }
        }, 800);
      }
    }
  });

  // Watch for players joining — if they're in pendingJail, send them to jail
  bot.on('playerJoined', (player) => {
    const name = player.username;
    const lname = name.toLowerCase();

    if (pendingJail[lname]) {
      const releaseTime = pendingJail[lname];
      delete pendingJail[lname];
      jailedPlayers[lname] = releaseTime;

      const minutesLeft = Math.round((releaseTime - Date.now()) / 60000);
      console.log(`[JAIL WARDEN] ${name} joined — sending to jail for ${minutesLeft} min`);

      // Teleport to jail after a short delay (let them fully spawn in)
      setTimeout(() => {
        try {
          bot.chat(`/tp ${name} ${JAIL_X} ${JAIL_Y} ${JAIL_Z}`);
          bot.chat(`§c[JAIL] ${name}, you have been jailed for ${minutesLeft} minutes by order of the Governor. Serve your time.`);
        } catch (e) {
          console.error('[JAIL WARDEN] Error teleporting to jail:', e.message);
        }

        // Schedule auto-release
        const msLeft = releaseTime - Date.now();
        setTimeout(() => {
          releaseFromJail(bot, name);
        }, Math.max(msLeft, 1000));

      }, 3000); // 3 second delay after join
    }
  });

  console.log('[JAIL WARDEN] PixelPete is now watching for exile events');
}'''

new = '''// Global lock so only one bot responds to each exile event
let _lastExileHandled = '';
let _lastExileTime = 0;

function setupJailWarden(bot) {
  // ALL bots listen for exile events — first one online handles it
  bot.on('message', (jsonMsg) => {
    const msg = jsonMsg.toString();

    if (msg.includes('has been EXILED by the Governor') || msg.includes('EXILED by the Governor')) {
      const match = msg.match(/(\\w+)\\s+has been EXILED/i);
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
}'''

if old in content:
    content = content.replace(old, new)
    print("Jail warden updated — all bots now watch for exile events")
else:
    print("Pattern not found! Checking first 100 chars of setupJailWarden...")
    idx = content.find('function setupJailWarden')
    if idx >= 0:
        print(repr(content[idx:idx+200]))
    else:
        print("setupJailWarden not found at all!")

# Also change the spawn handler to call setupJailWarden on ALL bots, not just index 0
old_spawn = '''  // First bot is also the Jail Warden + builds the jail cell
  if (botIndex === 0) {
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

new_spawn = '''  // Every bot acts as jail warden (de-duplicated via global lock)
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
  }, 5000);'''

if old_spawn in content:
    content = content.replace(old_spawn, new_spawn)
    print("Spawn handler updated — all bots are wardens")
else:
    print("WARNING: spawn handler pattern not found, may need manual check")

with open(path, 'w', encoding='utf-8') as f:
    f.write(content)

print("bots.js patched successfully!")
