// Every building as data: a list of [dx, dy, dz, block] around the plot centre. dy 0 is the ground surface.
// Citizens place these one block at a time, paying from the town stockpile.
class Plan {
  constructor() { this.m = new Map(); }
  set(x, y, z, b) { b ? this.m.set(`${x},${y},${z}`, b) : this.m.delete(`${x},${y},${z}`); return this; }
  box(x1, y1, z1, x2, y2, z2, b) { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) this.set(x, y, z, b); return this; }
  walls(x1, y1, z1, x2, y2, z2, b) { for (let y = y1; y <= y2; y++) for (let x = x1; x <= x2; x++) for (let z = z1; z <= z2; z++) if (x === x1 || x === x2 || z === z1 || z === z2) this.set(x, y, z, b); return this; }
  posts(x1, y1, z1, x2, y2, z2, b) { for (const x of [x1, x2]) for (const z of [z1, z2]) this.box(x, y1, z, x, y2, z, b); return this; }
  /** Gabled roof with its ridge along z. */
  roof(x1, y, z1, x2, z2, wood, gable) {
    let a = x1, b = x2;
    for (; a < b; a++, b--, y++) {
      for (let z = z1; z <= z2; z++) { this.set(a, y, z, `${wood}_stairs[facing=east]`); this.set(b, y, z, `${wood}_stairs[facing=west]`); }
      if (gable) for (let x = a + 1; x < b; x++) { this.set(x, y, z1 + 1, gable); this.set(x, y, z2 - 1, gable); }
    }
    if (a === b) for (let z = z1; z <= z2; z++) this.set(a, y, z, `${wood}_slab[type=bottom]`);
    return this;
  }
  done() {
    // Fences, panes and bars only join up if told to, since blocks are placed without physics.
    for (const [k, b] of this.m) {
      if (!/(fence|glass_pane|iron_bars)$/.test(b)) continue;
      const [x, y, z] = k.split(',').map(Number);
      const joins = (dx, dz) => { const n = this.m.get(`${x + dx},${y},${z + dz}`); return !!n && !/lantern|torch|stairs|slab|carpet|wheat|water|campfire|farmland/.test(n); };
      this.m.set(k, `${b}[north=${joins(0, -1)},south=${joins(0, 1)},west=${joins(-1, 0)},east=${joins(1, 0)}]`);
    }
    const late = b => /lantern|torch|wheat|carpet|campfire/.test(b) ? 1 : 0;
    return [...this.m].map(([k, b]) => [...k.split(',').map(Number), b]).sort((a, b) => a[1] - b[1] || late(a[3]) - late(b[3]) || a[2] - b[2] || a[0] - b[0]);
  }
}
const wools = { '#4fc3f7': 'light_blue', '#90a4ae': 'light_gray', '#ab47bc': 'purple', '#ffb300': 'orange', '#e53935': 'red', '#6d4c41': 'brown', '#ffee58': 'yellow', '#37474f': 'black', '#7cb342': 'lime', '#ec407a': 'pink' };

/** Closest wool to any colour, since children's colours are mixed from their parents'. */
function wool(hex) {
  if (wools[hex]) return wools[hex]; if (!hex) return 'white';
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), a = rgb(hex);
  return Object.entries(wools).map(([h, w]) => [w, rgb(h).reduce((n, v, i) => n + (v - a[i]) ** 2, 0)]).sort((x, y) => x[1] - y[1])[0][0];
}
const TYPES = {
  memorial: { label: 'Memorial garden', make() {
    const p = new Plan().walls(-6, 1, -6, 6, 1, 6, 'oak_leaves[persistent=true]').box(-1, 1, 6, 1, 1, 6, null).box(-1, 0, 5, 1, 0, 7, 'gravel');
    for (const x of [-6, 6]) for (const z of [-6, 6]) p.set(x, 1, z, 'polished_andesite').set(x, 2, z, 'lantern');
    return p;
  } },
  plaza: { label: 'Town plaza', make() {
    const p = new Plan();
    for (let x = -7; x <= 7; x++) for (let z = -7; z <= 7; z++) p.set(x, 0, z, (x * 7 + z * 13) % 5 === 0 ? 'mossy_stone_bricks' : (x + z) % 3 ? 'stone_bricks' : 'polished_andesite');
    p.walls(-2, 1, -2, 2, 1, 2, 'stone_brick_wall').box(-1, 0, -1, 1, 0, 1, 'water').box(-1, -1, -1, 1, -1, 1, 'stone_bricks').box(0, 0, 0, 0, 3, 0, 'chiseled_stone_bricks').set(0, 4, 0, 'lantern');
    p.posts(-6, 1, -6, 6, 3, 6, 'spruce_fence'); for (const x of [-6, 6]) for (const z of [-6, 6]) p.set(x, 4, z, 'lantern');
    return p;
  } },
  storehouse: { label: 'Storehouse', make() {
    const p = new Plan().box(-5, 0, -5, 5, 0, 5, 'spruce_planks').walls(-5, 1, -5, 5, 4, 5, 'spruce_planks').posts(-5, 1, -5, 5, 4, 5, 'stripped_spruce_log');
    p.box(-1, 1, 5, 1, 3, 5, null).roof(-6, 5, -6, 6, 6, 'dark_oak', 'spruce_planks');
    for (let z = -4; z <= 2; z += 2) for (const x of [-4, 4]) p.set(x, 1, z, 'barrel[facing=up]').set(x, 2, z, 'barrel[facing=up]');
    p.box(-2, 1, -4, 2, 1, -4, 'hay_block').set(0, 1, 0, 'crafting_table').set(-3, 1, 5, 'stripped_spruce_log');
    for (const z of [-2, 2]) p.set(-5, 2, z, 'glass_pane').set(5, 2, z, 'glass_pane');
    return p.set(-2, 3, 6, 'wall_torch[facing=south]').set(2, 3, 6, 'wall_torch[facing=south]').set(0, 2, -4, 'lantern');
  } },
  farm: { label: 'Town farm', make() {
    const p = new Plan().walls(-7, 1, -7, 7, 1, 7, 'oak_fence').box(-1, 1, 7, 1, 1, 7, null);
    for (let x = -6; x <= 6; x++) for (let z = -6; z <= 5; z++) {
      if (x === 0) p.set(x, 0, z, z % 4 === 0 ? 'oak_planks' : 'water').set(x, -1, z, 'dirt');
      else p.set(x, 0, z, 'farmland[moisture=7]').set(x, 1, z, 'wheat[age=2]');
    }
    for (const x of [-7, 7]) for (const z of [-7, 7]) p.set(x, 1, z, 'oak_log').set(x, 2, z, 'lantern');
    return p.set(5, 1, 6, 'composter').set(-5, 1, 6, 'hay_block');
  } },
  jail: { label: 'Jail', make() {
    const p = new Plan().box(-4, 0, -4, 4, 0, 4, 'polished_deepslate').walls(-4, 1, -4, 4, 4, 4, 'stone_bricks').box(-4, 5, -4, 4, 5, 4, 'stone_brick_slab[type=bottom]');
    p.box(-3, 1, 0, 3, 4, 0, 'iron_bars').box(-1, 1, 4, 1, 3, 4, null);
    for (const x of [-2, 0, 2]) p.set(x, 3, -4, 'iron_bars');
    return p.set(-3, 1, -3, 'hay_block').set(3, 1, -3, 'cauldron').set(0, 1, 2, 'lectern[facing=south]').set(3, 1, 3, 'lantern').set(-3, 1, 3, 'lantern').set(3, 1, -1, 'lantern');
  } },
  hall: { label: 'Town hall', make() {
    const p = new Plan().box(-6, 0, -6, 6, 0, 6, 'polished_andesite').walls(-6, 1, -5, 6, 6, 5, 'white_terracotta');
    for (const x of [-6, -3, 3, 6]) for (const z of [-5, 5]) p.box(x, 1, z, x, 6, z, 'dark_oak_log');
    p.box(-1, 1, 5, 1, 3, 5, null).roof(-7, 7, -6, 7, 6, 'dark_oak', 'white_terracotta');
    for (const z of [-5, 5]) for (const x of [-5, -4, 4, 5]) p.box(x, 2, z, x, 4, z, 'glass_pane');
    for (const x of [-6, 6]) for (const z of [-3, 0, 3]) p.box(x, 2, z, x, 4, z, 'glass_pane');
    p.box(0, 1, -3, 0, 1, 4, 'red_carpet').box(-2, 1, -4, 2, 1, -4, 'smooth_stone_slab[type=bottom]').set(0, 2, -4, 'red_wool').set(0, 1, -4, 'smooth_stone');
    for (const z of [-1, 1, 3]) for (const x of [-4, -3, -2, 2, 3, 4]) p.set(x, 1, z, 'oak_stairs[facing=south]');
    return p.set(-2, 3, 6, 'wall_torch[facing=south]').set(2, 3, 6, 'wall_torch[facing=south]').set(-5, 1, -4, 'lantern').set(5, 1, -4, 'lantern').set(-5, 1, 4, 'lantern').set(5, 1, 4, 'lantern');
  } },
  market: { label: 'Market', make() {
    const p = new Plan().box(-6, 0, -6, 6, 0, 6, 'cobblestone');
    [[-4, -4, 'red'], [4, -4, 'yellow'], [-4, 4, 'lime'], [4, 4, 'light_blue']].forEach(([x, z, c]) => {
      p.posts(x - 2, 1, z - 2, x + 2, 3, z + 2, 'oak_fence');
      for (let i = -2; i <= 2; i++) p.box(x + i, 4, z - 2, x + i, 4, z + 2, i % 2 ? 'white_wool' : c + '_wool');
      p.box(x - 1, 1, z, x + 1, 1, z, 'barrel[facing=up]').set(x, 2, z, 'lantern');
    });
    return p;
  } },
  tavern: { label: 'Tavern', make() {
    const p = new Plan().box(-5, 0, -5, 5, 0, 5, 'oak_planks').walls(-5, 1, -5, 5, 1, 5, 'cobblestone').walls(-5, 2, -5, 5, 4, 5, 'oak_planks').posts(-5, 1, -5, 5, 4, 5, 'oak_log');
    p.box(-1, 1, 5, 1, 3, 5, null).roof(-6, 5, -6, 6, 6, 'spruce', 'oak_planks').box(-4, 1, -2, 1, 1, -2, 'spruce_planks');
    for (const x of [-4, -2, 0, 2]) p.set(x, 1, -4, 'barrel[facing=south]').set(x, 2, -4, 'barrel[facing=south]');
    for (const [x, z] of [[-3, 1], [3, 1], [3, -2]]) p.set(x, 1, z, 'oak_fence').set(x, 2, z, 'oak_pressure_plate').set(x - 1, 1, z, 'spruce_stairs[facing=west]').set(x + 1, 1, z, 'spruce_stairs[facing=east]');
    for (const z of [-2, 2]) p.set(-5, 3, z, 'glass_pane').set(5, 3, z, 'glass_pane');
    return p.set(-1, 2, -2, 'lantern').set(4, 1, 4, 'lantern').set(-4, 1, 4, 'jukebox').set(2, 3, 6, 'wall_torch[facing=south]').set(-2, 3, 6, 'wall_torch[facing=south]');
  } },
  watchtower: { label: 'Watchtower', make() {
    const p = new Plan().box(-3, 0, -3, 3, 0, 3, 'cobblestone').walls(-2, 1, -2, 2, 12, 2, 'stone_bricks').set(0, 1, 2, null).set(0, 2, 2, null);
    for (let y = 3; y <= 11; y += 4) for (const [x, z] of [[-2, 0], [2, 0]]) p.set(x, y, z, 'iron_bars');
    p.box(0, 1, -1, 0, 13, -1, 'ladder[facing=south]').box(-3, 13, -3, 3, 13, 3, 'spruce_planks').set(0, 13, -1, 'ladder[facing=south]');
    p.walls(-3, 14, -3, 3, 14, 3, 'spruce_fence').posts(-3, 14, -3, 3, 16, 3, 'spruce_log').box(-3, 17, -3, 3, 17, 3, 'dark_oak_slab[type=bottom]');
    return p.set(2, 14, 2, 'lantern').set(-2, 14, 2, 'lantern').set(1, 1, 1, 'lantern');
  } },
  library: { label: 'Library', make() {
    const p = new Plan().box(-5, 0, -5, 5, 0, 5, 'birch_planks').walls(-5, 1, -5, 5, 5, 5, 'bricks').posts(-5, 1, -5, 5, 5, 5, 'stripped_birch_log').box(-1, 1, 5, 1, 3, 5, null);
    p.roof(-6, 6, -6, 6, 6, 'dark_oak', 'bricks');
    for (let z = -4; z <= 3; z++) for (const x of [-4, 4]) p.box(x, 1, z, x, 3, z, 'bookshelf');
    for (const z of [-2, 0, 2]) for (const x of [-5, 5]) p.set(x, 4, z, 'glass_pane');
    return p.box(-1, 1, -4, 1, 3, -4, 'bookshelf').set(0, 1, -1, 'lectern[facing=south]').set(-2, 1, 1, 'lantern').set(2, 1, 1, 'lantern').set(-2, 3, 6, 'wall_torch[facing=south]').set(2, 3, 6, 'wall_torch[facing=south]');
  } },
  monument: { label: 'Founders\' monument', make() {
    const p = new Plan().box(-5, 0, -5, 5, 0, 5, 'polished_blackstone').box(-4, 1, -4, 4, 1, 4, 'smooth_quartz').box(-3, 2, -3, 3, 2, 3, 'smooth_quartz').box(-1, 3, -1, 1, 14, 1, 'quartz_bricks');
    Object.values(wools).forEach((c, i) => p.walls(-1, 3 + i, -1, 1, 3 + i, 1, c + '_concrete'));
    p.box(-1, 13, -1, 1, 13, 1, 'gold_block').set(0, 14, 0, 'sea_lantern').set(0, 15, 0, 'gold_block');
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 1], [0, -1], [1, 0], [-1, 0]]) p.set(x, 14, z, null);
    return p.posts(-4, 2, -4, 4, 2, 4, 'lantern');
  } },
  home: { label: 'House', make(color) {
    const c = wool(color), p = new Plan().box(-3, 0, -3, 3, 0, 3, 'oak_planks').walls(-3, 1, -3, 3, 1, 3, 'cobblestone').walls(-3, 2, -3, 3, 3, 3, 'birch_planks').posts(-3, 1, -3, 3, 3, 3, 'oak_log');
    p.set(0, 1, 3, null).set(0, 2, 3, null).roof(-4, 4, -4, 4, 4, 'spruce', 'birch_planks').box(-1, 1, -1, 1, 1, 1, c + '_carpet');
    for (const x of [-3, 3]) p.set(x, 2, 0, 'glass_pane');
    p.set(-2, 1, -2, `${c}_bed[part=foot,facing=east]`).set(-1, 1, -2, `${c}_bed[part=head,facing=east]`).set(2, 1, -2, 'barrel[facing=up]').set(2, 2, -2, 'lantern');
    return p.set(1, 3, 4, 'wall_torch[facing=south]').set(0, 0, 4, c + '_wool');
  } },
};

/** Which stockpile a block is paid from. Crops, soil and water cost nothing. */
function cost(b) {
  if (/water|farmland|wheat|dirt|leaves|gravel/.test(b)) return null;
  if (/lantern|torch|glass|iron|gold|bars|cauldron/.test(b)) return 'ore';
  if (/oak|spruce|birch|log|planks|barrel|wool|carpet|bed|hay|book|lectern|ladder|compost|crafting|jukebox/.test(b)) return 'wood';
  return 'stone';
}
const cache = new Map();
// The other town builds the same shapes in dark stone and timber.
const RAVEN = [['mossy_stone_bricks', 'cracked_deepslate_bricks'], ['chiseled_stone_bricks', 'chiseled_deepslate'], ['stone_brick_', 'deepslate_brick_'], ['stone_bricks', 'deepslate_bricks'], ['cobblestone', 'cobbled_deepslate'], ['polished_andesite', 'polished_blackstone'], ['white_terracotta', 'gray_terracotta'], ['birch_planks', 'spruce_planks'], ['dark_oak_stairs', 'deepslate_tile_stairs'], ['dark_oak_slab', 'deepslate_tile_slab'], ['spruce_stairs', 'dark_oak_stairs'], ['bricks', 'polished_blackstone_bricks']];
function restyle(b) { for (const [from, to] of RAVEN) if (from === 'bricks' ? b === 'bricks' : b.startsWith(from)) return to + b.slice(from.length); return b; }
function blueprint(type, color, style) {
  const k = `${type}${color || ''}${style || ''}`;
  if (!cache.has(k)) { const b = TYPES[type].make(color).done(); cache.set(k, style === 'raven' ? b.map(([x, y, z, m]) => [x, y, z, restyle(m)]) : b); }
  return cache.get(k);
}
function bill(type, color) { const t = { wood: 0, stone: 0, ore: 0 }; for (const b of blueprint(type, color)) { const c = cost(b[3]); if (c) t[c]++; } return t; }

// Fixed plots on a grid around the plaza, so buildings can never overlap.
const GRID = 19;
const SLOTS = { storehouse: [0, -1], farm: [1, 0], jail: [-1, -1], hall: [0, 1], market: [-1, 0], tavern: [1, 1], watchtower: [1, -1], library: [-1, 1], monument: [0, -2], memorial: [2, -2] };
const HOMES = [[-1, 2], [0, 2], [1, 2], [2, 1], [2, 0], [2, -1], [1, -2], [-1, -2], [-2, 0], [-2, 1]];
const ORDER = ['storehouse', 'farm', 'home', 'hall', 'home', 'home', 'tavern', 'home', 'market', 'home', 'watchtower', 'home', 'home', 'library', 'home', 'home', 'home', 'monument'];
const RAVEN_ORDER = ['storehouse', 'farm', 'home', 'watchtower', 'home', 'market', 'home', 'hall', 'home', 'home', 'tavern', 'home', 'home', 'monument'];
// Fifteen graves fit; after that the oldest stone makes room.
const graveSpot = i => ({ x: -4 + (i % 5) * 2, z: -4 + Math.floor((i % 15) / 5) * 3 });
const TOWN_RADIUS = 50;
module.exports = { RAVEN_ORDER, graveSpot, wool, TYPES, blueprint, bill, cost, SLOTS, HOMES, ORDER, GRID, TOWN_RADIUS };
