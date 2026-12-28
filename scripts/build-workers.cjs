// The browser bundles under src/generated/ that Git ignores (drawing, camera, overview thumbnail, PDF pages, PDF ink and the footer's
// counts). A fresh checkout has none: without them the app cannot open a drawing or a PDF in the pane. The build
// (build-tablet.cjs), `npm start` and the hidden app checks all make them here, writing a file only when it changes.
const esbuild = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const WORKERS = [
  ['drawing-worker', 'ink/drawing-worker.ts'], ['camera-worker', 'camera/camera-worker.ts'], ['overview-thumbnail-worker', 'ink/overview-thumbnail-worker.ts'],
  // The same three as in build-documents.cjs.
  ['pdf-reference-worker', 'pdf/pdf-reference-worker-entry.js'], ['pdf-ink-browser', 'pdf/pdf-ink-codec.cjs', 'NoteMindPDFInkCodec'],
  ['notes-footer-markdown', 'shared/footer-markdown.cjs', 'NoteMindFooterMarkdown'],
];

function buildWorkers() {
  const written = [];
  for (const [name, entry, globalName] of WORKERS) {
    const outfile = path.join(root, 'src/generated', name + '.js');
    const built = esbuild.buildSync({entryPoints: [path.join(root, 'src', entry)], bundle: true, platform: 'browser', format: 'iife', globalName, logLevel: 'error', outfile, write: false, alias: {'@notemind/core': path.join(root, 'src/tablet/core.js')}, minify: true});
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
