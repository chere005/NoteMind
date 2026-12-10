// The gate before onnxruntime-node may read on another platform: NoteMind's
// own reader (TextReader, src/ocr/ocr.cjs, with the bundled worker) reads every PNG
// corpus picture on onnxruntime-node and on the wasm runtime, and each text must
// equal the committed version-2 text (expected-v2.json) byte for byte. The
// photos are left out: their pixels come from a platform JPEG decoder, which is
// a separate open decision (docs/history/ocr-bench-2026-11-29.md).
//   node test/ocr-bench/platform-gate.cjs [--runtime native|wasm]
// Prints one line per runtime, writes test-results/ocr-platform-gate.json and
// exits 1 on any difference. Only after it passes on a platform may that
// platform join NATIVE_PLATFORMS in src/ocr/ocr-config.cjs.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const { TextReader } = require(path.join(root, 'src/ocr/ocr.cjs'));
const expected = JSON.parse(fs.readFileSync(path.join(__dirname, 'expected-v2.json'), 'utf8')).texts;
const corpus = path.join(__dirname, 'corpus');
const cases = JSON.parse(fs.readFileSync(path.join(corpus, 'cases.json'), 'utf8')).map(c => c.id).filter(id => fs.existsSync(path.join(corpus, id + '.png')));

async function gate(runtime) {
  const reader = new TextReader({ maxCacheBytes: 0, runtime }), diffs = [];
  let used, error;
  try {
    for (const id of cases) {
      const value = await reader.read(fs.readFileSync(path.join(corpus, id + '.png')), { language: 'auto' });
      used = value.timing?.runtime;
      if (used !== runtime) throw Error(`asked for ${runtime}, read with ${used}`);
      if (value.text !== expected[id]) diffs.push({ id, got: value.text, want: expected[id] });
    }
  } catch (e) { error = String(e?.message || e); } finally { await reader.dispose(); }
  return { runtime, platform: process.platform + '-' + process.arch, cases: cases.length, identical: error ? 0 : cases.length - diffs.length, error, diffs };
}

(async () => {
  const i = process.argv.indexOf('--runtime'), runtimes = i > 0 ? [process.argv[i + 1]] : ['native', 'wasm'];
  const results = [];
  for (const runtime of runtimes) {
    const r = await gate(runtime);
    results.push(r);
    console.log(`${r.platform} ${r.runtime}: ${r.identical}/${r.cases} identical to expected-v2${r.error ? ' (' + r.error + ')' : ''}`);
    for (const d of r.diffs) console.log(`  ${d.id}:\n    got  ${JSON.stringify(d.got)}\n    want ${JSON.stringify(d.want)}`);
  }
  fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
  fs.writeFileSync(path.join(root, 'test-results/ocr-platform-gate.json'), JSON.stringify({ ok: results.every(r => !r.error && !r.diffs.length), results }, null, 1) + '\n');
  process.exit(results.every(r => !r.error && !r.diffs.length) ? 0 : 1);
})().catch(error => { console.error(error); process.exit(1); });
