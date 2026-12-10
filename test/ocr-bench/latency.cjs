// Paired latency: the shipped (version 1) and recommended (version 2) settings read
// each picture in turn in one process, so machine load hits both alike.
//   node test/ocr-bench/latency.cjs [--backend web|node] [--threads N] [--repeat N]
// Prints per-group median ms for each and the median per-picture ratio v2/v1.
'use strict';
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const { SHIPPED, FINAL, over } = require('./bench.cjs');
const here = __dirname, root = path.resolve(here, '../..'), work = path.join(root, 'test-results/ocr-bench');
const electron = path.join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
const argv = process.argv.slice(2), opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const backend = opt('--backend', 'web'), threads = Number(opt('--threads', 2)), repeat = Number(opt('--repeat', 4));
const out = path.join(work, 'core-runner.mjs');
require('esbuild').buildSync({ entryPoints: [path.join(here, 'core-runner.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['onnxruntime-node', 'onnxruntime-web'] });
const meta = JSON.parse(fs.readFileSync(path.join(here, 'corpus/cases.json'), 'utf8'));
const file = id => fs.existsSync(path.join(here, 'corpus', id + '.png')) ? path.join(here, 'corpus', id + '.png') : path.join(work, 'inputs', id + '.png');
const r = cp.spawnSync(electron, [out, JSON.stringify({ backend, threads, repeat, configs: [SHIPPED, over(FINAL)] }), ...meta.map(c => file(c.id))], { windowsHide: true, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', maxBuffer: 1 << 28 });
if (r.status !== 0) throw Error(r.stderr);
const rows = r.stdout.trim().split('\n').map(l => JSON.parse(l)).filter(x => x.file && x.run > 0);
const median = v => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const per = meta.map(c => {
  const f = file(c.id), t = k => median(rows.filter(x => x.file === f && x.config === k).map(x => x.ms));
  const d = k => median(rows.filter(x => x.file === f && x.config === k).map(x => x.timing.detect));
  return { id: c.id, v1: t(0), v2: t(1), d1: d(0), d2: d(1) };
});
const sum = (k) => per.reduce((a, p) => a + p[k], 0);
const result = { backend, threads, repeat, meanV1: sum('v1') / per.length, meanV2: sum('v2') / per.length, detectV1: sum('d1') / per.length, detectV2: sum('d2') / per.length, medianRatio: median(per.map(p => p.v2 / p.v1)), page: per.find(p => p.id === 'photo-page-marker') };
console.log(JSON.stringify(result));
const file2 = path.join(here, 'latency.json'), saved = fs.existsSync(file2) ? JSON.parse(fs.readFileSync(file2, 'utf8')) : {};
saved[`${backend}-t${threads}`] = result;
fs.writeFileSync(file2, JSON.stringify(saved, null, 1) + '\n');
