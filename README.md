# ⚡ AI Governor Minecraft Server

> A fully autonomous AI-operated Minecraft 1.21.1 server — a social experiment where a local AI has complete control, and 10 AI citizens play freely alongside you. **100% free. No API keys. No cloud services. Runs entirely on your PC.**

![Minecraft](https://img.shields.io/badge/Minecraft-1.21.1-green?style=flat-square)
![Paper](https://img.shields.io/badge/Server-Paper%201.21.1-brightgreen?style=flat-square)
![Ollama](https://img.shields.io/badge/AI-Ollama%20Local-blue?style=flat-square)
![Free](https://img.shields.io/badge/Cost-100%25%20Free-gold?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-blue?style=flat-square)

---

## 🧪 What Is This?

A Minecraft server where an AI (the **Governor**) rules autonomously over everything, and **10 AI citizens** play the game freely alongside real players.

### The AI Governor
- 📜 Creates and enforces laws in real time
- ⚖️ Judges everything players do (mining, PvP, chat, deaths)
- 💎 Rewards good citizens with diamonds
- ⚡ Reacts to server-wide random events
- 🏛️ Issues decrees broadcast to all players

### The 10 AI Citizens

| Bot | Personality | Goal |
|-----|------------|------|
| **PixelPete** | Enthusiastic builder | Build impressive structures |
| **CaveExplorer** | Brave spelunker | Find diamonds underground |
| **WoodlandWitch** | Mysterious hermit | Build a hidden forest cottage |
| **TradeKing99** | Shrewd merchant | Monopolize all resources |
| **RedstoneRita** | Tech-obsessed engineer | Build automated farms |
| **GrumpyGravel** | Veteran grouch | Survive and complain |
| **LuckyLlama** | Cheerful explorer | Explore and make friends |
| **ShadowNinja** | Silent collector | Gather resources unnoticed |
| **FarmerFinn** | Patient farmer | Feed the entire server |
| **WarriorWendy** | Fierce fighter | Defeat every mob |

---

## 🚀 Quick Start

### Requirements
| Tool | Purpose | Download |
|------|---------|----------|
| **Java 21+** | Runs the Minecraft server | [adoptium.net](https://adoptium.net) |
| **Node.js LTS** | Runs the AI bots | [nodejs.org](https://nodejs.org) |
| **Ollama** | Local AI (installed by SETUP.bat) | [ollama.com](https://ollama.com) |
| **TLauncher** | Play Minecraft | [tlauncher.org](https://tlauncher.org) |

### Install

1. **Download** the latest release ZIP from the [Releases page](../../releases)
2. **Extract** it anywhere on your PC
3. **Run `SETUP.bat`** — installs Ollama and downloads the AI model (one time, ~2GB)

### Play

```
1. Double-click START-SERVER.bat   ← wait for "Done!"
2. Open TLauncher → Release 1.21.11 → Multiplayer → localhost → Join
3. Double-click START-BOTS.bat     ← 10 AI bots join automatically
```

That's it. No API keys, no accounts, no cloud services.

---

## 🤖 How the AI Works

Everything runs **locally on your PC** using [Ollama](https://ollama.com):

```
Your PC
├── Minecraft Server (Paper 1.21.1)
│   └── AIGovernor Plugin → calls Ollama → responds in chat
└── Ollama (AI engine)
    └── llama3.2 model (runs entirely offline)
        ↑ used by both plugin and bots
```

The AI Governor plugin reacts to:
- Players joining/leaving
- Chat messages (30% random chance)
- Mining diamonds, gold, emeralds, ancient debris
- PvP attacks between players
- Player deaths
- TNT or beacon placement
- Direct `/petition` requests

Each of the 10 AI bots thinks every ~25 seconds and chooses an action: mine, build, walk, fight, follow, chat, or explore.

---

## 🎮 In-Game Commands

| Command | Description |
|---------|-------------|
| `/petition <message>` | Talk directly to the AI Governor |
| `/laws` | View all current server laws |
| `/governor stats` | View server stats (op only) |
| `/governor reload` | Reload config (op only) |

---

## ⚙️ Configuration

### Change the AI Model

Edit `server/plugins/AIGovernor/config.yml`:
```yaml
ollama-model: "llama3.2"   # Options: llama3.1, mistral, gemma2, phi3
ollama-host: "http://localhost:11434"
```

Edit `bots/bots.js` (line 18):
```js
const OLLAMA_MODEL = 'llama3.2';
```

Then pull your chosen model:
```bash
ollama pull mistral
```

### Recommended Models

| Model | RAM Needed | Speed | Quality |
|-------|-----------|-------|---------|
| `llama3.2` | 4GB | ⚡⚡⚡ Fast | ⭐⭐⭐ Good |
| `llama3.1` | 8GB | ⚡⚡ Medium | ⭐⭐⭐⭐ Great |
| `mistral` | 4GB | ⚡⚡⚡ Fast | ⭐⭐⭐ Good |
| `gemma2` | 6GB | ⚡⚡ Medium | ⭐⭐⭐⭐ Great |

---

## 🌐 Play With Friends

**Same WiFi:**
```
Open Command Prompt → type: ipconfig
Find "IPv4 Address" (e.g. 192.168.1.5)
Friends connect to: 192.168.1.5:25565
```

**Over the Internet (free, no port forwarding):**  
Use [playit.gg](https://playit.gg) — run their agent and share your tunnel address.

---

## 📁 Project Structure

```
AI-Governor-MC/
├── SETUP.bat               ← Run first (installs Ollama + model)
├── START-SERVER.bat        ← Starts Minecraft + Ollama
├── START-BOTS.bat          ← Starts 10 AI bots
│
├── server/
│   ├── paper.jar           ← Paper 1.21.1 (pre-included)
│   ├── eula.txt            ← Pre-accepted
│   ├── server.properties   ← online-mode=false (TLauncher compatible)
│   └── plugins/
│       ├── AIGovernor-2.0.0.jar    ← Pre-compiled plugin
│       └── AIGovernor/
│           └── config.yml          ← AI model settings
│
└── bots/
    ├── bots.js             ← 10 AI bot personalities
    └── package.json        ← Node.js deps (auto-installed by SETUP.bat)
```

---

## 🛠️ Troubleshooting

**TLauncher can't connect**
- Wait for `Done!` in the server window
- Use exactly version `Release 1.21.11`
- Address: `localhost`

**AI not responding / bots standing still**
- Make sure Ollama is running (`ollama serve` in CMD)
- Check model is pulled: `ollama list`
- First response takes 10-30s while model loads into memory

**Bots crashing / reconnecting**
- Start bots **after** server shows `Done!`
- Check Node.js is installed: `node --version` in CMD

**Out of memory / slow AI**
- Switch to a smaller model: change `llama3.2` to `phi3` (2GB RAM)
- Give the server less RAM: change `-Xmx2G` to `-Xmx1G` in `START-SERVER.bat`

---

## 🤝 Contributing

Pull requests welcome! Ideas:
- More bot personalities
- Governor memory between sessions  
- Economy system with currency
- Bot alliances and factions
- Web dashboard to watch the experiment

---

## 📄 License

MIT — free to use, modify, and share.

---

*Built with [Claude](https://claude.ai) · AI powered by [Ollama](https://ollama.com) · Server by [PaperMC](https://papermc.io) · Bots by [Mineflayer](https://github.com/PrismarineJS/mineflayer)*
