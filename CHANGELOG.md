# Changelog

## [Unreleased]

### Added
- Dashboard: start-up steps with progress, a "Happening now" strip and jobs for players
- Phone: a "Happening now" card
- Daily copies of the town's data in `data/backups`, kept for 7 days
- `npm run test:live`, which checks the whole town on a real server

### Changed
- Citizens get lost and stuck less, stop hunting when there's enough meat, and defend themselves
- Citizens follow a conversation better, repeat themselves less and answer players before doing background work
- Founding a town no longer freezes the server for seconds
- Stopping a running town, starting a war and making a new phone code now ask first

### Fixed
- Citizens drowning, suffocating in hillsides and jumping off cliffs
- Gold appearing from nothing in the shop, jobs and inheritance
- Buildings, jobs, caravans and spies that could stay stuck forever
- Elections, trials and jail sentences that went wrong when someone died, left or restarted
- Renamed items could be handed in for a job again and again
- Password guessing, and strangers entering as a citizen
- Water, pistons and buckets damaging town buildings
- The server being killed before it saved when the launcher closed
- `gamePort` in the settings file being ignored
- Stop being ignored during start-up and downloads, and broken downloads counting as finished
- Wrong phone codes locking out the owner

## [v4.0.0]

### Added
- Ravenhold, a second town with its own people, economy and ruler. Trade caravans, spies, raids and war
- Families: marriage, children who grow, apprentices, old age, inheritance and a memorial garden
- A voice for every citizen, in English and French, made on your PC
- Phone view with a secret code, on Wi-Fi or away from home
- `/realm`, `/envoy` and `/family`, and the town can be named

### Changed
- Version 3 towns carry over with their buildings, gold and memories

## [v3.0.0]

Rebuilt as one app, joining the launcher from v2.1 with the town systems from the `master` branch.

### Added
- Real gathering, shared stores and 20 buildings raised block by block
- Trials with a chance to defend yourself, jobs, a shop, elections players can run in, and a daily newspaper
- Memory that favours what's important and relevant, plus beliefs formed over time
- Live dashboard with a real map, friendships, settings and world events
- One-button setup for Java, Ollama and the model. LM Studio and other local servers work too
- Internet mode with passwords, protected citizen names, plugin source code and tests

### Fixed
- Bots giving up if they started before the server
- Commands counted ten times, once per bot
- Bots duplicating after a kick
- Structures being rebuilt forever over players' changes
- A public remote-console password, and bots with operator rights

## [v2.1.0]

### Added
- GUI Launcher (`LAUNCHER.bat`) — opens in browser, one-click start/stop for everything
- Live system status panel with indicators for Java, Node.js, Ollama, AI model, server and bot packages
- Live console log tabs (Server / Bots / Ollama) inside the launcher
- Update Everything button — pulls latest Ollama model and refreshes npm packages live
- AI Citizens grid with online/offline glow indicators
- GitHub Actions CI/CD — auto-builds and publishes release zip on every version tag
- `CHANGELOG.md` for structured release notes

### Changed
- Switched AI backend from Groq cloud API to **Ollama** (local, free, no API keys, no limits)
- Rebuilt bot connection system with exponential backoff reconnect
- Added `state.alive` flag to stop stale think intervals on disconnect
- Disabled pathfinder parkour and capped maxDropDown to reduce bot crashes
- Global uncaught exception and unhandled rejection handlers in bots.js

### Fixed
- WoodlandWitch and other bots crashing in rapid reconnect loops
- Java version check false-failing in batch scripts
- Bot think intervals continuing to fire after disconnect
- `[object Object]` errors from Puter.js response parsing

---

## [v2.0.0]

### Added
- 10 autonomous AI bot players with unique personalities
- Pre-compiled AIGovernor-2.0.0.jar (no Maven/build required)
- Paper 1.21.1 pre-bundled in release zip
- `SETUP.bat` — installs Ollama and pulls AI model automatically
- Switched from Groq to Ollama for local free AI

### Fixed
- Maven build step failing on most Windows setups
- Groq rate limit errors (6,000 TPM free tier too restrictive)
- Model `llama3-8b-8192` deprecated by Groq

---

## [v1.0.0]

### Added
- Initial release
- Paper 1.21.1 Minecraft server
- AIGovernor plugin using Groq API
- Basic bot framework
