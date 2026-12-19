// The browser worker bundles under src/generated/ (drawing, camera, overview thumbnail). They are build output, ignored
// by Git, so a fresh checkout has none: without drawing-worker.js the app cannot open a drawing in the pane. The build
// (build-tablet.cjs), `npm start` and the hidden app checks all make them here, writing a file only when it changes.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const WORKERS = [['drawing', 'ink'], ['camera', 'camera'], ['overview-thumbnail', 'ink']];

function buildWorkers() {
  const written = [];
  for (const [name, folder] of WORKERS) {
    const outfile = path.join(root, 'src/generated', name + '-worker.js');
    const built = esbuild.buildSync({entryPoints: [path.join(root, 'src', folder, name + '-worker.ts')], bundle: true, platform: 'browser', format: 'iife', outfile, write: false, alias: {'@notemind/core': path.join(root, 'src/tablet/core.js')}, minify: true});
    const text = built.outputFiles[0].contents;
    let current = null;
    try { current = fs.readFileSync(outfile); } catch { /* not built yet */ }
    if (current && Buffer.compare(current, text) === 0) continue;
    fs.mkdirSync(path.dirname(outfile), {recursive: true});
    fs.writeFileSync(outfile + '.tmp', text);
    fs.renameSync(outfile + '.tmp', outfile);
    written.push(outfile);
  }
  return written;
}

module.exports = {buildWorkers, WORKERS};
if (require.main === module) buildWorkers();
