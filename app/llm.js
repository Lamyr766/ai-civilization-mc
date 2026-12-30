// One queue in front of the local model. Lower priority number = answered sooner, and stale low-priority work is dropped.
const { config } = require('./config');
const PRIORITY = { player: 0, court: 1, council: 2, talk: 3, plan: 4, press: 5 };
const MAX_WAIT = { player: 45e3, court: 120e3, council: 120e3, talk: 30e3, plan: 40e3, press: 300e3 };

const CONTEXT = 4096;
const queue = [];
let busy = false, okAt = 0, failures = 0, pausedUntil = 0, warmAt = 0, running = null;
const stats = { calls: 0, failed: 0, dropped: 0, avgMs: 0, lastError: '' };

function ask(kind, system, user, schema, maxTokens = 160) {
  return new Promise((resolve, reject) => {
    enqueue({ kind, system, user, schema, maxTokens, at: Date.now(), yields: 0, resolve, reject });
    // A waiting player interrupts background work, which goes back in line. Twice at most, so it does get done.
    if (kind === 'player' && running && warm() && PRIORITY[running.kind] > 2 && running.yields < 2) { running.yields++; running.stop.abort(new Error('making way')); }
    pump();
  });
}
function enqueue(job) { queue.push(job); queue.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || a.at - b.at); }
const warm = () => Date.now() - warmAt < 25 * 60000; // the model is in memory, so answers should come at its usual pace
const patience = () => warm() ? Math.max(30e3, Math.min(120e3, stats.avgMs * 5)) : 120e3;

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift(), now = Date.now();
    if (now - job.at > MAX_WAIT[job.kind]) { stats.dropped++; job.reject(new Error('waited too long')); continue; }
    if (now < pausedUntil) { job.reject(new Error('AI offline')); continue; }
    running = job; job.stop = new AbortController(); const seen = job.yields; let slow = false, timer = setTimeout(() => { slow = true; job.stop.abort(new Error('AI took too long')); }, patience());
    try {
      const out = await call(job, job.stop.signal);
      const ms = Date.now() - now;
      stats.calls++; stats.avgMs = stats.avgMs ? Math.round(stats.avgMs * .85 + ms * .15) : ms;
      okAt = warmAt = Date.now(); failures = 0; stats.lastError = '';
      job.resolve(out);
    } catch (e) {
      if (job.yields > seen && !slow) { enqueue(job); continue; }
      stats.failed++; stats.lastError = e.message;
      if (e.muddled) { // it answered, just not usefully: that's no outage
        okAt = warmAt = Date.now(); failures = 0;
        if (job.kind === 'player' && !job.again) { job.again = true; enqueue(job); } else job.reject(e);
        continue;
      }
      failures = slow ? 3 : failures + 1; if (slow) warmAt = 0;
      // The town carries on by instinct while the AI is away, checking back every 15 seconds.
      if (failures >= 3) pausedUntil = Date.now() + 15000;
      job.reject(e);
    } finally { clearTimeout(timer); running = null; }
  }
  busy = false;
}

/** A rough, careful token count. Letters outside the Latin alphabet cost far more. */
const size = s => s.length / 3.5 + (s.match(/[^\u0000-\u024f]/g) || []).length * 1.5;
/** Drop the middle of a prompt that won't fit: it opens with context and ends with the question. */
function fit(s, room) { while (size(s) > room && s.length > 200) { const at = Math.floor(s.length * .3); s = s.slice(0, at) + s.slice(at + Math.ceil(s.length * .1)); } return s; }

async function call({ system, user, schema, maxTokens }, signal) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: fit(user, CONTEXT - maxTokens - 200 - size(system)) }];
  const post = async (p, body) => {
    const r = await fetch(config.aiUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
    const text = await r.text();
    if (!r.ok) throw new Error(`AI error ${r.status}: ${text.slice(0, 160)}`);
    return JSON.parse(text);
  };
  let text;
  if (config.provider === 'openai') {
    const r = await post('/v1/chat/completions', { model: config.model, messages, temperature: .8, max_tokens: maxTokens + 200, response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } } });
    text = r.choices?.[0]?.message?.content || '';
  } else {
    const r = await post('/api/chat', { model: config.model, messages, stream: false, think: false, format: schema, keep_alive: '30m', options: { temperature: .8, num_predict: maxTokens + 80, num_ctx: CONTEXT } });
    text = r.message?.content || '';
  }
  return validate(parse(text), schema);
}

const muddled = m => Object.assign(new Error(m), { muddled: true });
function parse(text) {
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) throw muddled('AI gave no usable answer');
  try { return JSON.parse(text.slice(a, b + 1)); } catch { throw muddled('AI gave broken JSON'); }
}

/** Never trust the model: check types and enums, clamp numbers, trim text. */
function validate(o, schema) {
  const out = {};
  for (const [k, s] of Object.entries(schema.properties)) {
    let v = o?.[k];
    if (s.type === 'string') {
      v = typeof v === 'string' ? clean(v, s.maxLength || 200) : '';
      if (s.enum && !s.enum.includes(v)) { if (schema.required?.includes(k)) throw muddled(`AI chose an unknown ${k}`); v = s.enum[0]; }
    } else if (s.type === 'integer') v = Math.max(s.minimum, Math.min(s.maximum, Math.round(Number(v)) || 0));
    else if (s.type === 'array') v = (Array.isArray(v) ? v : []).slice(0, s.maxItems || 6).map(x => s.items.type === 'object' ? validate(x, s.items) : clean(String(x), 200));
    out[k] = v;
  }
  return out;
}
function clean(s, max) {
  s = s.split(/["”],\s*"\w*(?:"\s*:|\s*$)/)[0].replace(/[\u0000-\u001f§*{}]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["'“]+|["'”]?[\s,]*$/g, '').trim();
  if (s.length <= max && (s.length < max - 2 || /[.!?…"')\]]$/.test(s))) return s; // right at the limit without an ending means the model was cut off
  const cut = s.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * .4 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (maxLength = 160) => ({ type: 'string', maxLength });
const pick = (...values) => ({ type: 'string', enum: values.flat() });
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });

module.exports = {
  ask, validate, parse, clean, obj, str, pick, int,
  reset() { failures = 0; pausedUntil = 0; warmAt = 0; },
  status: () => ({ ...stats, queued: queue.length, online: Date.now() >= pausedUntil && okAt > 0, okAt }),
};
