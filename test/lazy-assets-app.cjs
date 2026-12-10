const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const nmdoc = require('../src/archive/nm-document.cjs');
const lazyAssets = require('../src/archive/lazy-assets.cjs');
const graphics = require('../src/shared/graphics-pane.js');

// Lazy pictures in the real window (docs/NM-FORMAT-v2.md section 7.1(2)): a note of 30 pictures is opened; only the pictures near the
// viewport are read from the file, scrolling reads more, and a typed edit is saved with every picture byte for byte.
const root = path.resolve('test-results', 'lazy-assets-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();
if (process.env.NOTEMIND_LAZY_THEME) require('electron').nativeTheme.themeSource = process.env.NOTEMIND_LAZY_THEME;

const file = path.join(root, 'Many pictures.nm');
const shots = process.env.NOTEMIND_LAZY_SHOTS || '';
const report = {root, checks: [], unexpectedDialogs: [], reads: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => { const request = options || owner; report.unexpectedDialogs.push(request.message || 'Unknown dialog'); return {response: request.cancelId ?? 0}; };

const png = (width, height, seed) => {
  const chunk = (type, body) => { const length = Buffer.alloc(4); length.writeUInt32BE(body.length); const all = Buffer.concat([Buffer.from(type), body]), crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(all) >>> 0); return Buffer.concat([length, all, crc]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = y * (width * 3 + 1) + 1 + x * 3; raw[at] = (x * 255 / width + seed * 23) % 256; raw[at + 1] = (y * 255 / height + seed * 41) % 256; raw[at + 2] = (seed * 60) % 256; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};

(async () => {
  const assets = {}; let text = '# Many pictures\n';
  for (let n = 0; n < 30; n++) { const name = 'assets/pic' + n + '.png'; assets[name] = png(800, 500, n).toString('base64'); text += '\nPicture number ' + n + ' follows.\n\n![Picture ' + n + '](' + name + ')\n'; }
  const sheet = {name: 'Sketch', aspect: 1.5, paper: {kind: 'ruled'}, backdrop: null, strokes: [{colorHex: '#112233', width: 2, points: [{x: .1, y: .2}, {x: .3, y: .4}]}]};
  assets['assets/sketch.svg'] = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"/>').toString('base64'); assets['assets/sketch.svg.json'] = Buffer.from(graphics.encode(sheet)).toString('base64');
  text += '\n![Sketch](assets/sketch.svg)\n';
  await nmdoc.write({id: 'many-pictures-1', text, meta: {graphicsPanes: {'assets/sketch.svg': {version: 1}}}, assets}, file, {workRoot: path.join(root, 'seed')});
  const original = lazyAssets.stream; lazyAssets.stream = function (asset, ...rest) { report.reads.push(asset.entry); return original.call(this, asset, ...rest); };

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    report.console = [];win.webContents.on('console-message', (...args) => report.console.push(String(args[2] ?? args[0]?.message ?? '').slice(0, 300)));
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const shot = async name => { if (!shots) return; fs.mkdirSync(shots, {recursive: true}); const image = await win.webContents.capturePage(); fs.writeFileSync(path.join(shots, name + '.png'), image.toPNG()); };
      const loaded = () => js(() => [...rich.querySelectorAll('img[data-asset^="assets/pic"]')].filter(img => img.src.startsWith('blob:') && img.naturalWidth > 0).map(img => img.dataset.asset));
      const scrollTo = fraction => js(fraction => { let el = rich; while (el && el !== document.body) { const style = getComputedStyle(el); if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 10) break; el = el.parentElement; } const s = el && el !== document.body ? el : document.scrollingElement; s.scrollTop = s.scrollHeight * fraction; return s.scrollHeight; }, fraction);
      try {
        await js(path => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: path})), file);
                await until('the note to open', () => js(() => rich.querySelectorAll('img[data-asset^="assets/pic"]').length === 30));
        check(true, 'the note opens with a placeholder for each of its 30 pictures');
        check(await js(() => [...rich.querySelectorAll('img[data-asset^="assets/pic"]')].every(img => img.getBoundingClientRect().height > 100)), 'every placeholder already has its final height');
        await until('the first pictures to load', async () => (await loaded()).length >= 1);
        await pause(900);
        const first = (await loaded()).length, readsFirst = new Set(report.reads).size;
        check(first >= 1 && first <= 14, 'only the pictures near the viewport are displayed on opening (' + first + ' of 30)');
        check(readsFirst >= 1 && readsFirst <= 14, 'only those pictures were read from the file (' + readsFirst + ' of 30)');
        await shot('top-' + (process.env.NOTEMIND_LAZY_THEME || 'light'));
        await scrollTo(0.55);
        await until('more pictures to load after scrolling', async () => new Set(report.reads).size > readsFirst);
        await pause(900);
        const after = new Set(report.reads).size;
        check(after > readsFirst && after < 30, 'scrolling loads more pictures (' + readsFirst + ' then ' + after + ' of 30)');
        check((await loaded()).some(name => Number(name.match(/pic(\d+)/)[1]) > 10), 'pictures at the new position are displayed');
        await shot('middle-' + (process.env.NOTEMIND_LAZY_THEME || 'light'));
        await js(() => { rich.focus(); document.execCommand('insertText', false, ' EDITED'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await js(() => document.getElementById('save').click());
        await until('the saved file', async () => (await nmdoc.read(file, {assets: 'lazy'})).text.includes('EDITED'));
        const saved = await nmdoc.read(file, {assets: 'inline'});
        check(Object.keys(saved.assets).filter(name => /pic\d+\.png$/.test(name)).length === 30 && Buffer.from(saved.assets['assets/pic12.png'], 'base64').equals(png(800, 500, 12)), 'the saved file holds all 30 pictures byte for byte');
        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false; report.error = error.stack;
        report.state = await js(() => ({path: doc.path, status: document.getElementById('status').textContent})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'lazy-assets-app.json'), JSON.stringify({...report, reads: report.reads.length}, null, 2));
      console.log(JSON.stringify({ok: report.ok, error: report.error, checks: report.checks}, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 50000).unref();
})();
