// Compiles the plugin against the libraries that Paper itself unpacks, so no Maven or Gradle is needed.
// Usage: node build-plugin.js [server folder]     (needs a Java 21 JDK)
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path');
const root = __dirname, server = path.resolve(process.argv[2] || path.join(root, 'server'));
const list = (d, ext) => fs.readdirSync(d, { recursive: true }).map(f => path.join(d, f)).filter(f => f.endsWith(ext));
if (!fs.existsSync(path.join(server, 'libraries'))) {
  console.log('Unpacking Paper libraries...');
  execFileSync('java', ['-Dpaperclip.patchonly=true', '-jar', path.join(root, 'server', 'paper.jar')], { cwd: server, stdio: 'inherit' });
}
const jars = [...list(path.join(server, 'libraries'), '.jar'), ...list(path.join(server, 'versions'), '.jar')];
const out = path.join(root, 'plugin', 'build');
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
execFileSync('javac', ['--release', '21', '-nowarn', '-cp', jars.join(path.delimiter), '-d', out, ...list(path.join(root, 'plugin', 'src'), '.java')], { stdio: 'inherit' });
fs.copyFileSync(path.join(root, 'plugin/src/main/resources/plugin.yml'), path.join(out, 'plugin.yml'));
fs.mkdirSync(path.join(root, 'server/plugins'), { recursive: true });
execFileSync('jar', ['cf', path.join(root, 'server/plugins/AIGovernor.jar'), '-C', out, '.'], { stdio: 'inherit' });
console.log('Built server/plugins/AIGovernor.jar');
