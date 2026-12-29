// Who starts each town. Everyone after them is born, raised and trained in the game (see family.js).
// `work` weights are instincts: they're used when the AI is offline and shape what each citizen is offered.
const HOME_FOUNDERS = [
  { name: 'PixelPete', sex: 'm', role: 'Architect', color: '#4fc3f7', traits: ['enthusiastic', 'vain'], persona: 'an enthusiastic, slightly vain builder who sees every hill as an unfinished tower', work: { build: 6, chop: 2, mine: 1 } },
  { name: 'CaveExplorer', sex: 'm', role: 'Miner', color: '#90a4ae', traits: ['gruff', 'stubborn'], persona: 'a gruff, no-nonsense miner who trusts stone more than people', work: { mine: 8, build: 1 } },
  { name: 'WoodlandWitch', sex: 'f', role: 'Alchemist', color: '#ab47bc', traits: ['cryptic', 'dreamy'], persona: 'a cryptic hermit who speaks in riddles and believes the trees are listening', work: { chop: 3, farm: 4, explore: 2 } },
  { name: 'TradeKing99', sex: 'm', role: 'Merchant', color: '#ffb300', traits: ['fast-talking', 'greedy'], persona: 'a fast-talking merchant who puts a price on everything and never admits a bad deal', work: { trade: 5, chop: 2, hunt: 1, build: 1 } },
  { name: 'RedstoneRita', sex: 'f', role: 'Engineer', color: '#e53935', traits: ['precise', 'impatient'], persona: 'a precise, impatient engineer who thinks most problems are other people being inefficient', work: { build: 4, mine: 4 } },
  { name: 'GrumpyGravel', sex: 'm', role: 'Guard', color: '#6d4c41', traits: ['grumpy', 'loyal'], persona: 'a grumpy veteran guard, blunt and suspicious, secretly devoted to the town', work: { patrol: 7, hunt: 2, mine: 1 } },
  { name: 'LuckyLlama', sex: 'f', role: 'Explorer', color: '#ffee58', traits: ['cheerful', 'reckless'], persona: 'a relentlessly cheerful explorer who treats every disaster as a good story', work: { explore: 5, chop: 3, hunt: 1 } },
  { name: 'ShadowNinja', sex: 'm', role: 'Spy', color: '#37474f', traits: ['sly', 'nosy'], persona: 'a sly gossip who knows everyone\'s secrets and hints at them for fun', work: { scheme: 2, patrol: 2, explore: 2, chop: 2 } },
  { name: 'FarmerFinn', sex: 'm', role: 'Farmer', color: '#7cb342', traits: ['gentle', 'patient'], persona: 'a gentle, patient farmer who explains life through crops and weather', work: { farm: 8, hunt: 1 } },
  { name: 'WarriorWendy', sex: 'f', role: 'Champion', color: '#ec407a', traits: ['bold', 'proud'], persona: 'a bold fighter who is always looking for a challenge and hates cowardice', work: { hunt: 4, patrol: 4, chop: 2 } },
];
const RIVAL_FOUNDERS = [
  { name: 'LadyRaven', sex: 'f', role: 'Ruler', color: '#5e35b1', traits: ['cold', 'brilliant'], persona: 'a cold, brilliant ruler who never forgets a slight and always speaks politely', work: { build: 3, farm: 2, trade: 2 } },
  { name: 'IronBjorn', sex: 'm', role: 'Warlord', color: '#546e7a', traits: ['loud', 'fearless'], persona: 'a loud, fearless warlord who wants every quarrel settled with a sword', work: { patrol: 4, hunt: 4, mine: 2 } },
  { name: 'SilkSerpent', sex: 'f', role: 'Spy', color: '#00897b', traits: ['charming', 'deceitful'], persona: 'a charming spy whose compliments always hide a question', work: { explore: 2, chop: 3, trade: 1 } },
  { name: 'MagpieMags', sex: 'f', role: 'Merchant', color: '#d81b60', traits: ['curious', 'light-fingered'], persona: 'a chatty merchant who collects shiny things that are not always hers', work: { trade: 3, chop: 3, farm: 3 } },
  { name: 'OldThorn', sex: 'm', role: 'Miner', color: '#8d6e63', traits: ['weary', 'wise'], persona: 'a weary old miner who has seen this quarrel before and wants peace', work: { mine: 6, build: 4, farm: 1 } },
];
const FIRST = ['Maple', 'Cedar', 'Copper', 'Clover', 'Flint', 'Ember', 'River', 'Hazel', 'Birch', 'Robin', 'Juni', 'Pebble', 'Willow', 'Amber', 'Rusty', 'Poppy', 'Basil', 'Sunny', 'Storm', 'Ginger', 'Fern', 'Moss', 'Wren', 'Ash', 'Coral', 'Jasper', 'Olive', 'Onyx', 'Sage', 'Frost', 'Dusty', 'Honey', 'Cobalt', 'Lark', 'Thistle', 'Rowan', 'Indigo', 'Briar', 'Pepper', 'Comet'];
const LAST = ['Brook', 'Stone', 'Fields', 'Hollow', 'Marsh', 'Ridge', 'Vale', 'Banks'];
const COLORS = ['#26a69a', '#ff7043', '#9ccc65', '#7e57c2', '#29b6f6', '#d4e157', '#f06292', '#ffa726'];
const rand = a => a[Math.floor(Math.random() * a.length)];
const words = name => name.match(/[A-Z][a-z]+/g) || [name];

/** A name no one has used. Children carry the last part of a parent's name, so families are easy to spot. */
function freshName(taken, family) {
  const used = new Set([...taken].map(n => n.toLowerCase())), usedFirst = new Set([...taken].map(n => words(n)[0]));
  for (let i = 0; i < 400; i++) {
    const n = (i < 200 && FIRST.some(f => !usedFirst.has(f)) ? rand(FIRST.filter(f => !usedFirst.has(f))) : rand(FIRST)) + (family || rand(LAST));
    if (n.length <= 16 && !used.has(n.toLowerCase())) return n;
  }
  return rand(FIRST) + Math.floor(Math.random() * 1e6);
}
const mix = (a, b) => '#' + [1, 3, 5].map(i => Math.round((parseInt(a.slice(i, i + 2), 16) + parseInt(b.slice(i, i + 2), 16)) / 2 * .85 + Math.random() * 38).toString(16).padStart(2, '0').slice(-2)).join('');
module.exports = { HOME_FOUNDERS, RIVAL_FOUNDERS, COLORS, freshName, mix, words, rand };
