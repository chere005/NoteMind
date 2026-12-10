// Cross-runtime consistency of the shared pipeline: the same pictures through
// onnxruntime-node and onnxruntime-web, at 1 and 4 threads, through an older
// ONNX Runtime (what onnxruntime-react-native ships), and with the photos
// decoded by a second JPEG decoder, all with the recommended configuration. Reports identical texts and how far line
// boxes and confidences move.
//   node test/ocr-bench/consistency.cjs [--older-ort <dir with node_modules>] [--pil-inputs <dir of <id>.png>]
'use strict';
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const here = __dirname, root = path.resolve(here, '../..'), work = path.join(root, 'test-results/ocr-bench');
const { FINAL, over } = require('./bench.cjs');
const electron = path.join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');

function runner() {
  const out = path.join(work, 'core-runner.mjs');
  require('esbuild').buildSync({ entryPoints: [path.join(here, 'core-runner.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['onnxruntime-node', 'onnxruntime-web'] });
  return out;
}

function read(settings, files, env = {}) {
  const r = cp.spawnSync(electron, [runner(), JSON.stringify({ repeat: 1, config: over(FINAL), ...settings }), ...files], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env }, encoding: 'utf8', maxBuffer: 1 << 28 });
  if (r.status !== 0) throw Error(r.stderr.slice(-2000));
  return new Map(r.stdout.trim().split('\n').map(l => JSON.parse(l)).filter(x => x.file).map(x => [path.basename(x.file, '.png'), x]));
}

function compare(label, a, b) {
  let same = 0, boxes = 0, maxBox = 0, maxConf = 0, sameCount = 0;
  const diffs = [];
  for (const [id, x] of a) {
    const y = b.get(id);
    if (!y) continue;
    if (x.text === y.text) same++;
    else {
      const xl = x.text.split('\n'), yl = y.text.split('\n');
      diffs.push(`  ${id}: ` + xl.map((l, i) => l === yl[i] ? null : `"${l}" vs "${yl[i] ?? ''}"`).filter(Boolean).slice(0, 3).join('; '));
    }
    if (x.lines.length === y.lines.length) {
      sameCount++;
      x.lines.forEach((l, i) => {
        const m = y.lines[i];
        boxes++;
        maxBox = Math.max(maxBox, ...['x', 'y', 'width', 'height'].map(k => Math.abs(l[k] - m[k])));
        maxConf = Math.max(maxConf, Math.abs(l.confidence - m.confidence));
      });
    }
  }
  console.log(`${label}: ${same}/${a.size} identical texts; ${sameCount}/${a.size} same line count; max box shift ${(maxBox * 100).toFixed(4)}% of the picture, max confidence shift ${maxConf.toExponential(2)} over ${boxes} lines`);
  for (const d of diffs) console.log(d);
  return { label, same, total: a.size, maxBox, maxConf, diffs };
}

const argv = process.argv.slice(2), opt = f => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const meta = JSON.parse(fs.readFileSync(path.join(here, 'corpus/cases.json'), 'utf8'));
const file = id => fs.existsSync(path.join(here, 'corpus', id + '.png')) ? path.join(here, 'corpus', id + '.png') : path.join(work, 'inputs', id + '.png');
const files = meta.map(c => file(c.id));
const reference = read({ backend: 'node', threads: 2 }, files);
const results = [
  compare('node t2 vs web t2 (native CPU vs wasm)', reference, read({ backend: 'web', threads: 2 }, files)),
  compare('node t2 vs node t1', reference, read({ backend: 'node', threads: 1 }, files)),
  compare('node t2 vs node t4', reference, read({ backend: 'node', threads: 4 }, files)),
  compare('web t1 vs web t4', read({ backend: 'web', threads: 1 }, files), read({ backend: 'web', threads: 4 }, files)),
  compare('node t2 vs itself (run to run)', reference, read({ backend: 'node', threads: 2 }, files)),
];
if (opt('--older-ort')) {
  const dir = path.join(path.resolve(opt('--older-ort')), 'node_modules');
  const version = JSON.parse(fs.readFileSync(path.join(dir, 'onnxruntime-node/package.json'), 'utf8')).version;
  results.push(compare(`node 1.30 vs node ${version}`, reference, read({ backend: 'node', threads: 2 }, files, { OCR_BENCH_ORT_DIR: dir })));
}
if (opt('--pil-inputs')) {
  const dir = path.resolve(opt('--pil-inputs')), photos = meta.filter(c => fs.existsSync(path.join(dir, c.id + '.png')));
  const imageio = new Map([...reference].filter(([id]) => photos.some(c => c.id === id)));
  results.push(compare('photos decoded by ImageIO vs libjpeg (PIL)', imageio, read({ backend: 'node', threads: 2 }, photos.map(c => path.join(dir, c.id + '.png')))));
}
fs.writeFileSync(path.join(here, 'consistency.json'), JSON.stringify(results.map(({ label, same, total, maxBox, maxConf, diffs }) => ({ label, same, total, maxBoxShift: +maxBox.toExponential(3), maxConfidenceShift: +maxConf.toExponential(3), diffs })), null, 1) + '\n');
