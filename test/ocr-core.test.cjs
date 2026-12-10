// The shared OCR pipeline (src/ocr/ppocr-core.ts): the same tensors and
// decoding as NoteMind's shipped pipeline, deterministic maths only, and a
// whole read driven through a fake runtime.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { transformSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const load = file => {
  const code = transformSync(fs.readFileSync(path.join(root, file), 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
};
const core = load('src/ocr/ppocr-core.ts'), shipped = load('test/helpers/ocr-pipeline-v1.ts');
const { readingOrder: shippedOrder } = require('../src/ocr/ocr-reading-order.cjs');
const source = fs.readFileSync(path.join(root, 'src/ocr/ppocr-core.ts'), 'utf8');
const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

function image(width, height, alpha = 0, seed0 = 1) {
  let seed = (width * 7919 + height * 3571 + alpha + seed0) >>> 0;
  const data = new Uint8Array(width * height * 4);
  for (let at = 0; at < data.length; at += 4) {
    for (let c = 0; c < 3; c++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; data[at + c] = seed & 255; }
    data[at + 3] = alpha === 0 ? 255 : [0, 1, 63, 127, 128, 254, 255][(at / 4) % 7];
  }
  return { width, height, data };
}

test('the module imports nothing and avoids maths that differs between JavaScript engines', () => {
  const code = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(code, /^\s*import\s/m);
  assert.doesNotMatch(code, /Math\.(hypot|exp|expm1|log|pow|sin|cos|tan|atan2?|asin|acos|sinh|cosh|tanh|cbrt|random)\b/);
});

test('the configuration names the three bundled models by file and hash', () => {
  const bundled = JSON.parse(fs.readFileSync(path.join(root, 'src/helpers/text-ocr/models.json'), 'utf8')).models;
  const byFile = Object.fromEntries(bundled.map(m => [m.file, m]));
  for (const model of Object.values(core.OCR_CONFIG.models)) {
    assert.equal(byFile[model.file]?.sha256, model.sha256, model.file);
    assert.equal(byFile[model.file]?.bytes, model.bytes, model.file);
  }
});

test('the shared configuration is the one the benchmark recommends', () => {
  const { FINAL, over } = require('./ocr-bench/bench.cjs');
  const { version, models, ...settings } = core.OCR_CONFIG;
  assert.equal(version, 2);
  assert.deepEqual(settings, over(FINAL));
  assert.equal(core.detectorSize(1800, 2400).height, 1280);
  assert.equal(core.cutStrip(image(400, 60), { center: { x: 200, y: 30 }, u: { x: 1, y: 0 }, v: { x: 0, y: 1 }, halfWidth: 190, halfHeight: 20, score: 1 }, core.OCR_CONFIG.rec.padMultiple).padded, 480);
});

test('detector input is byte-identical to the shipped pipeline across sizes, alpha and scaling', () => {
  let n = 0;
  for (const [w, h] of [[1, 1], [9, 1], [13, 17], [65, 47], [200, 90]]) for (const alpha of [0, 1]) {
    const img = image(w, h, alpha);
    for (const size of [{ width: 32, height: 32 }, core.detectorSize(w, h, { ...core.OCR_CONFIG.det, maxSide: 96, minSide: 32 }), { width: 7, height: 5 }]) {
      assert.deepEqual(bytes(core.detectorInput(img, size)), bytes(shipped.detectorInput(img, size)), JSON.stringify({ w, h, alpha, size }));
      n++;
    }
  }
  assert.equal(n, 30);
});

test('detector sizes match the shipped rule', () => {
  for (const [w, h] of [[100, 50], [4000, 3000], [640, 640], [1800, 2400], [300, 2000]]) {
    assert.deepEqual(core.detectorSize(w, h, shipped.DEFAULT_TUNING), shipped.detectorSize(w, h));
  }
});

test('line boxes from a probability map match the shipped DB decode', () => {
  const width = 120, height = 60, map = new Float32Array(width * height);
  const paint = (x0, y0, x1, y1, p, slant = 0) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) map[(y + Math.floor((x - x0) * slant)) * width + x] = p; };
  paint(5, 5, 60, 12, 0.9); paint(70, 6, 110, 13, 0.55); paint(10, 30, 100, 36, 0.8, 0.05); paint(3, 50, 5, 52, 0.95);
  const got = core.linesInMap(map, width, height, shipped.DEFAULT_TUNING), want = shipped.linesInMap(map, width, height);
  assert.equal(got.length, 3);
  assert.deepEqual(JSON.parse(JSON.stringify(got)), JSON.parse(JSON.stringify(want)));
});

test('recogniser strips are byte-identical to the shipped ones, rotated and tall lines included', () => {
  for (let at = 0; at < 8; at++) {
    const img = image(41, 29, at % 2), c = [1, 0.8660254037844387, 0, 0.7071067811865476][at % 4], s = [0, 0.5, 1, 0.7071067811865476][at % 4];
    const hh = at % 2 ? 2.5 : 9, box = { center: { x: 20.25, y: 14.5 }, u: { x: c, y: s }, v: { x: -s, y: c }, halfWidth: at % 2 ? hh / 3 : hh * 3, halfHeight: hh, score: 0.9 };
    const a = core.cutStrip(img, box), b = shipped.cutStrip(img, box);
    for (const key of ['width', 'padded', 'origin', 'along', 'across']) assert.deepEqual(a[key], b[key]);
    assert.deepEqual(bytes(a.data), bytes(b.data), String(at));
  }
});

test('CTC decoding merges repeats, drops blanks and keeps the lowest class on ties', () => {
  const alphabet = ['', 'a', 'b', ' '], rows = [[0.1, 0.8, 0.1, 0], [0.1, 0.7, 0.2, 0], [0.9, 0.05, 0.05, 0], [0.2, 0.4, 0.4, 0], [0, 0, 0, 1], [0.1, 0.1, 0.8, 0]];
  const got = core.ctcDecode(new Float32Array(rows.flat()), rows.length, 4, alphabet);
  assert.equal(got.map(e => e.char).join(''), 'aa b');
  assert.deepEqual(got, shipped.ctcDecode(new Float32Array(rows.flat()), rows.length, 4, alphabet));
});

test('reading order matches the shipped row grouping on random layouts', async () => {
  let seed = 7;
  const rand = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let k = 0; k < 200; k++) {
    const lines = Array.from({ length: 1 + Math.floor(rand() * 12) }, (_, i) => ({ text: 'w' + i, x: rand(), y: rand() * 0.9, height: 0.01 + rand() * 0.08, width: 0.2 }));
    assert.equal(core.readingOrder(lines), await shippedOrder(lines), JSON.stringify(lines));
  }
});

test('the CTC alphabet read from the bundled model matches the dictionary-text form', () => {
  const model = new Uint8Array(fs.readFileSync(path.join(root, 'src/helpers/text-ocr/models', core.OCR_CONFIG.models.rec.file)));
  const alphabet = core.ctcAlphabet(model);
  assert.equal(alphabet[0], '');
  assert.equal(alphabet[alphabet.length - 1], ' ');
  assert.ok(alphabet.includes('½') || alphabet.includes('a'));
  assert.deepEqual(core.alphabetFromKeys(alphabet.slice(1, -1).join('\n')), alphabet);
});

test('contrast stretch maps the 0.5/99.5 percentiles to black and white and leaves full-range pictures alone', () => {
  const w = 100, h = 10, data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) { const v = 80 + (p % 100); data.set([v, v, v, 255], p * 4); }
  const out = core.stretchContrast({ width: w, height: h, data });
  assert.equal(Math.min(...out.data.filter((_, i) => i % 4 === 0)), 0);
  assert.equal(Math.max(...out.data.filter((_, i) => i % 4 === 0)), 255);
  const full = { width: 256, height: 1, data: new Uint8Array(256 * 4).map((_, i) => i % 4 === 3 ? 255 : i >> 2) };
  assert.equal(core.stretchContrast(full), full);
});

// A fake runtime: the detector marks two text rows; each recogniser emits a fixed string.
function fakeRuntime(calls) {
  const encode = (alphabet, text, steps) => {
    const out = new Float32Array(steps * alphabet.length);
    for (let t = 0; t < steps; t++) {
      const k = Math.floor(t / 2), ch = t % 2 === 0 && k < text.length ? alphabet.indexOf(text[k]) : 0;
      out[t * alphabet.length + Math.max(0, ch)] = 1;
    }
    return out;
  };
  const alphabets = { rec: ['', ...'abcdefghijklmnopqrstuvwxyz0123456789/.', ' '], recMulti: ['', ...'abcdefghijklmnopqrstuvwxyz0123456789/.卵牛乳', ' '] };
  const run = async (model, input, dims) => {
    calls.push({ model, dims });
    if (model === 'det') {
      const [, , h, w] = dims, map = new Float32Array(h * w);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((y >= 20 && y < 30 && x >= 20 && x < 300) || (y >= 60 && y < 70 && x >= 40 && x < 200)) map[y * w + x] = 0.9;
      return { data: map, dims: [1, 1, h, w] };
    }
    const [n, , , width] = dims, steps = width / 8, alphabet = model === 'rec' ? alphabets.rec : alphabets.recMulti;
    const texts = model === 'rec' ? ['first line', 'milk 2'] : ['first line', '牛乳 2'];
    const data = new Float32Array(n * steps * alphabet.length);
    // The wider strip is the first row.
    for (let i = 0; i < n; i++) data.set(encode(alphabet, n === 2 ? texts[1 - i] : (input.length / 3 / 48 > 1500 / 2 ? texts[0] : texts[calls.filter(c => c.model === model).length % 2 ? 0 : 1]), steps), i * steps * alphabet.length);
    return { data, dims: [n, steps, alphabet.length] };
  };
  return { run, alphabets };
}

test('a whole read through a fake runtime orders rows and lets Japanese readings win', async () => {
  const calls = [], { run, alphabets } = fakeRuntime(calls);
  const img = { width: 640, height: 200, data: new Uint8Array(640 * 200 * 4).fill(255) };
  const result = await core.readText(img, run, alphabets, { config: core.withConfig({ rec: { batch: 2 } }) });
  assert.equal(result.timing.boxes, 2);
  assert.equal(result.timing.recCalls, 2);
  assert.deepEqual(calls.map(c => c.model), ['det', 'rec', 'recMulti']);
  assert.equal(result.text, 'first line\n牛乳 2');
  const english = await core.readText(img, run, alphabets, { config: core.withConfig({ rec: { batch: 2 } }), language: 'en' });
  assert.equal(english.text, 'first line\nmilk 2');
  for (const line of result.lines) for (const key of ['x', 'y', 'width', 'height']) assert.ok(line[key] >= 0 && line[key] <= 1);
});

test('a stop request cancels a read', async () => {
  const { run, alphabets } = fakeRuntime([]);
  const img = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) };
  await assert.rejects(core.readText(img, run, alphabets, { shouldStop: () => true }), { name: 'AbortError' });
});

test('the contrast stretch read through its tone map gives the same tensors as the stretched copy, without the copy', () => {
  const bytes = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
  for (const [w, h, alpha] of [[37, 23, 255], [64, 48, 0], [90, 31, -1]]) {
    const data = new Uint8Array(w * h * 4);
    let seed = w * 31 + h;
    for (let p = 0; p < w * h; p++) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const v = 70 + (seed >>> 24) % 110;
      data.set([v, v + (p % 7), v - (p % 5), alpha < 0 ? [0, 90, 200, 255][p % 4] : alpha || 255], p * 4);
    }
    const image = { width: w, height: h, data }, map = core.contrastMap(image);
    assert.ok(map, 'the picture needs a stretch');
    const copy = core.stretchContrast(image), mapped = { ...image, map }, size = core.detectorSize(w, h);
    assert.deepEqual(bytes(core.detectorInput(mapped, size)), bytes(core.detectorInput(copy, size)));
    const box = { center: { x: w / 2, y: h / 2 }, u: { x: 0.96, y: 0.28 }, v: { x: -0.28, y: 0.96 }, halfWidth: w / 3, halfHeight: 4.5, score: 0.9 };
    assert.deepEqual(bytes(core.cutStrip(mapped, box, 160).data), bytes(core.cutStrip(copy, box, 160).data));
  }
});

test('recogniser alphabets load only when a line needs them, and every tensor is released before the next group', async () => {
  const calls = [], { run, alphabets } = fakeRuntime(calls), loads = [], live = new Set(), events = [];
  let empty = true;
  const lazy = { rec: async () => { loads.push('rec'); return alphabets.rec; }, recMulti: async () => { loads.push('recMulti'); return alphabets.recMulti; } };
  const tracked = async (model, input, dims) => {
    assert.ok([...live].every(data => data === input), 'only the current input is still held');
    live.add(input); events.push('run:' + model);
    const out = empty ? { data: new Float32Array(dims[2] * dims[3]), dims: [1, 1, dims[2], dims[3]] } : await run(model, input, dims);
    live.add(out.data); return out;
  };
  const release = data => { assert.ok(live.delete(data), 'released once, and only what the read was given or made'); events.push('release'); };
  const blank = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(255) };
  assert.equal((await core.readText(blank, tracked, lazy, { release })).text, '');
  assert.deepEqual(loads, []);
  empty = false;
  events.length = 0;
  const img = { width: 640, height: 200, data: new Uint8Array(640 * 200 * 4).fill(255) };
  const result = await core.readText(img, tracked, lazy, { release });
  assert.equal(result.lines.length, 2);
  assert.match(result.text, /牛乳 2/);
  assert.deepEqual(loads, ['rec', 'recMulti']);
  assert.equal(live.size, 0);
  // One group at a time: both recognisers read a strip before the next strip is sampled.
  assert.deepEqual(events.filter(e => e.startsWith('run:')), ['run:det', 'run:rec', 'run:recMulti', 'run:rec', 'run:recMulti']);
  loads.length = 0;
  assert.doesNotMatch((await core.readText(img, tracked, lazy, { release, language: 'en' })).text, /牛乳/);
  assert.deepEqual(loads, ['rec']);
});
