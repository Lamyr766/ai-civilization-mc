// Runs in its own process: if the speech engine ever crashes, the town doesn't notice.
const path = require('path');
const [dir, model] = process.argv.slice(2);
const { OfflineTts } = require('sherpa-onnx-node');
const tts = new OfflineTts({ model: { vits: { model: path.join(dir, model + '.onnx'), tokens: path.join(dir, 'tokens.txt'), dataDir: path.join(dir, 'espeak-ng-data') }, numThreads: 2, provider: 'cpu' }, maxNumSentences: 1 });
process.send({ ready: true, speakers: tts.numSpeakers });
process.on('message', ({ id, text, sid, rate, pitch }) => {
  try {
    // Played back `pitch` times faster, so it's spoken that much slower first: only the pitch changes.
    const a = tts.generate({ text, sid: sid % tts.numSpeakers, speed: rate / pitch }), n = a.samples.length, b = Buffer.alloc(44 + n * 2), sr = Math.round(a.sampleRate * pitch);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    let peak = .01; for (const x of a.samples) peak = Math.max(peak, Math.abs(x)); const g = Math.min(4, .85 / peak);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, a.samples[i] * g)) * 32767), 44 + i * 2);
    process.send({ id, wav: b });
  } catch (e) { process.send({ id, error: e.message }); }
});
process.on('disconnect', () => process.exit(0));
