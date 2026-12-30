// Receives the plugin's connection. Loopback only, and the first line must carry this launch's random token.
const net = require('net'), crypto = require('crypto'), { EventEmitter } = require('events');

class Bridge extends EventEmitter {
  constructor() {
    super();
    this.token = crypto.randomBytes(24).toString('hex');
    this.sock = null; this.seq = 0; this.waiting = new Map();
  }
  listen() {
    return new Promise((res, rej) => {
      this.server = net.createServer(s => this.accept(s)).on('error', rej);
      this.server.listen(0, '127.0.0.1', () => { this.port = this.server.address().port; res(); });
    });
  }
  accept(s) {
    let buf = '', authed = false;
    s.setEncoding('utf8'); s.setNoDelay(true);
    const t = setTimeout(() => { if (!authed) s.destroy(); }, 5000);
    s.on('error', () => {});
    s.on('data', d => {
      buf += d;
      if (buf.length > 8e6 || (!authed && buf.length > 1000)) return s.destroy();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (!authed) {
          const a = Buffer.from(String(m.token)), b = Buffer.from(this.token);
          if (m.t !== 'hello' || a.length !== b.length || !crypto.timingSafeEqual(a, b)) return s.destroy();
          authed = true; clearTimeout(t); const old = this.sock; if (old) { this.lost(); old.destroy(); } this.sock = s;
          continue;
        }
        if (m.t === 'reply') {
          const w = this.waiting.get(m.id); if (!w) continue;
          this.waiting.delete(m.id); clearTimeout(w.timer);
          m.error ? w.rej(new Error(m.error)) : w.res(m.data);
        } else this.emit(m.t, m);
      }
    });
    s.on('close', () => {
      clearTimeout(t);
      if (this.sock === s) this.lost();
    });
  }
  /** The link is gone: nobody will answer what was asked over it. */
  lost() {
    this.sock = null;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.rej(new Error('server went away')); }
    this.waiting.clear(); this.emit('down');
  }
  get up() { return !!this.sock; }
  /** Run an operation in the game and wait for its result. */
  op(op, args = {}, timeout = 20000) {
    return new Promise((res, rej) => {
      if (!this.sock) return rej(new Error('server is not running'));
      const id = ++this.seq;
      const timer = setTimeout(() => { this.waiting.delete(id); rej(new Error(op + ' timed out')); }, timeout);
      this.waiting.set(id, { res, rej, timer });
      this.sock.write(JSON.stringify({ ...args, op, id }) + '\n');
    });
  }
  /** Fire and forget: the target may have just logged off, and that's fine. */
  do(op, args) { this.op(op, args).catch(() => {}); }
}
module.exports = { Bridge };
