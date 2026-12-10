// NoteMind's shipped OCR exactly as the app calls it: TextReader (src/ocr/ocr.cjs)
// with its default worker threads, language 'auto', and the bundled worker
// (src/helpers/text-ocr/worker.mjs). The result cache is off so repeated reads
// are timed rather than answered from memory.
//   [NOTEMIND_OCR_SRC=<another src/ folder>] app-runner.cjs '<{"repeat":N,"runtime":"native|wasm"}>' file.png...
// NOTEMIND_OCR_SRC runs another NoteMind's OCR (bench.cjs exports 1.3.0 there for the paired before/after).
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { TextReader } = require(path.resolve(process.env.NOTEMIND_OCR_SRC || path.join(__dirname, '../../src'), 'ocr.cjs'));
(async () => {
  const [configText, ...files] = process.argv.slice(2), { repeat = 1, runtime } = JSON.parse(configText);
  const reader = new TextReader({ maxCacheBytes: 0, ...(runtime ? { runtime } : {}) });
  for (const file of files) for (let run = 0; run < repeat; run++) {
    const bytes = fs.readFileSync(file), started = performance.now();
    const value = await reader.read(bytes, { language: 'auto' });
    process.stdout.write(JSON.stringify({ file, run, ms: performance.now() - started, timing: value.timing, text: value.text, lines: value.lines.map(({ words, ...line }) => line) }) + '\n');
  }
  process.stdout.write(JSON.stringify({ maxRSS: process.resourceUsage().maxRSS * 1024 }) + '\n');
  await reader.dispose();
  process.exit(0);
})().catch(error => { process.stderr.write(String(error?.stack || error) + '\n'); process.exit(1); });
