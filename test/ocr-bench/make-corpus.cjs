// Regenerates test/ocr-bench/corpus/: <id>.png or .jpg drawn by render.swift and
// <id>.txt, the ground truth beside it. macOS only (Core Text fonts).
'use strict';
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');
const { cases, REAL, truth } = require('./corpus.cjs');
const here = __dirname, root = path.resolve(here, '../..'), out = path.join(here, 'corpus');
const bin = path.join(root, 'test-results/ocr-bench/bin');

function swift(name) {
  const exe = path.join(bin, name), source = path.join(here, name + '.swift');
  if (!fs.existsSync(exe) || fs.statSync(exe).mtimeMs < fs.statSync(source).mtimeMs) {
    fs.mkdirSync(bin, { recursive: true });
    cp.execFileSync('swiftc', ['-O', '-target', 'arm64-apple-macos13.0', '-o', exe, source], { windowsHide: true, stdio: 'inherit' });
  }
  return exe;
}
module.exports = { swift };

if (require.main === module) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  cp.execFileSync(swift('render'), [out], { windowsHide: true, input: JSON.stringify(cases), stdio: ['pipe', 'inherit', 'inherit'] });
  for (const c of cases) fs.writeFileSync(path.join(out, c.id + '.txt'), truth(c).join('\n') + '\n');
  for (const c of REAL) {
    fs.copyFileSync(path.resolve(here, c.source), path.join(out, c.id + '.png'));
    fs.writeFileSync(path.join(out, c.id + '.txt'), c.lines.join('\n') + '\n');
  }
  const meta = [...cases, ...REAL].map(c => ({ id: c.id, kind: c.kind, script: c.script }));
  fs.writeFileSync(path.join(out, 'cases.json'), JSON.stringify(meta, null, 1) + '\n');
  console.log(`${meta.length} cases in ${path.relative(root, out)}`);
}
