// Paper follows the theme: a drawing on white paper, an ink-only drawing and an old-style preview, shown in light and dark.
// Hidden window; samples the real pixels of the editor (and of the print page in a dark OS). Run: electron test/hidden-runner.cjs ink-theme-app
const { app, nativeTheme, BrowserWindow } = require('electron');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), vm = require('node:vm');
const { buildSync } = require('esbuild');
const format = require('../src/archive/notepad-format.cjs');
const graphics = require('../src/shared/graphics-pane.js');
const palette = require('../src/shared/palette.cjs');
const { decodeAny } = require('./nm-test-helpers.cjs');

const root = path.resolve('test-results', 'ink-theme-' + Date.now());
fs.mkdirSync(root, { recursive: true });
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const shots = process.env.NOTEMIND_INK_SHOTS || 'C:\\Users\\S\\AppData\\Local\\Temp\\claude\\s\\073257852021\\scratchpad\\ink-shots';
fs.mkdirSync(shots, { recursive: true });

const bundled = file => {
  const built = buildSync({ entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', write: false, external: ['react'], alias: { '@notemind/core': path.resolve('src/tablet/core.js') } }), module = { exports: {} };
  vm.runInNewContext(built.outputFiles[0].text, { module, exports: module.exports, require });
  return module.exports;
};
const { snapshotDrawing, svgDrawing } = bundled('src/tablet/renderer/drawingSnapshot.ts');

// (a) white paper: black, blue, red, amber and a yellow highlighter's stored (pre-mixed) tint; (b) the same black ink without paper; (c) a preview written before previews had a dark look.
// The fifth is a real highlighter's stored tint (amber at 0.38 over white); the sixth a pale pink PEN colour, which is not a highlight.
const inks = ['#000000', '#2D7DD2', '#F2542D', '#F5B700', '#fbe49e', '#ffd0e0'];
const strokes = inks.map((colorHex, index) => ({ colorHex, width: 14, points: [{ x: .1, y: .1 + index * .1 }, { x: .6, y: .1 + index * .1 }] }));
const paper = { kind: 'blank', spacing: 'medium', colour: 'white' };
const sheetA = { name: 'Paper drawing', aspect: 2, strokes, paper };
const svgA = svgDrawing(snapshotDrawing(sheetA));
const sheetB = { name: 'Ink only', aspect: 2, strokes: [strokes[0]], paper };
const svgB = svgDrawing(snapshotDrawing(sheetB), false);
const svgC = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><g transform="translate(0 0) scale(1 1)"><rect x="0" y="0" width="1000" height="500" fill="#ffffff"/></g><path d="M100 250 L600 250" fill="none" stroke="#000000" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// (d) an old preview on DARK paper and (e) an old ink-only preview with light strokes: neither may be inverted in a dark theme.
const svgD = svgC.replace('fill="#ffffff"', 'fill="#1e2025"').replace('stroke="#000000"', 'stroke="#f2f2f7"');
const svgE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 500"><path d="M100 250 L600 250" fill="none" stroke="#f2f2f7" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const names = { a: 'assets/paper.svg', b: 'assets/inkonly.svg', c: 'assets/old.svg', d: 'assets/old-dark.svg', e: 'assets/old-light-ink.svg' };
const b64 = text => Buffer.from(text).toString('base64');
const noteFile = path.join(root, 'Theme.nm');
const text = `![Paper](${names.a})\n\n![Ink only](${names.b})\n\n![Old preview](${names.c})\n\n![Old dark paper](${names.d})\n\n![Old light ink](${names.e})\n`;
const note = {
  id: 'ink-theme-fixture', text,
  assets: {
    [names.a]: b64(svgA), [names.a + '.json']: graphics.encodeBase64({ ...sheetA, backdrop: null }),
    [names.b]: b64(svgB), [names.b + '.json']: graphics.encodeBase64({ ...sheetB, backdrop: null }),
    [names.c]: b64(svgC), [names.d]: b64(svgD), [names.e]: b64(svgE),
  },
  meta: { graphicsPanes: { [names.a]: { version: 1 }, [names.b]: { version: 1, inkOnly: true }, [names.c]: { version: 1 }, [names.d]: { version: 1 }, [names.e]: { version: 1, inkOnly: true } }, imageWidths: { [names.a]: 600, [names.b]: 600, [names.c]: 600, [names.d]: 600, [names.e]: 600 } },
};
fs.writeFileSync(noteFile, format.encode(note));
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const originalSha = sha(noteFile);

const report = { root, shots, checks: [], files: [] };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const hex = ([r, g, b]) => '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
const near = (a, b, tolerance) => a.every((v, i) => Math.abs(v - b[i]) <= tolerance);
const parse = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
let started = false;

app.on('browser-window-created', (_, window) => {
  if (started) return;
  started = true;
  window.webContents.setBackgroundThrottling(false);
  window.webContents.once('did-finish-load', async () => {
    const JS = (fn, ...args) => window.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(arg => JSON.stringify(arg)).join(', ') + ')');
    const check = (passed, name) => { if (!passed) throw Error(name); report.checks.push(name); };
    const until = async (name, read, timeout = 15000) => {
      const deadline = Date.now() + timeout;
      do { const value = await read(); if (value) return value; await pause(80); } while (Date.now() < deadline);
      throw Error('Timed out waiting for ' + name);
    };
    const theme = async mode => {
      nativeTheme.themeSource = mode;
      await until('the ' + mode + ' scheme', () => JS(mode => matchMedia('(prefers-color-scheme: dark)').matches === (mode === 'dark'), mode));
      await pause(900);
    };
    // The pixels of an element, sampled at fractions of its box (CSS pixels scaled to the capture).
    const sample = async (selector, index, spots, label) => {
      const rect = await JS((selector, index) => {
        const node = document.querySelectorAll(selector)[index];
        node.scrollIntoView({ block: 'center' });
        const r = node.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height, inner: innerWidth };
      }, selector, index);
      await pause(250);
      window.webContents.invalidate();await window.webContents.capturePage();await pause(350);
      const image = await window.webContents.capturePage(), size = image.getSize(), bitmap = image.toBitmap(), scale = size.width / rect.inner;
      fs.writeFileSync(path.join(shots, label + '.png'), image.toPNG());
      report.files.push(path.join(shots, label + '.png'));
      return spots.map(([fx, fy]) => {
        const px = Math.round((rect.x + rect.width * fx) * scale), py = Math.round((rect.y + rect.height * fy) * scale), at = (py * size.width + px) * 4;
        return [bitmap[at + 2], bitmap[at + 1], bitmap[at]];
      });
    };
    const img = '#rich .graphics-pane>img';
    const paperSpot = [.9, .92];
    const strokeSpots = inks.map((_, index) => [.35, .1 + index * .1]);
    const strokeSpot = [.35, .1];
    try {
      window.setContentSize(1300, 1700);
      await pause(500);
      await theme('light');
      await JS(file => window.dispatchEvent(new CustomEvent('notemind-open-path', { detail: file })), noteFile);
      await until('the Notepad to open', () => JS(file => doc.path === file, noteFile));
      await until('five previews', () => JS(selector => { const list = [...document.querySelectorAll(selector)]; return list.length === 5 && list.every(i => i.complete && i.naturalWidth > 0 && /^blob:/.test(i.src)); }, img), 20000);
      await JS(() => document.fonts?.ready);

      // ---- light: white paper, the authored colours
      report.debug = await JS(() => ({ path: doc.path, tabs: tabs.map(x => [x.doc.title, x.doc.path]), rich: document.querySelector('#rich').innerHTML.slice(0, 300), w: innerWidth, h: innerHeight, paneHidden: document.querySelector('#pane')?.hidden }));
      let [paperPx, ...inkPx] = await sample(img, 0, [paperSpot, ...strokeSpots], 'light-1-paper-drawing');
      check(near(paperPx, [255, 255, 255], 2), 'light: white paper stays white ' + hex(paperPx));
      inks.forEach((ink, i) => check(near(inkPx[i], parse(ink.toLowerCase()), 6), 'light: stroke ' + ink + ' keeps its colour ' + hex(inkPx[i])));
      let [onlyPaper, onlyInk] = await sample(img, 1, [paperSpot, strokeSpot], 'light-2-ink-only');
      check(near(onlyInk, [0, 0, 0], 6), 'light: the ink-only drawing keeps its black ' + hex(onlyInk));
      let [oldPaper, oldInk] = await sample(img, 2, [paperSpot, [.35, .5]], 'light-3-old-preview');
      check(near(oldPaper, [255, 255, 255], 2) && near(oldInk, [0, 0, 0], 6), 'light: the old preview is untouched ' + hex(oldPaper) + ' ' + hex(oldInk));

      let [darkOldPaper, darkOldInk] = await sample(img, 3, [paperSpot, [.35, .5]], 'light-4-old-dark-paper'), [lightInkPage, lightInk] = await sample(img, 4, [paperSpot, [.35, .5]], 'light-5-old-light-ink');
      check(near(darkOldPaper, parse('#1e2025'), 3) && near(darkOldInk, parse('#f2f2f7'), 6), 'light: an old dark-paper preview is as written ' + hex(darkOldPaper) + ' ' + hex(darkOldInk));
      check(near(lightInk, parse('#f2f2f7'), 6), 'light: an old ink-only preview with light strokes is as written ' + hex(lightInk));

      // ---- dark: the paper follows the theme, ink is adapted
      await theme('dark');
      await pause(800);
      const darkPaper = parse('#1e2025');
      [paperPx, ...inkPx] = await sample(img, 0, [paperSpot, ...strokeSpots], 'dark-1-paper-drawing');
      check(near(paperPx, darkPaper, 3), 'dark: white paper shows as the dark paper ' + hex(paperPx));
      inks.forEach((ink, i) => {
        const expected = palette.displayInk(ink, '#ffffff', '#1e2025');
        check(near(inkPx[i], parse(expected), 6), 'dark: stroke ' + ink + ' shows as ' + expected + ' (got ' + hex(inkPx[i]) + ')');
        if (i === 5) check(!near(inkPx[i], parse(palette.mixToward('#ffd0e0', '#1e2025')), 8) && palette.contrast(hex(inkPx[i]), hex(paperPx)) >= 3 && near(inkPx[i], parse(palette.adapt(ink, '#1e2025')), 6), 'dark: the pale pink pen is adapted, not re-mixed dim ' + hex(inkPx[i]));
        else if (i < 4) check(palette.contrast(hex(inkPx[i]), hex(paperPx)) >= 3, 'dark: stroke ' + ink + ' has contrast >= 3 (' + palette.contrast(hex(inkPx[i]), hex(paperPx)).toFixed(2) + ')');
        else check(palette.contrast(hex(inkPx[i]), hex(paperPx)) > 1.15 && !near(inkPx[i], [255, 255, 255], 40), 'dark: the highlighter band is visible and not pale ' + hex(inkPx[i]));
      });
      [onlyPaper, onlyInk] = await sample(img, 1, [paperSpot, strokeSpot], 'dark-2-ink-only');
      check(palette.luminance(hex(onlyPaper)) < .06, 'dark: the ink-only drawing sits on the dark page ' + hex(onlyPaper));
      check(palette.contrast(hex(onlyInk), hex(onlyPaper)) >= 3 && near(onlyInk, parse('#f2f2f7'), 6), 'dark: the ink-only black reads on the page ' + hex(onlyInk));
      [oldPaper, oldInk] = await sample(img, 2, [paperSpot, [.35, .5]], 'dark-3-old-preview');
      check(palette.luminance(hex(oldPaper)) < .06, 'dark: an old preview shows a dark paper ' + hex(oldPaper));
      check(palette.contrast(hex(oldInk), hex(oldPaper)) >= 3, 'dark: an old preview stroke reads ' + hex(oldInk));
      [darkOldPaper, darkOldInk] = await sample(img, 3, [paperSpot, [.35, .5]], 'dark-3b-old-dark-paper');
      [lightInkPage, lightInk] = await sample(img, 4, [paperSpot, [.35, .5]], 'dark-3c-old-light-ink');
      check(near(darkOldPaper, parse('#1e2025'), 3) && near(darkOldInk, parse('#f2f2f7'), 6), 'dark: an old preview on dark paper is NOT inverted ' + hex(darkOldPaper) + ' ' + hex(darkOldInk));
      check(near(lightInk, parse('#f2f2f7'), 6) && palette.luminance(hex(lightInkPage)) < .06, 'dark: an old ink-only preview with light strokes is NOT inverted ' + hex(lightInk));
      check(await JS(selector => [...document.querySelectorAll(selector)].map(i => i.hasAttribute('data-legacy-light')).join() === 'false,false,true,false,false', img), 'only the old preview is recoloured by the stylesheet');

      // ---- the open drawing (live pane) follows the theme and switches while open
      await JS(() => document.querySelector('#rich .graphics-pane [data-edit-graphics]')?.click());
      await until('the drawing pane', () => JS(() => !!document.querySelector('#pane [data-tablet=surface]')));
      await pause(900);
      // The open sheet is fitted in the pane; scan its box for the ink colours it should show.
      const live = async label => {
        const bg = await JS(() => getComputedStyle(document.querySelector('#pane [data-tablet=surface]')).backgroundColor);
        const rect = await JS(() => { const r = document.querySelector('#pane [data-tablet=surface]').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height, inner: innerWidth }; });
        window.webContents.invalidate(); await window.webContents.capturePage(); await pause(350);
        const image = await window.webContents.capturePage(), size = image.getSize(), bitmap = image.toBitmap(), scale = size.width / rect.inner;
        fs.writeFileSync(path.join(shots, label + '.png'), image.toPNG()); report.files.push(path.join(shots, label + '.png'));
        const seen = new Map();
        for (let py = Math.floor(rect.y * scale); py < Math.min(size.height, Math.ceil((rect.y + rect.height) * scale)); py += 2) for (let px = Math.floor(Math.max(0, rect.x) * scale); px < Math.min(size.width, Math.ceil((rect.x + rect.width) * scale)); px += 2) { const at = (py * size.width + px) * 4, key = hex([bitmap[at + 2], bitmap[at + 1], bitmap[at]]); seen.set(key, (seen.get(key) || 0) + 1); }
        const has = colour => [...seen.keys()].some(key => near(parse(key), parse(colour), 4));
        const corner = (() => { const px = Math.round((rect.x + rect.width * .5) * scale), py = Math.round((rect.y + 6) * scale), at = (py * size.width + px) * 4; return [bitmap[at + 2], bitmap[at + 1], bitmap[at]]; })();
        return { bg, has, corner };
      };
      let liveDark = await live('dark-4-live-pane');
      check(liveDark.bg === 'rgb(30, 32, 37)' && near(liveDark.corner, darkPaper, 3), 'dark: the open sheet is on dark paper ' + hex(liveDark.corner));
      check(liveDark.has('#f2f2f7') && liveDark.has('#6da9f0') && liveDark.has('#ff8a6e') && liveDark.has('#f5c542'), 'dark: the open sheet shows the adapted inks');
      check(!liveDark.has('#000000') && !liveDark.has('#2d7dd2'), 'dark: no original dark ink left on the dark sheet');
      await theme('light');
      await pause(900);
      const liveLight = await live('light-4-live-pane');
      check(liveLight.bg === 'rgb(255, 255, 255)' && near(liveLight.corner, [255, 255, 255], 2) && liveLight.has('#000000') && liveLight.has('#2d7dd2') && liveLight.has('#f5b700'), 'switching the OS theme while the sheet is open repaints it: white paper, original inks');
      await theme('dark');
      await pause(900);
      liveDark = await live('dark-5-live-pane-switched-back');
      check(near(liveDark.corner, darkPaper, 3) && liveDark.has('#f2f2f7'), 'switching back to dark repaints the open sheet ' + hex(liveDark.corner));

      // ---- stored data never changes
      check(sha(noteFile) === originalSha, 'the .nm file is byte for byte unchanged');
      const after = await decodeAny(fs.readFileSync(noteFile)), sheet = graphics.decodeBase64(after.assets[names.a + '.json']);
      check(JSON.stringify(sheet.strokes.map(s => s.colorHex)) === JSON.stringify(inks) && sheet.paper.colour === 'white', 'stroke colours (letter case kept) and the authored paper are as written');

      // ---- print and PDF stay light in a dark OS
      const { printHtml } = require('../src/main/documents.cjs');
      const html = printHtml({ text, assets: note.assets, meta: note.meta }, { preview: true, imageUrl: (name, data, type) => 'data:' + (type || 'image/svg+xml') + ';base64,' + data });
      const printer = new BrowserWindow({ show: false, width: 1000, height: 1400, webPreferences: { sandbox: true, contextIsolation: true } });
      await printer.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      await pause(700);
      printer.webContents.debugger.attach('1.3');
      await printer.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { media: 'print' });
      await pause(300);
      const rect = await printer.webContents.executeJavaScript('(()=>{const r=document.querySelector("img").getBoundingClientRect();return{x:r.left,y:r.top,width:r.width,height:r.height,inner:innerWidth}})()');
      const shot = await printer.webContents.capturePage(), bitmap = shot.toBitmap(), size = shot.getSize();
      fs.writeFileSync(path.join(shots, 'dark-6-print-page-in-dark-os.png'), shot.toPNG());
      report.files.push(path.join(shots, 'dark-6-print-page-in-dark-os.png'));
      const ratio = size.width / rect.inner, at = (fx, fy) => { const px = Math.round((rect.x + rect.width * fx) * ratio), py = Math.round((rect.y + rect.height * fy) * ratio), i = (py * size.width + px) * 4; return [bitmap[i + 2], bitmap[i + 1], bitmap[i]]; };
      check(near(at(...paperSpot), [255, 255, 255], 2) && near(at(.35, .1), [0, 0, 0], 8), 'print page in a dark OS: light paper ' + hex(at(...paperSpot)) + ', original black ink ' + hex(at(.35, .1)));
      const pdf = await printer.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
      check(pdf.length > 1500 && pdf.subarray(0, 4).toString() === '%PDF', 'print to PDF renders in a dark OS (' + pdf.length + ' bytes)');
      fs.writeFileSync(path.join(shots, 'print-in-dark-os.pdf'), pdf);
      report.files.push(path.join(shots, 'print-in-dark-os.pdf'));
      printer.destroy();
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      report.state = await JS(() => [...document.querySelectorAll('#rich img')].map(i => ({ src: i.src.slice(0, 40), complete: i.complete, w: i.naturalWidth, parent: i.parentElement.className }))).catch(() => null);
      fs.writeFileSync(path.join(shots, 'failed.png'), (await window.webContents.capturePage()).toPNG());
    }
    fs.writeFileSync('test-results/ink-theme-app.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 110000).unref();
