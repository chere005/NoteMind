// The OCR benchmark: runs each engine over test/ocr-bench/corpus/ and scores it.
//   node test/ocr-bench/bench.cjs [--engines a,b,...] [--cases substr] [--repeat N] [--cold N] [--list]
// Each engine runs in its own process. Accuracy comes from the first read of
// each picture; warm latency is the median of the later reads in the same
// process; cold latency is spawn-to-first-result in a fresh process; peak memory
// is that long-lived process's maximum resident set. Results go to
// test-results/ocr-bench/<engine>.json and a summary to test/ocr-bench/results.json.
'use strict';
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const { readingOrder } = require('../../src/ocr/ocr-reading-order.cjs');
const { score } = require('./metrics.cjs');
const { swift } = require('./make-corpus.cjs');
const { yieldToQuiet } = require('../helpers/quiet-time.cjs');

const here = __dirname, root = path.resolve(here, '../..'), corpus = path.join(here, 'corpus');
const work = path.join(root, 'test-results/ocr-bench');
const electron = path.join(root, 'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');

// MARK: engines

const vision = (args) => ({ kind: 'vision', args });
// The shared pipeline (src/ocr/ppocr-core.ts) on onnxruntime-web (wasm) or -node (native CPU).
// Variants are changes to what NoteMind shipped before this study (OCR_CONFIG version 1), spelled out
// so they stay put when OCR_CONFIG moves on.
const SHIPPED = { normalise: 'none', det: { maxSide: 1600, minSide: 640, threshold: 0.3, boxThreshold: 0.5, unclip: 1.6 }, rec: { mode: 'en+multi', batch: 1, padMultiple: 1 }, minConfidence: 0.5, rowOverlap: 0.45 };
const over = (change, base = SHIPPED) => ({ ...base, ...change, det: { ...base.det, ...change.det }, rec: { ...base.rec, ...change.rec } });
const core = (backend, config = {}, threads = 2) => ({ kind: 'core', settings: { backend, threads, config: over(config) } });
// The recommendation, equal to OCR_CONFIG (version 2) in src/ocr/ppocr-core.ts.
const FINAL = { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 }, rec: { padMultiple: 160 } };
const CORE_VARIANTS = {
  'max960': { det: { maxSide: 960 } }, 'max1280': { det: { maxSide: 1280 } }, 'max2048': { det: { maxSide: 2048 } },
  'min480': { det: { minSide: 480 } }, 'min960': { det: { minSide: 960 } },
  'thr0.2': { det: { threshold: 0.2 } }, 'thr0.25': { det: { threshold: 0.25 } }, 'thr0.4': { det: { threshold: 0.4 } },
  'box0.4': { det: { boxThreshold: 0.4 } }, 'box0.6': { det: { boxThreshold: 0.6 } },
  'unclip1.4': { det: { unclip: 1.4 } }, 'unclip1.8': { det: { unclip: 1.8 } }, 'unclip2.0': { det: { unclip: 2.0 } },
  'rec-en': { rec: { mode: 'en' } }, 'rec-multi': { rec: { mode: 'multi' } },
  'batch4': { rec: { batch: 4 } }, 'batch8': { rec: { batch: 8 } }, 'multi-batch8': { rec: { mode: 'multi', batch: 8 } },
  'stretch': { normalise: 'stretch' },
  'conf0.3': { minConfidence: 0.3 }, 'conf0.65': { minConfidence: 0.65 },
  'pad64': { rec: { padMultiple: 64 } }, 'pad160': { rec: { padMultiple: 160 } }, 'pad320': { rec: { padMultiple: 320 } },
  // Combinations of the single changes that helped.
  'S': { normalise: 'stretch' },
  'S-max1280': { normalise: 'stretch', det: { maxSide: 1280 } },
  'S-max1280-u1.4': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.4 } },
  'S-max1280-u1.5': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 } },
  'S-max1280-b4': { normalise: 'stretch', det: { maxSide: 1280 }, rec: { batch: 4 } },
  'S-max1280-u1.5-b4': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 }, rec: { batch: 4 } },
  'S-max1280-u1.5-p160': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 }, rec: { padMultiple: 160 } },
  'S-max1280-min480-u1.5-b4': { normalise: 'stretch', det: { maxSide: 1280, minSide: 480, unclip: 1.5 }, rec: { batch: 4 } },
  'S-max1280-u1.5-b4-multi': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 }, rec: { batch: 4, mode: 'multi' } },
  'S-max1280-p160': { normalise: 'stretch', det: { maxSide: 1280 }, rec: { padMultiple: 160 } },
  'S-max1280-u1.5-p160-b4': { normalise: 'stretch', det: { maxSide: 1280, unclip: 1.5 }, rec: { padMultiple: 160, batch: 4 } },
  'row0.3': { rowOverlap: 0.3 }, 'row0.6': { rowOverlap: 0.6 },
};
const ENGINES = {
  // NoteMind's own OCR as the app calls it: today's (onnxruntime-node, its wasm fallback) and 1.3.0's, exported from git.
  'ppocr-app': { kind: 'app' },
  'ppocr-app-wasm': { kind: 'app', runtime: 'wasm' },
  'ppocr-app-1.3.0': { kind: 'app', release: 'v1.3.0' },
  // The recommended shared configuration (OCR_CONFIG version 2).
  'final-web': core('web', FINAL),
  'final-web-t1': core('web', FINAL, 1),
  'final-node': core('node', FINAL),
  'final-node-t4': core('node', FINAL, 4),
  'final-node-b4': core('node', { ...FINAL, rec: { ...FINAL.rec, batch: 4 } }),
  'core-web': core('web'),
  'core-node': core('node'),
  'core-web-t1': core('web', {}, 1),
  'core-web-t4': core('web', {}, 4),
  'core-node-t1': core('node', {}, 1),
  'core-node-t4': core('node', {}, 4),
  ...Object.fromEntries(Object.entries(CORE_VARIANTS).map(([name, config]) => ['core-web-' + name, core('web', config)])),
  'vision-accurate-en': vision(['--level', 'accurate', '--correction', 'on', '--langs', 'en-US']),
  'vision-accurate-en-nocorr': vision(['--level', 'accurate', '--correction', 'off', '--langs', 'en-US']),
  'vision-accurate-enja': vision(['--level', 'accurate', '--correction', 'on', '--langs', 'en-US,ja-JP']),
  'vision-accurate-jaen': vision(['--level', 'accurate', '--correction', 'on', '--langs', 'ja-JP,en-US']),
  'vision-accurate-enja-nocorr': vision(['--level', 'accurate', '--correction', 'off', '--langs', 'en-US,ja-JP']),
  'vision-fast-en': vision(['--level', 'fast', '--correction', 'on', '--langs', 'en-US']),
  'vision-fast-en-nocorr': vision(['--level', 'fast', '--correction', 'off', '--langs', 'en-US']),
  'vision-docs-enja': vision(['--api', 'documents', '--correction', 'on', '--langs', 'en-US,ja-JP']),
  // MealMind's iOS module today: accurate, correction on, en-US, lines sorted by
  // their bottom edge and joined one per line (no row grouping).
  'mealmind-ios-current': { ...vision(['--level', 'accurate', '--correction', 'on', '--langs', 'en-US']), order: 'bottom-edge' },
  'vision-accurate-enja-bottom-edge': { ...vision(['--level', 'accurate', '--correction', 'on', '--langs', 'en-US,ja-JP']), order: 'bottom-edge' },
};

function bundleCore() {
  const out = path.join(work, 'core-runner.mjs');
  require('esbuild').buildSync({ entryPoints: [path.join(here, 'core-runner.ts')], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'error', external: ['onnxruntime-node', 'onnxruntime-web'] });
  return out;
}
let coreBundled;

// An earlier release's src/ (its OCR is self-contained: worker bundle, wasm runtime, models), exported once.
function releaseSource(tag) {
  const out = path.join(work, 'app-' + tag)
  if (!fs.existsSync(path.join(out, 'src/ocr/ocr.cjs'))) {
    fs.mkdirSync(out, { recursive: true })
    cp.execFileSync('/bin/sh', ['-c', 'git -C "$1" archive "$2" src | tar -x -C "$3"', 'export', path.resolve(here, '../..'), tag, out],{windowsHide:true})
  }
  return path.join(out, 'src')
}


function command(name, repeat) {
  const engine = ENGINES[name];
  if (!engine) throw Error('unknown engine ' + name);
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
  if (engine.kind === 'app') return { exe: electron, args: [path.join(here, 'app-runner.cjs'), JSON.stringify({ repeat, ...(engine.runtime ? { runtime: engine.runtime } : {}) })], env: engine.release ? { ...env, NOTEMIND_OCR_SRC: releaseSource(engine.release) } : env };
  if (engine.kind === 'core') return { exe: electron, args: [coreBundled ??= bundleCore(), JSON.stringify({ ...engine.settings, repeat })], env };
  return { exe: swift('vision-ocr'), args: [...engine.args, '--repeat', String(repeat)], env: process.env };
}

// One process over the given files; resolves with its JSON lines and the time to its first result.
async function run(name, files, repeat) {
  await yieldToQuiet('OCR bench');
  const { exe, args, env } = command(name, repeat);
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const child = cp.spawn(exe, [...args, ...files], { windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let buffer = '', err = '', first = null;
    const rows = [];
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let at;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at); buffer = buffer.slice(at + 1);
        if (!line.trim()) continue;
        if (first === null) first = performance.now() - started;
        rows.push(JSON.parse(line));
      }
    });
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('exit', code => code === 0 ? resolve({ rows, firstMs: first, wallMs: performance.now() - started }) : reject(Error(`${name} exited ${code}: ${err.slice(-2000)}`)));
  });
}

// MARK: inputs

function inputs(filter) {
  const meta = JSON.parse(fs.readFileSync(path.join(corpus, 'cases.json'), 'utf8'));
  const decoded = path.join(work, 'inputs');
  fs.mkdirSync(decoded, { recursive: true });
  return meta.filter(c => !filter || c.id.includes(filter)).map(c => {
    const png = path.join(corpus, c.id + '.png'), jpg = path.join(corpus, c.id + '.jpg');
    let file = png;
    if (!fs.existsSync(png)) {
      // Photos are stored as JPEG; every engine reads the same ImageIO decode.
      file = path.join(decoded, c.id + '.png');
      if (!fs.existsSync(file) || fs.statSync(file).mtimeMs < fs.statSync(jpg).mtimeMs) cp.execFileSync('sips', ['-s', 'format', 'png', jpg, '--out', file], { windowsHide: true, stdio: 'ignore' });
    }
    return { ...c, file, truth: fs.readFileSync(path.join(corpus, c.id + '.txt'), 'utf8') };
  });
}

const median = values => { const s = [...values].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

// MARK: one engine

async function bench(name, cases, { repeat, cold }) {
  const byFile = new Map(cases.map(c => [c.file, c]));
  const { rows } = await run(name, cases.map(c => c.file), repeat);
  const summary = rows.find(r => r.maxRSS !== undefined) || {};
  const perCase = [];
  for (const c of cases) {
    const reads = rows.filter(r => r.file === c.file);
    const firstRead = reads.find(r => r.run === 0);
    // The app's text already is readingOrder(lines); other engines go through the same grouping.
    const text = firstRead.text ?? (ENGINES[name].order === 'bottom-edge'
      ? [...firstRead.lines].sort((a, b) => (a.y + a.height) - (b.y + b.height)).map(l => l.text).join('\n')
      : await readingOrder(firstRead.lines));
    const warm = reads.filter(r => r.run > 0).map(r => r.ms);
    perCase.push({ id: c.id, kind: c.kind, script: c.script, ...score(c.truth, text, c.script), firstMs: firstRead.ms, warmMs: median(warm), text });
  }
  // Cold: fresh processes on a small and a page-sized picture.
  const coldOn = {};
  for (const id of ['en-print-note', 'photo-page-marker']) {
    const c = cases.find(x => x.id === id);
    if (!c || !cold) continue;
    const times = [];
    for (let i = 0; i < cold; i++) times.push((await run(name, [c.file], 1)).firstMs);
    coldOn[id] = median(times);
  }
  const result = { engine: name, definition: ENGINES[name], repeat, maxRSS: summary.maxRSS, loadMs: summary.loadMs, cold: coldOn, cases: perCase };
  fs.writeFileSync(path.join(work, name + '.json'), JSON.stringify(result, null, 1));
  return result;
}

// MARK: summary

const GROUPS = {
  all: () => true,
  'print-en': c => c.kind === 'print' && c.script === 'latin',
  'hand-en': c => c.kind === 'handwriting',
  japanese: c => c.script === 'japanese' || c.script === 'mixed',
  photo: c => c.kind === 'photo',
  recipes: c => /recipe|page/.test(c.id),
};
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

function summarise(result) {
  const groups = {};
  for (const [group, test] of Object.entries(GROUPS)) {
    const cs = result.cases.filter(test);
    if (!cs.length) continue;
    groups[group] = {
      n: cs.length,
      cer: mean(cs.map(c => Math.min(1, c.cer))),
      wer: mean(cs.filter(c => c.wer !== null).map(c => Math.min(1, c.wer))),
      order: mean(cs.map(c => c.order)),
      found: mean(cs.map(c => c.found)),
      warmMs: mean(cs.map(c => c.warmMs ?? c.firstMs)),
    };
  }
  return { engine: result.engine, maxRSS: result.maxRSS, cold: result.cold, groups, cases: Object.fromEntries(result.cases.map(c => [c.id, { cer: +c.cer.toFixed(4), wer: c.wer === null ? null : +c.wer.toFixed(4), order: +c.order.toFixed(3), found: +c.found.toFixed(3), warmMs: Math.round(c.warmMs ?? c.firstMs) }])) };
}

const pct = v => v === null || v === undefined ? 'n/a' : (100 * v).toFixed(1);
function table(summaries) {
  const lines = ['| Engine | CER all | CER print | CER hand | CER ja | CER photo | WER all | Line order | Warm ms (mean/page) | Cold ms small / page | Peak MB |', '|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|'];
  for (const s of summaries) {
    const g = s.groups;
    lines.push(`| ${s.engine} | ${pct(g.all?.cer)} | ${pct(g['print-en']?.cer)} | ${pct(g['hand-en']?.cer)} | ${pct(g.japanese?.cer)} | ${pct(g.photo?.cer)} | ${pct(g.all?.wer)} | ${pct(g.all?.order)} | ${Math.round(g.all?.warmMs ?? 0)} | ${Math.round(s.cold['en-print-note'] ?? 0)} / ${Math.round(s.cold['photo-page-marker'] ?? 0)} | ${s.maxRSS ? Math.round(s.maxRSS / 1048576) : 'n/a'} |`);
  }
  return lines.join('\n');
}

async function main() {
  const argv = process.argv.slice(2), opt = (flag, fallback) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : fallback; };
  if (argv.includes('--list')) { console.log(Object.keys(ENGINES).join('\n')); return; }
  if (argv.includes('--compare')) {
    // Same pictures through two engines: which texts differ, and by how much.
    const [a, b] = opt('--compare').split(','), load = n => JSON.parse(fs.readFileSync(path.join(work, n + '.json'), 'utf8'));
    const A = load(a), B = new Map(load(b).cases.map(c => [c.id, c]));
    let same = 0;
    for (const c of A.cases) {
      const d = B.get(c.id);
      if (!d) continue;
      if (c.text === d.text) { same++; continue; }
      const x = c.text.split('\n'), y = d.text.split('\n');
      const diff = x.map((line, i) => line === y[i] ? null : `    ${a}: ${line}\n    ${b}: ${y[i] ?? ''}`).filter(Boolean);
      console.log(`${c.id}: differs (${diff.length} line(s))\n${diff.slice(0, 4).join('\n')}`);
    }
    console.log(`${same}/${A.cases.length} identical texts`);
    return;
  }
  if (argv.includes('--table')) {
    const summaries = JSON.parse(fs.readFileSync(path.join(here, 'results.json'), 'utf8')).engines;
    console.log(table(Object.values(summaries)));
    return;
  }
  if (argv.includes('--rescore')) {
    // Score the saved texts again (after a metrics change) without re-running engines.
    const resultsFile = path.join(here, 'results.json'), saved = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
    const truth = new Map(inputs().map(c => [c.id, c]));
    for (const name of Object.keys(saved.engines)) {
      const result = JSON.parse(fs.readFileSync(path.join(work, name + '.json'), 'utf8'));
      result.cases = result.cases.map(c => ({ ...c, ...score(truth.get(c.id).truth, c.text, c.script) }));
      fs.writeFileSync(path.join(work, name + '.json'), JSON.stringify(result, null, 1));
      saved.engines[name] = summarise(result);
    }
    fs.writeFileSync(resultsFile, JSON.stringify(saved, null, 1) + '\n');
    console.log(table(Object.values(saved.engines)));
    return;
  }
  const names = (opt('--engines', Object.keys(ENGINES).join(','))).split(',');
  const repeat = Number(opt('--repeat', 3)), cold = Number(opt('--cold', 3));
  const cases = inputs(opt('--cases'));
  fs.mkdirSync(work, { recursive: true });
  const resultsFile = path.join(here, 'results.json');
  const saved = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, 'utf8')) : { engines: {} };
  for (const name of names) {
    const started = Date.now();
    const result = await bench(name, cases, { repeat, cold });
    const s = summarise(result);
    if (!opt('--cases')) {
      saved.engines[name] = s;
      saved.machine = `${require('node:os').cpus()[0].model}, ${Math.round(require('node:os').totalmem() / 2 ** 30)} GB, macOS ${cp.execFileSync('sw_vers', ['-productVersion'], { windowsHide: true, encoding: 'utf8' }).trim()}`;
      saved.updated = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(resultsFile, JSON.stringify(saved, null, 1) + '\n');
    }
    console.log(table([s]).split('\n').slice(2).join('\n'), `(${((Date.now() - started) / 1000).toFixed(0)} s)`);
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });
module.exports = { ENGINES, SHIPPED, FINAL, over, summarise, table };
