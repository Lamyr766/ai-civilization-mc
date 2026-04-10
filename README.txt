╔══════════════════════════════════════════════╗
║  AI GOVERNOR MINECRAFT SERVER - READY TO RUN ║
║  Paper 1.21.1 + 10 AI Bots + AI Governor     ║
╚══════════════════════════════════════════════╝

SETUP (do this once):
─────────────────────
1. Get a FREE Groq API key:
   → Go to console.groq.com
   → Sign up (free, no card)
   → Click "API Keys" → "Create API Key"
   → Copy the key

2. Paste the key in TWO places:
   → server\plugins\AIGovernor\config.yml
     (replace PASTE_YOUR_GROQ_KEY_HERE)
   → bots\bots.js  
     (replace PASTE_YOUR_GROQ_KEY_HERE on line 13)

RUNNING:
────────
3. Double-click START-SERVER.bat
   Wait until you see "Done!" in the window

4. Open TLauncher
   → Select "Release 1.21.11"
   → Click "Enter the game"
   → Multiplayer → Add Server
   → Address: localhost
   → Join!

5. Double-click START-BOTS.bat (in a new window)
   10 AI bots will join and start playing!

IN-GAME COMMANDS:
─────────────────
/petition <message>   Talk to the AI Governor
/laws                 See current server laws
/governor stats       View server stats

REQUIREMENTS:
─────────────
- Java 21+  (download: https://adoptium.net)
- Node.js   (download: https://nodejs.org)

Both must be installed. If you don't have them:
  Java:   https://adoptium.net → Latest LTS
  NodeJS: https://nodejs.org   → LTS version

PLAY WITH FRIENDS (same WiFi):
──────────────────────────────
Open Command Prompt → type: ipconfig
Find "IPv4 Address" (e.g. 192.168.1.5)
Friends connect to: 192.168.1.5:25565
They also need TLauncher with version 1.21.11

PLAY OVER INTERNET (free):
───────────────────────────
Use playit.gg — free tunnel, no port forwarding
