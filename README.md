# AI Civilization

Ten AI citizens build and run their own town inside Minecraft, and you can live in it. Everything runs on your own PC with a local AI: no accounts, keys or fees.

![The live dashboard](docs/dashboard.png)

## Start

1. Double-click **LAUNCHER.bat** (Linux or Mac: `./launcher.sh`).
2. Press **Start the town** in the page that opens. The first start downloads Java, Ollama and the AI model if they're missing.
3. In Minecraft **1.21.1**, join `localhost`.

Keep the launcher window open. Ctrl+C saves and stops everything.

## What happens

- **They work for real.** Citizens cut trees, dig stone, farm and hunt. What they bring back fills the town's stores, and buildings go up block by block from those stores: 20 in all, including a home for each citizen.
- **They remember.** Each one has memories, friends, rivals and beliefs that shape what they say and do.
- **There's a government.** The Governor sets taxes, passes laws and picks the next building. Elections come every 3 days, and you can run.
- **There's a court.** Break a law and you're charged, get 25 seconds to defend yourself in chat, and the judge decides: warning, fine or jail. Nobody is ever banned.
- **There's a newspaper.** The Gazette writes up each day.
- **It survives without the AI.** If the AI stops, citizens carry on by instinct until it's back.

## In the game

Talk in chat. Use a citizen's name or nickname ("hey Pete"), or just stand near one. You can ask them to follow you, come over, or help with a job.

| | |
|---|---|
| `/town` `/citizens` `/laws` `/me` | See how things are |
| `/visit <name>` `/home` | Get around |
| `/jobs` `/deliver <number>` | Earn gold and friends |
| `/donate` | Give what you're holding to the town |
| `/shop` `/buy <item>` `/pay <name> <amount>` | Spend gold |
| `/petition <message>` | Speak to the Governor |
| `/run` `/vote <name>` | Elections |
| `/plead <words>` | Defend yourself in court |
| `/enact` `/repeal` `/tax` `/project` `/pardon` | When you're Governor |

The dashboard can send raiders, storms and festivals, call elections, and let you speak as a voice from above.

## Pick a better brain

The default `llama3.2` is small and quick. A bigger model talks much better. In Settings, type a model name and the launcher downloads it. With 8 GB of video memory, `llama3.1:8b` is a good fit.

LM Studio, Jan and similar programs work too: start their local server and choose them in Settings.

## Playing with friends

On the same Wi-Fi they join your PC's IP address. **Before sharing the server over the internet, turn on Internet mode in Settings** and restart the town. The server runs without Minecraft's own login check (the bots need that), so without Internet mode anyone could join under a friend's name.

Citizens' names are always protected, and nobody, citizens included, has operator rights. To make yourself an operator, type `op YourName` in the launcher window. Only do that at home or with Internet mode on.

## If something's wrong

| | |
|---|---|
| "Outdated server" or can't join | Use exactly Minecraft 1.21.1 |
| Port 25565 is in use | Close any other Minecraft server |
| Citizens "living by instinct" | The AI isn't answering. Check Settings |
| Start over | Stop the town, delete the `data` folder and `server/world*` |

## For tinkering

| | |
|---|---|
| `app/people.js` | Who the citizens are |
| `app/blueprints.js` | The buildings |
| `app/town.js` | Money, laws, memory |
| `app/society.js` | Talk, court, elections, commands |
| `app/citizen.js` | What the bots can do |
| `plugin/` | The Minecraft side. Rebuild with `npm run build-plugin` (needs a Java 21 JDK) |

`npm test` runs the rule tests. Pushing a tag such as `v3.0.0` builds a release zip.
