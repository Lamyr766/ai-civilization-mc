// The phone view: a second, smaller door. It has its own port, needs a secret key, and can't change settings or stop the town.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { DATA, config } = require('./config');
const S = require('./setup');
const KEY = path.join(DATA, 'phone-key'), MINUTE = 60000, WRONG_KEYS = 10, ACTIONS = 30;
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };
const HEAD = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
const PAGE = { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" };

class Phone {
  constructor({ live, map, clip, act, log }) { Object.assign(this, { live, map, clip, act, log }); this.url = null; this.wrong = []; this.recent = new Map(); this.problem = ''; this.spawn = spawn; this.tries = 0; }
  get port() { return Number(config.phonePort) || 3738; }

  // ---- the key ----
  /** Read once, then kept in memory: a busy disk must never swap the key and lock every phone out. */
  get key() {
    if (this.secret) return this.secret;
    let k = ''; try { k = fs.readFileSync(KEY, 'utf8').trim(); } catch (e) { if (e.code !== 'ENOENT') throw new Error('The phone key could not be read. Try again in a moment.'); }
    return /^[\w-]{40,}$/.test(k) ? this.secret = k : this.newKey();
  }
  newKey() { const k = crypto.randomBytes(32).toString('base64url'); fs.writeFileSync(KEY + '.tmp', k, { mode: 0o600 }); fs.renameSync(KEY + '.tmp', KEY); this.wrong = []; return this.secret = k; }

  // ---- opening and closing ----
  async start() {
    if (!this.server) await (this.starting ||= this.listen().finally(() => { this.starting = null; }));
    if (config.phoneAnywhere) this.tunnel(); else this.closeTunnel();
  }
  listen() {
    return new Promise((res, rej) => {
      const s = http.createServer({ headersTimeout: 10000, requestTimeout: 15000 }, (q, r) => this.handle(q, r).catch(e => { if (!r.headersSent) this.json(r, 400, { error: e.message }); else r.end(); }));
      s.maxConnections = 200;
      s.on('error', e => rej(e.code === 'EADDRINUSE' ? new Error(`Another program is using port ${this.port}, so the phone view can't open. Close it and try again.`) : e));
      s.listen(this.port, '0.0.0.0', () => { this.server = s; res(); });
    });
  }
  stop() { this.closeTunnel(); this.server?.closeAllConnections?.(); this.server?.close(); this.server = null; }
  closeTunnel() { const c = this.child; this.child = null; this.url = null; this.problem = ''; this.tries = 0; clearTimeout(this.retry); this.retry = null; clearInterval(this.watch); try { c?.kill(); } catch { /* gone */ } }

  // ---- away from home: a free Cloudflare quick tunnel, a private https address that lasts until the launcher closes ----
  get wanted() { return !!(config.phoneAnywhere && this.server); }
  async tunnel() {
    if (this.child || this.opening || this.retry || !this.wanted) return; this.opening = true;
    try { const bin = await this.program(); if (this.wanted) this.run(bin); }
    catch (e) { this.again(`The outside address could not open: ${e.message === 'fetch failed' ? 'the download could not be reached' : e.message}.`); }
    finally { this.opening = false; }
  }
  async program() {
    if (process.platform === 'darwin') return 'cloudflared';
    const bin = path.join(S.RUNTIME, 'cloudflared' + (S.win ? '.exe' : '')); if (fs.existsSync(bin)) return bin;
    const arch = os.arch() === 'arm64' ? 'arm64' : 'amd64'; this.log('Getting the phone tunnel ready...'); fs.mkdirSync(S.RUNTIME, { recursive: true });
    await S.download(`https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-${S.win ? 'windows' : 'linux'}-${S.win ? 'amd64.exe' : arch}`, bin + '.part', p => this.log(`Phone tunnel ${p}`));
    fs.renameSync(bin + '.part', bin); fs.chmodSync(bin, 0o755); return bin;
  }
  run(bin) {
    const broken = e => { if (['UNKNOWN', 'ENOEXEC'].includes(e.code) && path.isAbsolute(bin)) fs.rmSync(bin, { force: true }); }; // a damaged download is fetched again
    let c, addr = null; try { c = this.spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${this.port}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { broken(e); throw e; }
    this.child = c;
    const read = d => { const t = String(d); addr ||= t.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0]; if (addr && !this.url && /Registered tunnel connection/.test(t) && this.child === c) { this.url = addr; this.problem = ''; this.tries = 0; this.guard(c); this.log('The phone view is reachable from anywhere.'); } };
    const gone = why => { if (this.child !== c) return; this.child = null; this.url = null; clearInterval(this.watch); this.again(why); };
    c.stdout.on('data', read); c.stderr.on('data', read);
    c.on('error', e => { broken(e); gone(`The outside address could not open: ${e.message}.`); });
    c.on('exit', () => gone('The outside address closed.'));
    setTimeout(() => { if (this.child === c && !this.url) this.problem = 'Still connecting. Your network may be blocking it.'; }, 40000).unref();
  }
  /** Try again by itself, waiting a little longer each time (15 seconds, up to 5 minutes). */
  again(why) {
    if (!this.wanted) return; const wait = Math.min(15000 * 2 ** this.tries++, 300000);
    this.problem = `${why} Trying again in ${wait < MINUTE ? wait / 1000 + ' seconds' : Math.round(wait / MINUTE) + ' min'}. The new address will need a new scan.`; this.log('Phone: ' + this.problem);
    clearTimeout(this.retry); this.retry = setTimeout(() => { this.retry = null; this.tunnel(); }, wait); this.retry.unref();
  }
  /** After the PC sleeps, Cloudflare can forget an address while the program keeps running. It then answers 530 for it. */
  guard(c) {
    let bad = 0; clearInterval(this.watch);
    this.watch = setInterval(async () => { if (this.child !== c || !this.url) return; try { const r = await fetch(this.url + '/favicon.ico', { signal: AbortSignal.timeout(10000) }); bad = r.status === 530 ? bad + 1 : 0; } catch { return; /* no internet just now */ } if (bad >= 3 && this.child === c) c.kill(); }, MINUTE); this.watch.unref();
  }
  async links() {
    const k = '#' + this.key, out = [], QR = require('qrcode');
    if (this.url) out.push({ label: 'From anywhere', url: this.url + '/' + k });
    for (const [n, a] of Object.entries(os.networkInterfaces())) for (const i of a) if (i.family === 'IPv4' && !i.internal && !/virtual|vethernet|vmware|docker|wsl|hyper|^br-|^veth/i.test(n) && !/^(169\.254|192\.168\.56)\./.test(i.address)) {
      const p = i.address.split('.').map(Number), tail = p[0] === 100 && p[1] >= 64 && p[1] < 128; out.push({ label: tail ? 'Through Tailscale' : 'On your Wi-Fi', url: `http://${i.address}:${this.port}/${k}` });
    }
    for (const l of out) l.qr = await QR.toDataURL(l.url, { margin: 1, width: 260 }); return out;
  }

  // ---- answering ----
  json(res, code, o, extra = {}) { res.writeHead(code, { ...HEAD, 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(o)); }
  /** The body as an object, or null when it's far bigger than anything the phone page sends. */
  async body(req) { let t = ''; for await (const d of req) { t += d; if (t.length > 4000) return null; } let o; try { o = JSON.parse(t || '{}'); } catch { throw new Error('That request could not be read.'); } return o && typeof o === 'object' ? o : {}; }
  /** Behind the tunnel every visitor seems to come from this PC, so Cloudflare's header tells them apart. */
  who(req) { const a = req.socket.remoteAddress || ''; return /^(::ffff:)?127\.|^::1$/.test(a) && req.headers['cf-connecting-ip'] || a; }
  /** True when this visitor has pressed too many buttons in the last minute. */
  busy(req) {
    const now = Date.now(), w = this.who(req); for (const [k, v] of this.recent) if (now - v.at(-1) > MINUTE) this.recent.delete(k);
    const l = (this.recent.get(w) || []).filter(t => now - t < MINUTE); if (l.length >= ACTIONS) return true; l.push(now); this.recent.set(w, l); return false;
  }
  async handle(req, res) {
    if (!req.url.startsWith('/') || req.url.startsWith('//')) return this.json(res, 404, { error: 'Not found' });
    const url = new URL(req.url, 'http://phone'), get = req.method === 'GET', post = req.method === 'POST';
    if (get && url.pathname === '/') { const page = await fs.promises.readFile(path.join(__dirname, 'phone.html')); res.writeHead(200, PAGE); return res.end(page); }
    if (get && url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (post) { const o = req.headers.origin; if (!o || !URL.canParse(o) || new URL(o).host !== req.headers.host || req.headers['content-type'] !== 'application/json') return this.json(res, 403, { error: 'Not allowed' }); }
    const tooBig = () => this.json(res, 413, { error: 'Too much text' }, { Connection: 'close' });
    if (post && url.pathname === '/pair') {
      const body = await this.body(req); if (!body) return tooBig();
      if (!same(body.key || '', this.key)) { // only wrong keys are counted, so a stranger's guesses can't keep the owner out
        const now = Date.now(); this.wrong = this.wrong.filter(t => now - t < MINUTE); if (this.wrong.length >= WRONG_KEYS) return this.json(res, 429, { error: 'Too many tries. Wait a minute.' });
        this.wrong.push(now); return this.json(res, 401, { error: 'This link is no longer valid. Scan the code again.' });
      }
      const https = req.headers['x-forwarded-proto'] === 'https'; return this.json(res, 200, { ok: true }, { 'Set-Cookie': `aiciv=${this.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${https ? '; Secure' : ''}` });
    }
    if (!same(req.headers.cookie?.match(/(?:^|;\s*)aiciv=([\w-]+)/)?.[1] || '', this.key)) return this.json(res, 401, { error: 'Scan the code in the dashboard to connect this phone.' });
    if (get && url.pathname === '/live') return this.json(res, 200, this.live(Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('clip')) || 0, url.searchParams.get('voice') === '1'));
    if (get && url.pathname === '/map') return this.json(res, 200, await this.map(url.searchParams));
    if (get && url.pathname.startsWith('/voice/')) { const w = this.clip(Number(url.pathname.slice(7))); if (!w) return this.json(res, 404, {}); res.writeHead(200, { ...HEAD, 'Content-Type': 'audio/wav', 'Content-Length': w.length }); return res.end(w); }
    if (post && url.pathname === '/do') {
      const body = await this.body(req); if (!body) return tooBig();
      if (!['speak', 'fate', 'election', 'realm'].includes(body.action)) return this.json(res, 403, { error: 'Not available from the phone' });
      if (this.busy(req)) return this.json(res, 429, { error: 'That was a lot at once. Wait a minute.' });
      return this.json(res, 200, await this.act(body.action, body) || { ok: true });
    }
    this.json(res, 404, { error: 'Not found' });
  }
}
module.exports = { Phone };
