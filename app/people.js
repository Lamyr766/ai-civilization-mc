// The ten citizens. `work` weights are the instincts used when the AI is offline, and they shape what each one is offered.
const CITIZENS = [
  { name: 'PixelPete', role: 'Architect', color: '#4fc3f7', persona: 'an enthusiastic, slightly vain builder who sees every hill as an unfinished tower', work: { build: 6, chop: 2, mine: 1 } },
  { name: 'CaveExplorer', role: 'Miner', color: '#90a4ae', persona: 'a gruff, no-nonsense miner who trusts stone more than people', work: { mine: 8, build: 1 } },
  { name: 'WoodlandWitch', role: 'Alchemist', color: '#ab47bc', persona: 'a cryptic hermit who speaks in riddles and believes the trees are listening', work: { chop: 3, farm: 4, explore: 2 } },
  { name: 'TradeKing99', role: 'Merchant', color: '#ffb300', persona: 'a fast-talking merchant who puts a price on everything and never admits a bad deal', work: { trade: 5, chop: 2, hunt: 1, build: 1 } },
  { name: 'RedstoneRita', role: 'Engineer', color: '#e53935', persona: 'a precise, impatient engineer who thinks most problems are other people being inefficient', work: { build: 4, mine: 4 } },
  { name: 'GrumpyGravel', role: 'Guard', color: '#6d4c41', persona: 'a grumpy veteran guard, blunt and suspicious, secretly devoted to the town', work: { patrol: 7, hunt: 2, mine: 1 } },
  { name: 'LuckyLlama', role: 'Explorer', color: '#ffee58', persona: 'a relentlessly cheerful explorer who treats every disaster as a good story', work: { explore: 5, chop: 3, hunt: 1 } },
  { name: 'ShadowNinja', role: 'Spy', color: '#37474f', persona: 'a sly gossip who knows everyone\'s secrets and hints at them for fun', work: { scheme: 2, patrol: 2, explore: 2, chop: 2 } },
  { name: 'FarmerFinn', role: 'Farmer', color: '#7cb342', persona: 'a gentle, patient farmer who explains life through crops and weather', work: { farm: 8, hunt: 1 } },
  { name: 'WarriorWendy', role: 'Champion', color: '#ec407a', persona: 'a bold fighter who is always looking for a challenge and hates cowardice', work: { hunt: 4, patrol: 4, chop: 2 } },
];
module.exports = { CITIZENS };
