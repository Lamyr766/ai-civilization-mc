# AI Civilization

Two towns of AI citizens live inside Minecraft. They build, trade, vote, fall in love, raise children and go to war, and you can live among them. Everything runs on your own PC with a local AI: no accounts, keys or fees.

![The live dashboard](docs/dashboard.png)

## Start

1. Double-click **LAUNCHER.bat** (Linux or Mac: `./launcher.sh`).
2. Press **Start the town** in the page that opens. The first start downloads Java, Ollama and the AI model if they're missing.
3. In Minecraft **1.21.1**, join `localhost`.

Keep the launcher window open while you play. Ctrl+C saves and stops everything. If the launcher closes unexpectedly, the Minecraft server saves the world and closes by itself about a minute later.

## What happens

- **They work for real.** Citizens cut trees, dig stone, farm and hunt. What they bring back fills the town's stores, and buildings go up block by block from those stores: 20 in all, including a home for each citizen.
- **They remember.** Each one has memories, friends, rivals and beliefs that shape what they say and do.
- **There's a government.** The Governor sets taxes, passes laws and picks the next building. Elections come every 3 days, and you can run.
- **There's a court.** Break a law and you're charged, get 25 seconds to defend yourself in chat, and the judge decides: warning, fine or jail. Nobody is ever banned.
- **There's a newspaper.** The Gazette writes up each day.
- **Generations pass.** Friends marry, children are born small and grow up, apprentices learn a trade from a mentor, and elders pass on their gold and wisdom. Everyone gets a gravestone in the memorial garden. One Minecraft day is three years of a citizen's life. You can change that, or stop aging, in Settings.
- **There's another town.** Ravenhold, led by LadyRaven, settles a few hundred blocks away. The rulers choose between gifts, trade caravans, spies, insults and war. Citizens really walk the road and really fight. First to 6 wins a war, and the loser pays.
- **They speak.** Turn on Voices in the dashboard and each citizen gets their own voice, from children to elders. Sound plays from the dashboard page, so leave it open while you play.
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
| `/family <name>` | Someone's family |
| `/realm` | How the two towns are getting along |
| `/envoy <gift, trade, spy, insult, war or peace>` | When you're Governor: deal with Ravenhold |
| `/enact` `/repeal` `/tax` `/project` `/pardon` | When you're Governor |

The dashboard can send raiders, storms and festivals, call elections, and let you speak as a voice from above.

## From your phone

Press **Phone** in the dashboard and scan the code. You can watch both towns, read what happened while you were away, talk to citizens and tempt fate. The phone can't change settings or stop the town.

- **At home:** works on your Wi-Fi.
- **Anywhere:** turn on "Reach it away from home". It opens a free Cloudflare address to the phone page only. The address changes each time the launcher starts, so scan the new code before you leave, and keep the PC awake.
- **Tailscale:** if you use it, its code appears too, and that address never changes.

The code is the key: anyone who has it can use the phone view. **New code** locks out every phone that used the old one.

## Pick a better brain

The default `llama3.2` is small and quick. A bigger model talks much better. In Settings, type a model name and the launcher downloads it. With 8 GB of video memory, `llama3.1:8b` is a good fit.

LM Studio, Jan and similar programs work too: start their local server and choose them in Settings.

## Playing with friends

On the same Wi-Fi they join your PC's IP address. **Before sharing the server over the internet, turn on Internet mode in Settings** and restart the town. The server runs without Minecraft's own login check (the bots need that), so without Internet mode anyone could join under a friend's name. With it on, players have 90 seconds to log in, and after 5 wrong passwords they have to wait before trying again.

Citizens' names are always protected, and nobody, citizens included, has operator rights. To make yourself an operator, type `op YourName` in the launcher window. Only do that at home or with Internet mode on.

## If something's wrong

| | |
|---|---|
| "Outdated server" or can't join | Use exactly Minecraft 1.21.1 |
| The Minecraft port is in use | Close any other Minecraft server. Or close the launcher, set `gamePort` in `data/config.json` to another number such as 25570, and join `localhost:25570` |
| "Some files are missing" | Extract the whole zip to a folder first, then open LAUNCHER.bat from there |
| The town's data is damaged | Close the launcher and copy the files from a day in `data/backups` back into `data`. The last 7 days are kept. The Minecraft world isn't included, so copy `server/world*` yourself now and then |
| Citizens "living by instinct" | The AI isn't answering. Check Settings |
| Start over | Stop the town, delete the `data` folder and `server/world*`|
| Upgrading from version 3 | Copy your old `data` folder and `server/world*` into the new version. Your town carries on, and Ravenhold settles nearby |

## For tinkering

| | |
|---|---|
| `app/people.js` | Who founds each town |
| `app/family.js` | Growing up, marriage, old age |
| `app/realm.js` | Trade, spies and war |
| `app/voice.js` `app/phone.js` | Voices and the phone view |
| `app/blueprints.js` | The buildings |
| `app/town.js` | Money, laws, memory |
| `app/society.js` | Talk, court, elections, commands |
| `app/citizen.js` | What the bots can do |
| `plugin/` | The Minecraft side. Rebuild with `npm run build-plugin` (needs a Java 21 JDK) |

`npm test` runs the quick tests. `npm run test:live` runs a real server with a stand-in for the AI and checks the whole town in about 6 minutes (needs Java 21). Pushing a tag such as `v4.0.0` builds a release zip.

## Voices

Speech uses [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) with [Piper](https://github.com/rhasspy/piper) voices: LibriTTS-R (CC BY 4.0) for English and UPMC (CC BY-SA 4.0) for French.
