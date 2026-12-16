// Hidden app check: a sidebar click opens a preview tab that the next sidebar click reuses. It stays once the note is edited, its
// row is clicked again or its tab is double-clicked. Opening by other ways gives an ordinary tab. Writes light and dark pictures.
const {app, nativeTheme, dialog} = require('electron'), fs = require('node:fs'), path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');
const root = require('./helpers/fixture-root.cjs').fixtureRoot('preview-tab-app');
const notes = path.join(root, 'Notes');
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], pictures: [], unexpectedDialogs: []};
dialog.showMessageBox = async (owner, options) => { const r = options || owner; report.unexpectedDialogs.push(r.message || '?'); return {response: r.cancelId ?? 0}; };
const files = ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((name, i) => {
  const file = path.join(notes, name + '.nm');
  fs.writeFileSync(file, format.encode({id: 'preview-note-' + i, text: '# ' + name + '\n\n' + name + ' body text.', assets: {}}));
  return file;
});
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1200, 800);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const js = source => w.webContents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const until = async (label, read, ms = 10000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await read(); if (v) return v; await pause(60); } throw Error('Timed out: ' + label); };
    const strip = () => js(`[...document.querySelectorAll('#documentTabs .document-tab')].map(t=>t.querySelector('.name').textContent.replace(' •','')+(t.classList.contains('preview')?'*':''))`);
    const preview = file => js(`window.dispatchEvent(new CustomEvent('notemind-open-preview',{detail:{path:${JSON.stringify(file)}}}))`);
    const shows = async (want, label) => { const got = await until(label, async () => { const s = await strip(); return JSON.stringify(s.filter(n => !/^Untitled/.test(n))) === JSON.stringify(want) && s; }).catch(async e => { throw Error(e.message + ' — strip ' + JSON.stringify(await strip())); }); check(!!got, label); };
    try {
      await pause(800);
      await preview(files[0]);
      await shows(['Alpha*'], 'a sidebar click opens a preview tab');
      await preview(files[1]);
      await shows(['Bravo*'], 'the next sidebar click reuses the preview tab');
      await preview(files[1]);
      await shows(['Bravo'], 'clicking the open note again keeps its tab');
      await preview(files[2]);
      await shows(['Bravo', 'Charlie*'], 'a kept tab stays when another note is previewed');
      await js(`(()=>{switchMode(true);rich.focus();const r=document.createRange();r.selectNodeContents(rich.querySelector('p'));r.collapse(false);const s=getSelection();s.removeAllRanges();s.addRange(r);document.execCommand('insertText',false,' edited');})()`);
      await shows(['Bravo', 'Charlie'], 'editing the previewed note keeps its tab');
      await preview(files[3]);
      await shows(['Bravo', 'Charlie', 'Delta*'], 'an edited note is not replaced');
      await js(`document.querySelector('#documentTabs .document-tab.preview .name').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
      await shows(['Bravo', 'Charlie', 'Delta'], 'double-clicking the preview tab keeps it');
      await preview(files[0]);
      await shows(['Bravo', 'Charlie', 'Delta', 'Alpha*'], 'a new preview opens after the kept tabs');
      check(await js(`getComputedStyle(document.querySelector('#documentTabs .document-tab.preview .name')).fontStyle`) === 'italic', 'the preview tab is drawn in italics');
      await js(`window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:${JSON.stringify(files[0])}}))`);
      await shows(['Bravo', 'Charlie', 'Delta', 'Alpha'], 'opening the note another way keeps its tab');
      await preview(files[3]);
      await preview(files[2]);
      await shows(['Bravo', 'Charlie', 'Delta', 'Alpha'], 'clicking kept notes only switches to them');
      await preview(files[1]); await pause(200);
      // Leave one preview for the pictures.
      await js(`(()=>{const t=tabs.find(t=>t.doc.path&&t.doc.path.endsWith('Alpha.nm'));return closeTab(t,{confirmed:true})})()`);
      await preview(files[0]);
      await shows(['Bravo', 'Charlie', 'Delta', 'Alpha*'], 'a closed note opens again as a preview');
      for (const theme of ['light', 'dark']) {
        nativeTheme.themeSource = theme; await pause(500);
        const file = path.join(root, 'preview-tab-' + theme + '.png');
        fs.writeFileSync(file, (await w.webContents.capturePage()).toPNG()); report.pictures.push(file);
      }
      nativeTheme.themeSource = 'system';
      check(report.unexpectedDialogs.length === 0, 'no dialogs: ' + report.unexpectedDialogs.join('; '));
      report.ok = true;
    } catch (error) { report.ok = false; report.error = error.stack; }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', 'preview-tab-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
const appSource = process.env.NOTEMIND_TEST_APP || path.resolve('src');
require(path.join(appSource, 'ocr', 'index-images.cjs')).createIndexer = () => Object.assign(
  async () => ({count: 0, errors: []}),
  {activity() {}, foreground: async run => run(), dispose: async () => {}},
);
require(path.join(appSource, 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 70000).unref();
