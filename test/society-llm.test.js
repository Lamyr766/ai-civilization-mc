// The queue in front of the AI: players first, no long silences, and no overfull prompts.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AICIV_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'aiciv-'));
const L = require('../app/llm'), sch = L.obj({ say: L.str(100) }), wait = ms => new Promise(f => setTimeout(f, ms));
const good = say => ({ ok: true, text: async () => JSON.stringify({ message: { content: JSON.stringify({ say }) } }) }), raw = content => ({ ok: true, text: async () => JSON.stringify({ message: { content } }) });
const hang = signal => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
const realFetch = globalThis.fetch, asked = []; let answer; // answer(user text, signal)
globalThis.fetch = (url, o) => { const b = JSON.parse(o.body); asked.push(b); return Promise.resolve(answer(b.messages[1].content, o.signal)); };
test.after(() => { globalThis.fetch = realFetch; });
const warm = async () => { L.reset(); answer = () => good('hello there'); await L.ask('talk', 's', 'warm up', sch); asked.length = 0; };

test('a player does not wait behind a slow newspaper, and the paper is still written', async () => {
  await warm(); let papers = 0; answer = (u, s) => u === 'paper' && !papers++ ? hang(s) : good(u);
  const order = [], paper = L.ask('press', 's', 'paper', sch).then(() => order.push('paper')); await wait(5);
  const r = await Promise.race([L.ask('player', 's', 'hi', sch).then(r => { order.push('player'); return r; }), wait(1000)]); assert.equal(r?.say, 'hi'); await paper; assert.deepEqual(order, ['player', 'paper']); assert.equal(L.status().failed, 0);
});
test('constant chatting cannot put off a job forever', async () => {
  await warm(); let n = 0; answer = async u => { if (u === 'paper') { n++; await wait(20); } return good(u); }; // this AI finishes even when told to stop
  const paper = L.ask('press', 's', 'paper', sch); for (let i = 0; i < 6; i++) { await wait(3); L.ask('player', 's', 'hi ' + i, sch); } await paper; assert.ok(n <= 3, String(n));
});
test('an AI that stops answering is noticed quickly once it has been working', async t => {
  await warm(); answer = (u, s) => hang(s); t.mock.timers.enable({ apis: ['setTimeout'] });
  let err; L.ask('player', 's', 'hi', sch).catch(e => { err = e; }); const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(f => setImmediate(f)); };
  await settle(); t.mock.timers.tick(31000); await settle(); assert.ok(err, 'gave up within 31 seconds'); assert.equal(L.status().online, false, 'and the rest of the town stops waiting for it');
  t.mock.timers.reset(); L.reset();
});
test('a model that is still loading gets its full two minutes', async t => { L.reset(); answer = (u, s) => hang(s); t.mock.timers.enable({ apis: ['setTimeout'] }); let err; L.ask('player', 's', 'hi', sch).catch(e => { err = e; }); const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(f => setImmediate(f)); }; await settle(); t.mock.timers.tick(100000); await settle(); assert.ok(!err); t.mock.timers.tick(21000); await settle(); assert.ok(err); t.mock.timers.reset(); L.reset(); });
test('a few muddled answers do not count as the AI being away, and a player gets a second try', async () => {
  await warm(); answer = () => raw('I would rather not'); for (let i = 0; i < 4; i++) await assert.rejects(L.ask('talk', 's', 'x', sch)); assert.equal(L.status().online, true);
  let n = 0; answer = () => n++ ? good('second try') : raw('{"say":'); assert.equal((await L.ask('player', 's', 'hi', sch)).say, 'second try');
});
test('an unreachable AI is still given a rest after three failures', async () => { await warm(); answer = () => { throw new Error('ECONNREFUSED'); }; for (let i = 0; i < 3; i++) await assert.rejects(L.ask('talk', 's', 'x', sch)); assert.equal(L.status().online, false); L.reset(); });
test('an overlong prompt loses its middle, never its rules or its question', async () => {
  await warm(); answer = () => good('ok then'); await L.ask('press', 'RULES', 'START ' + 'notes about the day\n'.repeat(3000) + ' QUESTION', sch, 260); const u = asked.at(-1).messages[1].content; assert.equal(asked.at(-1).messages[0].content, 'RULES'); assert.ok(u.startsWith('START') && u.endsWith('QUESTION')); assert.ok(u.length < 13000, String(u.length));
  await L.ask('press', 'RULES', 'START ' + '町の人々'.repeat(3000) + ' QUESTION', sch, 260); assert.ok(asked.at(-1).messages[1].content.length < 4000);
});
test('a line cut off by the length limit ends cleanly', () => {
  assert.equal(L.clean('We will build the farm today. The town is a paradise of', 55), 'We will build the farm today.'); assert.equal(L.clean('I order the farm finished to keep our paradise of', 49), 'I order the farm finished to keep our paradise…'); assert.equal(L.clean('Short and sweet', 100), 'Short and sweet'); assert.equal(L.clean('Exactly this long!', 18), 'Exactly this long!');
});
