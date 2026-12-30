// The plugin and the Node app are built separately, so check that they still speak the same language.
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r/g, ''), java = f => read('plugin/src/main/java/com/aigovernor/' + f);
const all = (text, re) => new Set([...text.matchAll(re)].map(m => m[1]));
const app = fs.readdirSync(path.join(__dirname, '../app')).filter(f => f.endsWith('.js')).map(f => read('app/' + f)).join('\n');

test('every operation the app sends exists in the plugin', () => {
  const used = all(app, /\.(?:op|do)\('(\w+)'/g), known = new Set([...all(java('Ops.java'), /case "(\w+)"/g), ...all(java('Ops.java'), /op\.equals\("(\w+)"\)/g)]);
  assert.ok(used.size > 15); assert.deepEqual([...used].filter(o => !known.has(o)), []);
});
test('every slash command in plugin.yml has an answer in the app', () => {
  const yml = all(read('plugin/src/main/resources/plugin.yml'), /^ {2}(\w+): \{/gm), handled = all(read('app/society.js'), /case '(\w+)'/g);
  for (const c of ['register', 'login']) yml.delete(c); // the plugin answers these itself
  assert.ok(yml.size > 15); assert.deepEqual([...yml].filter(c => !handled.has(c)), []);
});
test('no operation can run arbitrary commands, and passwords stay out of the log', () => {
  for (const f of ['AIGovernor', 'Bridge', 'Events', 'Ops']) assert.doesNotMatch(java(f + '.java'), /dispatchCommand|performCommand|setOp\(/);
  assert.match(read('server/spigot.yml'), /^commands:\n {2}log: false/m);
});
