const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const nmdoc = require('../src/archive/nm-document.cjs');
const lazyAssets = require('../src/archive/lazy-assets.cjs');
const {writeVersion1} = require('./helpers/nm-version1.cjs');

// A version 1 notepad of 30 photos (the shape of the notes in a real grow-log project) opens in the real window like a version 2
// note: its text shows without its pictures being read, only the pictures near the viewport are read from the file, and a typed
// edit saves (converting it to version 2) with every picture byte for byte.
const root = path.resolve('test-results', 'v1-lazy-open-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const file = path.join(root, 'Grow log.nm');
const report = {root, checks: [], unexpectedDialogs: [], reads: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => { const request = options || owner; report.unexpectedDialogs.push(request.message || 'Unknown dialog'); return {response: request.cancelId ?? 0}; };

const png = (width, height, seed) => {
  const chunk = (type, body) => { const length = Buffer.alloc(4); length.writeUInt32BE(body.length); const all = Buffer.concat([Buffer.from(type), body]), crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(all) >>> 0); return Buffer.concat([length, all, crc]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = y * (width * 3 + 1) + 1 + x * 3; raw[at] = (x * 7 + seed * 23 + y * x) % 256; raw[at + 1] = (y * 13 + seed * 41) % 256; raw[at + 2] = (seed * 60 + x * y * 3) % 256; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(raw, {level: 0})), chunk('IEND', Buffer.alloc(0))]);
};
(async () => {
  const assets = {}; let text = '# Grow log\n';
  for (let n = 0; n < 30; n++) { const name = 'assets/word-image-' + n + '.png'; assets[name] = png(700, 420, n); text += '\nDay ' + n + ' notes about the plants.\n\n![Image](' + name + ')\n'; }
  fs.writeFileSync(file, writeVersion1(text, assets, {id: 'grow-log-v1', title: 'Grow log'}));
  const original = lazyAssets.stream; lazyAssets.stream = function (asset, ...rest) { report.reads.push(asset.entry); return original.call(this, asset, ...rest); };

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const loaded = () => js(() => [...rich.querySelectorAll('img[data-asset^="assets/word-image"]')].filter(img => img.src.startsWith('blob:') && img.naturalWidth > 0).map(img => img.dataset.asset));
      try {
        await pause(800);
        await js(path => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: path})), file);
        await until('the note to open', () => js(() => rich.textContent.includes('Day 29 notes') && rich.querySelectorAll('img[data-asset^="assets/word-image"]').length === 30));
        check(true, 'the version 1 note opens with its text and a placeholder for each of its 30 pictures');
        check(await js(() => Object.values(doc.assets).every(value => typeof value !== 'string')), 'its pictures are references, not bytes carried with the note');
        await until('the first pictures to load', async () => (await loaded()).length >= 1);
        await pause(900);
        const readsFirst = new Set(report.reads).size;
        check(readsFirst >= 1 && readsFirst <= 14, 'only the pictures near the viewport were read from the file (' + readsFirst + ' of 30)');
        await js(() => { rich.focus(); const range = document.createRange(); range.selectNodeContents(rich.querySelector('h1')); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand('insertText', false, ' EDITED'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await js(() => document.getElementById('save').click());
        await until('the converted file', async () => { try { return await nmdoc.kind(file) === 'v2' && (await nmdoc.read(file, {assets: 'lazy'})).text.includes('EDITED'); } catch { return false; } }, 30000);
        const saved = await nmdoc.read(file, {assets: 'inline'});
        const same = Object.entries(assets).every(([name, bytes]) => saved.assets[name] && Buffer.from(saved.assets[name], 'base64').equals(bytes));
        check(Object.keys(saved.assets).length === 30 && same, 'saving converted it to version 2 with all 30 pictures byte for byte');
        // After the conversion every picture, including those never read before the save, still shows, and a second save keeps them.
        for (let n = 0; n < 30; n++) {
          await js(at => rich.querySelectorAll('img[data-asset^="assets/word-image"]')[at].scrollIntoView({block: 'center'}), n);
          await until('picture ' + n + ' to load after the save', () => js(at => { const img = rich.querySelectorAll('img[data-asset^="assets/word-image"]')[at]; return img.src.startsWith('blob:') && img.naturalWidth > 0; }, n));
        }
        check(!/changed since this asset/.test(await js(() => document.getElementById('status').textContent)), 'after the conversion each of the 30 pictures loads when scrolled to, those not read before the save included');
        await js(() => { rich.focus(); const range = document.createRange(); range.selectNodeContents(rich.querySelector('h1')); range.collapse(false); getSelection().removeAllRanges(); getSelection().addRange(range); document.execCommand('insertText', false, ' AGAIN'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await js(() => document.getElementById('save').click());
        await until('the second save', async () => { try { return (await nmdoc.read(file, {assets: 'lazy'})).text.includes('AGAIN'); } catch { return false; } }, 30000);
        await pause(500);
        const again = await nmdoc.read(file, {assets: 'inline'});
        check(Object.keys(again.assets).length === 30 && Object.entries(assets).every(([name, bytes]) => again.assets[name] && Buffer.from(again.assets[name], 'base64').equals(bytes)), 'a second save keeps all 30 pictures byte for byte');
        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false; report.error = error.stack;
        report.state = await js(() => ({path: doc.path, status: document.getElementById('status').textContent})).catch(() => null);
      }
      fs.writeFileSync(path.resolve('test-results', 'v1-lazy-open-app.json'), JSON.stringify({...report, reads: report.reads.length}, null, 2));
      console.log(JSON.stringify({ok: report.ok, error: report.error, checks: report.checks}, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  app.on('quit', () => { if (report.ok) try { fs.rmSync(root, {recursive: true, force: true}); } catch {} });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 60000).unref();
})();
