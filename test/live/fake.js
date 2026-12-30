// Loaded into the app with --require by test/platform-app.test.js. It swaps Java and Ollama for tiny stand-ins,
// so starting and stopping can be tested in seconds without Minecraft. The app itself has no test code in it.
const cp = require('child_process'), path = require('path'), fs = require('fs'), net = require('net'), http = require('http');
const F = JSON.parse(process.env.FAKE || '{}'), later = (ms, f) => setTimeout(f, ms), told = s => fs.appendFileSync(F.log, s + '\n');
const is = (cmd, name) => path.basename(String(cmd)).replace(/\.exe$/, '') === name;

if (require.main === module && process.argv[2] === 'ollama') ollama(); else if (require.main === module) paper(); else {
  const { spawn, execFile } = cp;
  cp.execFile = (cmd, args, opts, done) => is(cmd, 'java') ? later(F.javaMs || 0, () => done(null, '', 'openjdk version "21.0.1"')) : is(cmd, 'ollama') ? later(0, () => done(null, 'ollama version 1', '')) : execFile(cmd, args, opts, done);
  cp.spawn = (cmd, args, opts) => is(cmd, 'java') ? spawn(process.execPath, [__filename, 'java', ...args], opts) : is(cmd, 'ollama') ? spawn(process.execPath, [__filename, 'ollama'], opts) : spawn(cmd, args, opts);
}

/** Answers like Ollama, at the address it's told to use. */
function ollama() { const [host, port] = (process.env.OLLAMA_HOST || '127.0.0.1:11434').split(':'); told('ollama ' + host + ':' + port); http.createServer((q, r) => r.end(JSON.stringify({ models: [{ name: 'stub:latest' }] }))).listen(port, host).on('error', () => process.exit(1)); }

/** Behaves like Paper with the plugin: connects back, answers every request, saves and closes on "stop" or when the launcher is lost. */
function paper() {
  told('launch ' + process.pid + ' ' + process.argv.slice(3).join(' '));
  let status = 0, most = 0, closing = false;
  const close = why => { if (closing) return; closing = true; later(F.saveMs || 100, () => { told(`saved ${why} ${process.pid}`); process.exit(0); }); };
  process.stdin.on('data', d => { if (/^stop/m.test(d)) close('stop'); }); process.stdout.on('error', () => {});
  if (F.busy) { console.log('**** FAILED TO BIND TO PORT!'); return later(200, () => process.exit(0)); }
  later(F.bootMs || 50, () => {
    const s = net.connect(process.env.AICIV_PORT, '127.0.0.1', () => { s.write(JSON.stringify({ t: 'hello', token: process.env.AICIV_TOKEN }) + '\n' + JSON.stringify({ t: 'ready', world: 'w1', players: [] }) + '\n'); if (F.chatty) setInterval(() => console.log('x'.repeat(200000)), 10); });
    const say = o => { if (!s.destroyed) s.write(JSON.stringify(o) + '\n'); }; let buf = '';
    s.on('error', () => {}); s.on('close', () => close('lost'));
    s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i)), re = data => say({ t: 'reply', id: m.id, data }); buf = buf.slice(i + 1);
      if (m.op === 'status') { status++; if (status > most) told('together ' + (most = status)); later(F.statusMs || 0, () => { status--; re({ time: 1000, full: 1000, storm: false, tps: 20, players: [] }); }); }
      else if (m.op === 'findTown') { told('founding'); later(F.foundMs || 0, () => re({ x: 0, z: 0 })); }
      else re(m.op === 'prepare' ? 64 : m.op === 'missing' ? [] : true);
    } });
  });
}
