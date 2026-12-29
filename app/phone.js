// The phone view: a second, smaller door. It has its own port, needs a secret key, and can't change settings or stop the town.
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), { spawn } = require('child_process');
const { DATA, config } = require('./config');
const S = require('./setup');
const KEY = path.join(DATA, 'phone-key'), PORT = 3738;
const same = (a, b) => { const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(b).digest(); return crypto.timingSafeEqual(x, y); };

class Phone {
  constructor({ live, map, clip, act, log }) { Object.assign(this, { live, map, clip, act, log }); this.url = null; this.tries = []; this.problem = ''; }
  get key() { try { const k = fs.readFileSync(KEY, 'utf8'); if (/^[\w-]{40,}$/.test(k)) return k; } catch { /* first use */ } return this.newKey(); }
  newKey() { const k = crypto.randomBytes(32).toString('base64url'); fs.writeFileSync(KEY, k, { mode: 0o600 }); return k; }
  async start() {
    if (!this.server) await new Promise((res, rej) => { const s = http.createServer((q, r) => this.handle(q, r).catch(e => { if (!r.headersSent) this.json(r, 400, { error: e.message }); else r.end(); })); s.on('error', rej); s.listen(PORT, '0.0.0.0', () => { this.server = s; res(); }); });
    if (config.phoneAnywhere) this.tunnel().catch(e => { this.problem = e.message; this.log('Phone: ' + e.message); }); else this.closeTunnel();
  }
  stop() { this.closeTunnel(); this.server?.closeAllConnections?.(); this.server?.close(); this.server = null; }
  closeTunnel() { const c = this.child; this.child = null; this.url = null; this.problem = ''; try { c?.kill(); } catch { /* gone */ } }

  /** A free Cloudflare quick tunnel: a private https address that lasts until the launcher closes. */
  async tunnel() {
    if (this.child || this.opening) return; this.opening = true;
    try {
      let bin = path.join(S.RUNTIME, 'cloudflared' + (S.win ? '.exe' : ''));
      if (!fs.existsSync(bin)) {
        const arch = os.arch() === 'arm64' ? 'arm64' : 'amd64'; if (process.platform === 'darwin') bin = 'cloudflared';
        else { this.log('Getting the phone tunnel ready...'); fs.mkdirSync(S.RUNTIME, { recursive: true }); await S.download(`https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-${S.win ? 'windows' : 'linux'}-${S.win ? 'amd64.exe' : arch}`, bin + '.part', p => this.log(`Phone tunnel ${p}`)); fs.renameSync(bin + '.part', bin); fs.chmodSync(bin, 0o755); }
      }
      if (!config.phoneAnywhere) return;
      const c = this.child = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let addr = null;
      const read = d => { const t = String(d); addr ||= t.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/)?.[0]; if (addr && !this.url && /Registered tunnel connection/.test(t) && this.child === c) { this.url = addr; this.problem = ''; this.log('The phone view is reachable from anywhere.'); } };
      c.stdout.on('data', read); c.stderr.on('data', read); c.on('error', e => { this.problem = 'The tunnel could not start: ' + e.message; });
      c.on('exit', () => { if (this.child !== c) return; this.child = null; this.url = null; this.problem = 'The tunnel closed. Trying again...'; setTimeout(() => config.phoneAnywhere && this.server && this.tunnel().catch(() => {}), 15000); });
      setTimeout(() => { if (this.child === c && !this.url) this.problem = 'Still connecting. Your network may be blocking the tunnel.'; }, 40000);
    } finally { this.opening = false; }
  }
  async links() {
    const k = '#' + this.key, out = [], QR = require('qrcode');
    if (this.url) out.push({ label: 'From anywhere', url: this.url + '/' + k });
    for (const [n, a] of Object.entries(os.networkInterfaces())) for (const i of a) if (i.family === 'IPv4' && !i.internal && !/virtual|vethernet|vmware|docker|wsl|hyper|^br-|^veth/i.test(n) && !/^(169\.254|192\.168\.56)\./.test(i.address)) {
      const p = i.address.split('.').map(Number), tail = p[0] === 100 && p[1] >= 64 && p[1] < 128; out.push({ label: tail ? 'Through Tailscale' : 'On your Wi-Fi', url: `http://${i.address}:${PORT}/${k}` });
    }
    for (const l of out) l.qr = await QR.toDataURL(l.url, { margin: 1, width: 260 }); return out;
  }
  json(res, code, o, extra = {}) { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }); res.end(JSON.stringify(o)); }
  async handle(req, res) {
    const url = new URL(req.url, 'http://phone'), head = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; frame-ancestors 'none'" };
    if (req.method === 'GET' && url.pathname === '/') { res.writeHead(200, { ...head, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(fs.readFileSync(path.join(__dirname, 'phone.html'))); }
    if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    let body = {};
    if (req.method === 'POST') { const o = req.headers.origin; if (!o || new URL(o).host !== req.headers.host || req.headers['content-type'] !== 'application/json') return this.json(res, 403, { error: 'Not allowed' }); let t = ''; for await (const d of req) { t += d; if (t.length > 4000) return this.json(res, 413, { error: 'Too much text' }); } body = JSON.parse(t || '{}'); }
    if (req.method === 'POST' && url.pathname === '/pair') {
      const now = Date.now(); this.tries = this.tries.filter(t => now - t < 60000); if (this.tries.length >= 10) return this.json(res, 429, { error: 'Too many tries. Wait a minute.' });
      if (!same(body.key || '', this.key)) { this.tries.push(now); return this.json(res, 401, { error: 'This link is no longer valid. Scan the code again.' }); }
      const https = req.headers['x-forwarded-proto'] === 'https'; return this.json(res, 200, { ok: true }, { 'Set-Cookie': `aiciv=${this.key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${https ? '; Secure' : ''}` });
    }
    if (!same(req.headers.cookie?.match(/(?:^|;\s*)aiciv=([\w-]+)/)?.[1] || '', this.key)) return this.json(res, 401, { error: 'Scan the code in the dashboard to connect this phone.' });
    if (req.method === 'GET' && url.pathname === '/live') return this.json(res, 200, this.live(Number(url.searchParams.get('since')) || 0, Number(url.searchParams.get('clip')) || 0, url.searchParams.get('voice') === '1'));
    if (req.method === 'GET' && url.pathname === '/map') return this.json(res, 200, await this.map(url.searchParams));
    if (req.method === 'GET' && url.pathname.startsWith('/voice/')) { const w = this.clip(Number(url.pathname.slice(7))); if (!w) return this.json(res, 404, {}); res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': w.length }); return res.end(w); }
    if (req.method === 'POST' && url.pathname === '/do') { const ok = ['speak', 'fate', 'election', 'realm']; if (!ok.includes(body.action)) return this.json(res, 403, { error: 'Not available from the phone' }); return this.json(res, 200, await this.act(body.action, body) || { ok: true }); }
    this.json(res, 404, { error: 'Not found' });
  }
}
module.exports = { Phone };
