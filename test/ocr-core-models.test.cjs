// The shared OCR core with the real PP-OCRv5 models: a few corpus pictures read
// through onnxruntime-node and onnxruntime-web give the committed version-2
// texts (test/ocr-bench/expected-v2.json), the same on both runtimes. Every
// app's runtime must reproduce these texts; see docs/history/ocr-bench-2026-11-29.md.
const { test } = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), url = require('node:url');
const { transformSync } = require('esbuild');

const root = path.resolve(__dirname, '..'), folder = path.join(root, 'src/helpers/text-ocr');
const load = file => {
  const code = transformSync(fs.readFileSync(path.join(root, file), 'utf8'), { loader: 'ts', format: 'cjs', target: 'es2022' }).code;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return module.exports;
};
const core = load('src/ocr/ppocr-core.ts'), { decodePng } = load('src/ocr/png.ts');
const expected = JSON.parse(fs.readFileSync(path.join(root, 'test/ocr-bench/expected-v2.json'), 'utf8')).texts;
const CASES = ['en-print-note', 'recipe-hand-bradley', 'ja-print-recipe', 'mixed-en-ja'];

async function reader(ort, options) {
  const bytes = name => new Uint8Array(fs.readFileSync(path.join(folder, 'models', core.OCR_CONFIG.models[name].file)));
  const sessions = {};
  for (const name of ['det', 'rec', 'recMulti']) sessions[name] = await ort.InferenceSession.create(bytes(name), options);
  const run = async (name, data, dims) => {
    const s = sessions[name], out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', data, dims) });
    const t = out[s.outputNames[0]];
    return { data: t.data, dims: t.dims };
  };
  const alphabets = { rec: core.ctcAlphabet(bytes('rec')), recMulti: core.ctcAlphabet(bytes('recMulti')) };
  return file => core.readText(decodePng(new Uint8Array(fs.readFileSync(file))), run, alphabets);
}

test('real models: corpus pictures give the committed version-2 texts on onnxruntime-node and -web', { timeout: 240000 }, async () => {
  const native = await reader(require('onnxruntime-node'), { executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1, graphOptimizationLevel: 'all' });
  const web = require('onnxruntime-web');
  web.env.wasm.numThreads = 1;
  const base = url.pathToFileURL(path.join(folder, 'ort') + path.sep);
  web.env.wasm.wasmPaths = { mjs: new URL('ort-wasm-simd-threaded.mjs', base).href, wasm: new URL('ort-wasm-simd-threaded.wasm', base).href };
  const wasm = await reader(web, { graphOptimizationLevel: 'all' });
  for (const id of CASES) {
    const file = path.join(root, 'test/ocr-bench/corpus', id + '.png');
    const a = await native(file), b = await wasm(file);
    assert.equal(a.text, expected[id], `${id} on onnxruntime-node`);
    assert.equal(b.text, a.text, `${id}: onnxruntime-web differs from -node`);
  }
});
