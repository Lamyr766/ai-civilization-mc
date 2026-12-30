// A voice for everyone, made on this PC. Uses the processor, so the graphics card stays free for thinking.
const fs = require('fs'), path = require('path'), os = require('os'), { fork } = require('child_process');
const { ROOT, config } = require('./config');
const S = require('./setup');
const MODELS = {
  English: { dir: 'vits-piper-en_US-libritts_r-medium', file: 'en_US-libritts_r-medium' },
  'Québécois French': { dir: 'vits-piper-fr_FR-upmc-medium', file: 'fr_FR-upmc-medium' },
};
// Speakers of the English model, sorted by measured pitch.
const LOW = [3, 5, 6, 7, 8, 22, 27, 31, 36, 43, 44, 48, 50, 51, 52, 53, 55, 58, 86, 90, 97, 104, 105, 113, 123, 124, 135, 136, 137, 139, 145, 146, 151, 156], HIGH = [4, 9, 11, 12, 14, 15, 18, 20, 23, 30, 38, 39, 40, 46, 47, 57, 59, 61, 62, 63, 65, 66, 68, 69, 73, 74, 75, 76, 77, 79, 80, 83, 93, 95, 99, 101, 103, 107, 108, 109, 115, 118, 120, 122, 125, 127, 128, 129, 131, 133, 138, 140, 141, 142, 147, 149, 150, 153, 154, 157], KID = [20, 29, 54, 57, 60, 73, 85, 91, 94, 100, 107, 140, 148, 150];
const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

class Voices {
  constructor(log) { this.log = log; this.clips = new Map(); this.seq = 0; this.waiting = new Map(); this.installs = new Map(); this.state = 'off'; }
  get model() { return MODELS[config.language] || MODELS.English; }
  get dir() { return path.join(ROOT, 'runtime', 'voices', this.model.dir); }
  get installed() { return fs.existsSync(path.join(this.dir, 'espeak-ng-data')) && fs.existsSync(path.join(this.dir, this.model.file + '.onnx')); }
  /** Switching voices off and on during the download joins the one that's running. */
  install() { const k = this.dir; if (!this.installs.has(k)) this.installs.set(k, this.fetch().finally(() => this.installs.delete(k))); return this.installs.get(k); }
  async fetch() {
    const m = this.model, dir = this.dir, tbz = path.join(os.tmpdir(), m.dir + '.tar.bz2'), tar = tbz.slice(0, -4), to = dir + '.part';
    this.log('Downloading voices (80 MB, once)...');
    await S.download(`https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/${m.dir}.tar.bz2`, tbz, p => this.log(`Voices ${p}`));
    this.log('Unpacking voices...'); fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true });
    try { // to one side first, so closing the launcher halfway can't leave half a voice
      try { await S.untar(tbz, to); }
      catch { // some older Windows versions can't open this format, so unpack it in a separate process that can't slow the town
        await S.run(process.execPath, [path.join(__dirname, 'unpack.js'), tbz, tar], { timeout: 1800000 }); await S.untar(tar, to);
      }
      if (!['espeak-ng-data', 'tokens.txt', m.file + '.onnx'].every(f => fs.existsSync(path.join(to, m.dir, f)))) throw new Error('The voices did not unpack correctly.');
      await S.move(path.join(to, m.dir), dir);
    } finally { for (const f of [to, tbz, tar]) fs.rmSync(f, { recursive: true, force: true }); }
  }
  async start() {
    this.stop(); const turn = this.turn = {};
    try {
      try { require.resolve('sherpa-onnx-node'); } catch { throw new Error('The speech engine is not available on this computer.'); }
      this.state = 'loading'; if (!this.installed) await this.install(); if (this.turn !== turn) return;
      const w = this.worker = fork(path.join(__dirname, 'voice-worker.js'), [this.dir, this.model.file], { serialization: 'advanced', stdio: 'ignore' });
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('Voices took too long to load.')), 60000);
        w.on('message', m => { if (m.ready) { clearTimeout(t); return res(); } const f = this.waiting.get(m.id); this.waiting.delete(m.id); f?.(m.wav ? Buffer.from(m.wav) : null); });
        w.on('error', () => {}); w.on('exit', () => { clearTimeout(t); rej(new Error('The speech engine stopped.')); if (this.worker !== w) return; this.worker = null; this.state = 'failed'; for (const f of this.waiting.values()) f(null); this.waiting.clear(); if (config.voices && !(this.crashes > 3)) { this.crashes = (this.crashes || 0) + 1; setTimeout(() => config.voices && !this.worker && this.start(), 5000); } });
      });
      this.state = 'ready'; this.log('Voices are ready.');
    } catch (e) { if (this.turn === turn) { this.state = 'failed'; this.log('Voices: ' + e.message); } }
  }
  stop() { this.turn = null; const w = this.worker; this.worker = null; this.state = 'off'; try { w?.kill(); } catch { /* gone */ } for (const f of this.waiting.values()) f(null); this.waiting.clear(); }
  /** The same person always sounds the same. Children sound young and settle into their adult voice; elders slow down. */
  profile(c) {
    const h = hash(c.name), m = c.sex !== 'f', age = c.age ?? 30, young = Math.max(0, 16 - age) / 16;
    const sid = this.model === MODELS.English ? (age < 11 ? KID : m ? LOW : HIGH)[h % (age < 11 ? KID : m ? LOW : HIGH).length] : m ? 1 : 0;
    const own = this.model === MODELS.English ? 1 : .9 + (h >>> 4) % 23 / 100;
    return { sid, pitch: own * (1 + young * .2) * (age > 62 ? .95 : 1), rate: (age > 62 ? .86 : 1) * (.96 + (h >>> 9) % 12 / 100) };
  }
  async speak(c, text) {
    if (this.state !== 'ready' || this.waiting.size > 4) return null; // better to skip a line than fall behind
    const id = ++this.seq, say = text.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\d+$/, '').slice(0, 260);
    const wav = await new Promise(res => { this.waiting.set(id, res); this.worker.send({ id, text: say, ...this.profile(c) }); setTimeout(() => { if (this.waiting.delete(id)) res(null); }, 20000); });
    if (!wav) return null; this.clips.set(id, wav); if (this.clips.size > 40) this.clips.delete(this.clips.keys().next().value); return id;
  }
}
module.exports = { Voices };
