// One queue in front of the local model. Lower priority number = answered sooner, and stale low-priority work is dropped.
const { config } = require('./config');
const PRIORITY = { player: 0, court: 1, council: 2, talk: 3, plan: 4, press: 5 };
const MAX_WAIT = { player: 45e3, court: 120e3, council: 120e3, talk: 30e3, plan: 40e3, press: 300e3 };

const queue = [];
let busy = false, okAt = 0, failures = 0, pausedUntil = 0;
const stats = { calls: 0, failed: 0, dropped: 0, avgMs: 0, lastError: '' };

function ask(kind, system, user, schema, maxTokens = 160) {
  return new Promise((resolve, reject) => {
    queue.push({ kind, system, user, schema, maxTokens, at: Date.now(), resolve, reject });
    queue.sort((a, b) => PRIORITY[a.kind] - PRIORITY[b.kind] || a.at - b.at);
    pump();
  });
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift(), now = Date.now();
    if (now - job.at > MAX_WAIT[job.kind]) { stats.dropped++; job.reject(new Error('waited too long')); continue; }
    if (now < pausedUntil) { job.reject(new Error('AI offline')); continue; }
    try {
      const out = await call(job);
      const ms = Date.now() - now;
      stats.calls++; stats.avgMs = stats.avgMs ? Math.round(stats.avgMs * .85 + ms * .15) : ms;
      okAt = Date.now(); failures = 0; stats.lastError = '';
      job.resolve(out);
    } catch (e) {
      stats.failed++; failures++; stats.lastError = e.message;
      // The town carries on by instinct while the AI is away, checking back every 15 seconds.
      if (failures >= 3) pausedUntil = Date.now() + 15000;
      job.reject(e);
    }
  }
  busy = false;
}

async function call({ system, user, schema, maxTokens }) {
  const messages = [{ role: 'system', content: system }, { role: 'user', content: user }];
  const post = async (p, body) => {
    const r = await fetch(config.aiUrl + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
    const text = await r.text();
    if (!r.ok) throw new Error(`AI error ${r.status}: ${text.slice(0, 160)}`);
    return JSON.parse(text);
  };
  let text;
  if (config.provider === 'openai') {
    const r = await post('/v1/chat/completions', { model: config.model, messages, temperature: .8, max_tokens: maxTokens + 200, response_format: { type: 'json_schema', json_schema: { name: 'reply', strict: true, schema } } });
    text = r.choices?.[0]?.message?.content || '';
  } else {
    const r = await post('/api/chat', { model: config.model, messages, stream: false, think: false, format: schema, keep_alive: '30m', options: { temperature: .8, num_predict: maxTokens + 80, num_ctx: 4096 } });
    text = r.message?.content || '';
  }
  return validate(parse(text), schema);
}

function parse(text) {
  text = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) throw new Error('AI gave no usable answer');
  try { return JSON.parse(text.slice(a, b + 1)); } catch { throw new Error('AI gave broken JSON'); }
}

/** Never trust the model: check types and enums, clamp numbers, trim text. */
function validate(o, schema) {
  const out = {};
  for (const [k, s] of Object.entries(schema.properties)) {
    let v = o?.[k];
    if (s.type === 'string') {
      v = typeof v === 'string' ? clean(v, s.maxLength || 200) : '';
      if (s.enum && !s.enum.includes(v)) { if (schema.required?.includes(k)) throw new Error(`AI chose an unknown ${k}`); v = s.enum[0]; }
    } else if (s.type === 'integer') v = Math.max(s.minimum, Math.min(s.maximum, Math.round(Number(v)) || 0));
    else if (s.type === 'array') v = (Array.isArray(v) ? v : []).slice(0, s.maxItems || 6).map(x => s.items.type === 'object' ? validate(x, s.items) : clean(String(x), 200));
    out[k] = v;
  }
  return out;
}
function clean(s, max) {
  s = s.replace(/[\u0000-\u001f§*{}]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^["'“]+|["'”]?[\s,]*$/g, '').trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * .4 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(' ')) + '…';
}

const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (maxLength = 160) => ({ type: 'string', maxLength });
const pick = (...values) => ({ type: 'string', enum: values.flat() });
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });

module.exports = {
  ask, validate, parse, clean, obj, str, pick, int,
  reset() { failures = 0; pausedUntil = 0; },
  status: () => ({ ...stats, queued: queue.length, online: Date.now() >= pausedUntil && okAt > 0, okAt }),
};
