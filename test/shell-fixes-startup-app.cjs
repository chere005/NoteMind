// Hidden app check: open tabs whose files or recovery copies cannot be read while the app starts (a busy library, a folder that is away,
// a file another program holds) all come back, read only and marked, open by themselves when they can be read, and no file ever loses a
// picture, an attachment or a drawing. Real keys and the real autosave, on notes made here.
// Run: node_modules/.bin/electron test/hidden-runner.cjs shell-fixes-startup-app
const {app, dialog} = require('electron'), cp = require('node:child_process'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = process.env.STARTUP_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-startup-'));
const data = path.join(root, 'data'), home = path.join(root, 'home'), notes = path.join(root, 'Notes'), away = path.join(root, 'Away');
for (const folder of [data, home, notes, away]) fs.mkdirSync(folder, {recursive: true});
Object.assign(process.env, {NOTEMIND_DATA: data, NOTEMIND_HOME: home, NOTEMIND_TEST_NO_PAD: '1'});
app.setPath('documents', root);
app.disableHardwareAcceleration();
const asked = [];
let agree = null, detail = '';
dialog.showMessageBox = async (...args) => { const box = args.at(-1), at = box.buttons?.indexOf(agree) ?? -1; asked.push(box.message); detail = box.detail || ''; return {response: at < 0 ? 1 : at}; };
dialog.showErrorBox = () => {};
const pause = require('./helpers/app-pause.cjs');
const until = async (test, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await test()) return true; return false; };
const report = {checks: [], asked};
let release = () => {};
const finish = code => {
  release();
  fs.mkdirSync('test-results', {recursive: true});
  fs.writeFileSync('test-results/shell-fixes-startup-app.json', JSON.stringify(report, null, 2));
  app.exit(code);
};
setTimeout(() => { report.error = 'timed out'; finish(1); }, 600000).unref();

const format = require('../src/archive/notepad-format.cjs'), graphics = require('../src/shared/graphics-pane.js'), nmdoc = require('../src/archive/nm-document.cjs'), zip = require('../src/archive/nm-zip.cjs');
const {NotesStore} = require('../src/main/notes-store.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
const b64 = value => Buffer.from(value).toString('base64');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const sheet = {name: 'Drawing', aspect: 1.5, paper: {kind: 'ruled', spacing: 'medium', colour: 'white'}, backdrop: null, strokes: [{colorHex: '#FfAa00', width: 3, points: [{x: .1, y: .2}, {x: .3, y: .4}]}]};
const entries = async file => { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name).filter(name => !/^(manifest\.json|document\.md)$/.test(name)).sort(); } finally { await archive.close(); } };

// Holds files so that no other program can read them, until `release`.
async function hold(files) {
  if (process.platform !== 'win32') {
    for (const file of files) fs.chmodSync(file, 0);
    release = () => { for (const file of files.splice(0)) fs.chmodSync(file, 0o600); };
    return;
  }
  const stop = path.join(root, 'release'), quote = value => "'" + value.replace(/'/g, "''") + "'";
  const child = cp.spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    `$held=@(${files.map(quote).join(',')})|%{[IO.File]::Open($_,'Open','Read','None')};'held';while(!(Test-Path ${quote(stop)})){Start-Sleep -Milliseconds 50};$held|%{$_.Dispose()}`], {windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']});
  let said = ''; child.stdout.on('data', text => { said += text; }); child.stderr.on('data', text => { said += text; });
  const ended = new Promise(resolve => child.once('exit', resolve));
  release = () => { fs.writeFileSync(stop, ''); return ended; };
  if (!await until(() => /held/.test(said))) throw Error('the files could not be held: ' + said);
}

const file = {
  Plain: path.join(notes, 'Plain.nm'), Busy: path.join(notes, 'Busy.nm'), Moved: path.join(away, 'Moved.nm'), Held: path.join(notes, 'Held.nm'),
  Edited: path.join(notes, 'Edited.nm'), Copy: path.join(notes, 'Copy.nm'), Gone: path.join(notes, 'Gone.nm'),
};
const ids = {}, before = {}, busy = {on: true};
async function seed() {
  const store = new NotesStore(path.join(home, 'notes-library'), path.join(data, 'note-recovery')), sessions = new NmSessions({workRoot: path.join(root, 'seed')});
  for (const [name, target] of Object.entries(file)) {
    const assets = {'assets/p.png': PNG, 'assets/s.txt': b64('spec'), 'assets/d.svg': b64('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'assets/d.svg.json': b64(graphics.encode(sheet))};
    await nmdoc.write({id: 'note-' + name, text: '# ' + name + '\n\nFirst words.\n\n![P](assets/p.png)\n\n[Spec](assets/s.txt)\n\n![D](assets/d.svg)\n', meta: {graphicsPanes: {'assets/d.svg': {version: 1}}}, assets}, target, {workRoot: path.join(root, 'seed')});
    before[name] = {names: await entries(target), bytes: fs.readFileSync(target)};
    const dirty = name === 'Edited';
    const {doc, revision} = await sessions.openDocument(target, dirty ? {} : {adopt: async ({bytes, describe}) => bytes > 0 ? describe() : ''});
    const kept = await store.register({...doc, path: target, revision});
    await store.draft({...kept, text: dirty ? kept.text.replace('First words.', 'First words. Unsaved words.') : kept.text, path: target, revision, dirty, visual: true});
    ids[name] = kept.id;
  }
  await sessions.closeAll(); sessions.dispose?.();
  ids.Idea = (await store.draft({text: '# Idea\n\nNever saved as a file.\n', assets: {}, meta: {}, dirty: false})).id;
  await store.session({tabs: ['Plain', 'Busy', 'Moved', 'Held', 'Edited', 'Copy', 'Gone', 'Idea'].map(name => ({id: ids[name], path: file[name] || null, visual: true})), active: ids.Busy});
  // The four things that go wrong, and the recovery copies of a clean note and of a draft that something else is reading.
  const register = NotesStore.prototype.register;
  NotesStore.prototype.register = function (doc, ...rest) { if (busy.on && doc?.path === fs.realpathSync(file.Busy)) throw Error('The Notepad library is busy. Try again.'); return register.call(this, doc, ...rest); };
  fs.renameSync(away, away + ' elsewhere');
  fs.renameSync(file.Gone, file.Gone + '.other');
  await hold([file.Held, file.Edited, ...['Copy', 'Idea'].map(name => path.join(data, 'note-recovery', ids[name] + '.wm'))]);
}

let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1100, 800);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const contents = w.webContents, js = source => contents.executeJavaScript(source);
    const check = (ok, name, facts) => { if (!ok) throw Error(name + (facts === undefined ? '' : ': ' + JSON.stringify(facts))); report.checks.push(name); };
    const key = async char => { for (const type of ['keyDown', 'char', 'keyUp']) contents.sendInputEvent({type, keyCode: char}); await pause(40); };
    const type = async text => { for (const char of text) await key(char); await pause(150); };
    const tab = name => js(`(()=>{const t=tabs.find(t=>t.doc.id===${JSON.stringify(ids[name])});if(!t)return null;return{away:!!t.unavailable,dirty:t.dirty,text:t===activeTab?currentText():t.doc.text,active:t===activeTab,pictures:Object.keys(t.doc.assets).filter(n=>!n.endsWith('.json')).length}})()`);
    const show = async name => { await js(`(async()=>{await activateTab(tabs.find(t=>t.doc.id===${JSON.stringify(ids[name])}));visual?rich.focus():source.focus()})()`); await pause(150); };
    const caretToFirst = () => js(`(()=>{const p=[...rich.querySelectorAll('p')].find(p=>p.textContent.startsWith('First words'));rich.focus();getSelection().collapse(p.firstChild,11);})()`);
    const notice = () => js(`(()=>{const n=document.getElementById('unavailableNotice');return n&&n.getClientRects().length?n.textContent:''})()`);
    const status = () => js(`$('status').textContent`);
    const listed = () => { try { return JSON.parse(fs.readFileSync(path.join(data, 'note-recovery', 'session.json'), 'utf8')).tabs.map(entry => entry.id); } catch { return null; } };
    try {
      check(await until(() => js('!!window.NoteMindNotes?.ready')), 'the app starts');
      const said = await status(); report.status = said;
      const all = ['Plain', 'Busy', 'Moved', 'Held', 'Edited', 'Copy', 'Gone', 'Idea'], state = {};
      for (const name of all) state[name] = await tab(name);
      report.state = state;
      check(all.every(name => state[name]), 'every tab came back', state);
      check(/could not be opened/.test(said) && /busy/.test(said) && /in use by another app|not allowed/.test(said) && /recovery copy of "Copy.nm"/.test(said), 'the status line says which files could not be opened', said);
      check(!state.Plain.away && state.Plain.pictures === 3, 'a note that opens is an ordinary tab', state.Plain);
      for (const name of ['Busy', 'Moved', 'Held', 'Copy', 'Gone', 'Idea']) check(state[name].away, name + ' is marked as not opened', state[name]);
      check(!state.Edited.away && /Unsaved words/.test(state.Edited.text) && state.Edited.dirty && state.Edited.pictures === 3, 'unsaved text comes back whole and can be edited', state.Edited);
      for (const name of ['Busy', 'Moved', 'Held', 'Gone']) check(/First words/.test(state[name].text), name + ' still shows its last text');

      // Nothing the person does to a tab that is not opened reaches its file or its recovery copy.
      for (const name of ['Busy', 'Moved', 'Held', 'Copy', 'Gone', 'Idea']) {
        await show(name);
        check(/could not be opened/.test(await notice()), name + ' says so above the page', await notice());
        await js(`(()=>{rich.focus();const s=getSelection();if(rich.firstChild){s.selectAllChildren(rich);}})()`);
        await type('xyz');
        await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'fmtBold'}));void 0`);
        const now = await tab(name);
        check(now.text === state[name].text && !now.dirty, name + ' cannot be changed while it is not opened', now);
      }
      await js(`window.NoteMindNotes.flush()`);
      for (const name of ['Plain', 'Busy', 'Copy']) check(fs.readFileSync(file[name]).equals(before[name].bytes), name + ' has the same file');
      check(fs.readFileSync(path.join(away + ' elsewhere', 'Moved.nm')).equals(before.Moved.bytes), 'the file in the moved folder is the same');
      const saved = listed(); check(saved && all.every(name => saved.includes(ids[name])), 'the saved list of tabs still has every tab', saved);

      // Whatever a window does, a recovery copy without the pictures never takes them out of a file.
      const older = path.join(notes, 'Older.nm'), olderText = '# Older\n\nFirst words.\n\n![P](assets/p.png)\n';
      fs.writeFileSync(older, format.encode({id: 'note-Older', text: olderText, meta: {}, assets: {'assets/p.png': PNG}}));
      const olderBytes = fs.readFileSync(older), saveCopy = target => js(`window.notemind.openPath(${JSON.stringify(target)}).then(async d=>{const n=window.notemind.notes,k=await n.draft({id:d.id,path:d.path,text:d.text,meta:d.meta,revision:d.revision,assets:{},unloadedAssets:['assets/p.png'],dirty:false,visual:true});await n.autosave({...await n.openDraft(k.id),text:d.text+'\\nTyped into the copy.\\n',dirty:true});return''}).catch(e=>e.message)`);
      check(/not loaded/.test(await saveCopy(older)) && fs.readFileSync(older).equals(olderBytes), 'a note of the first format is not rewritten without its pictures');

      // Unsaved text goes on being edited while its file is held; the file gets it later.
      await show('Edited');
      check(!await notice(), 'a tab that can be edited has no notice');
      await caretToFirst(); await type('q');
      check(/First wordsq/.test((await tab('Edited')).text), 'the unsaved text can be edited', await tab('Edited'));

      // A file that never comes back: Save As keeps the text that is shown as an ordinary note, once the person was told what is only in that file.
      await show('Gone');
      const listing = () => fs.readdirSync(root).sort().join('\n'), there = listing(), saveGone = () => js(`window.NoteMindNotes.saveTab(activeTab,true,${JSON.stringify(root)})`);
      check(!await saveGone() && listing() === there && await js('!!activeTab.unavailable') && /could not be read from "Gone\.nm"/.test(detail), 'the person is told before anything is written what stays behind, and Cancel writes nothing', detail);
      agree = 'Save Without Them'; check(await saveGone(), 'Save As works for a note whose file is gone'); agree = null;
      const copy = await js('activeTab.doc.path');
      check(copy !== file.Gone && fs.existsSync(copy) && /First words/.test((await nmdoc.read(copy)).text) && !fs.existsSync(file.Gone), 'the text is in the new file', copy);
      check(!await notice() && !await js('!!activeTab.unavailable'), 'the tab is an ordinary one');

      // Everything can be read again: shown tabs open at once, the others by themselves.
      busy.on = false; fs.renameSync(away + ' elsewhere', away); await release();
      await show('Held');
      check(await until(async () => !(await tab('Held')).away), 'the shown note opens when its file is free');
      check(!await notice(), 'its notice goes away');
      check(await until(async () => { for (const name of ['Busy', 'Moved', 'Copy', 'Idea']) if ((await tab(name)).away) return false; return true; }, 60000), 'the others open by themselves');
      for (const name of ['Busy', 'Moved', 'Held', 'Copy', 'Edited']) {
        await show(name); await caretToFirst(); await type('z');
        const now = await tab(name);
        check(/z/.test(now.text) && now.pictures === 3 && now.dirty, name + ' is edited again with its pictures', now);
        check(await js(`window.NoteMindNotes.saveActive()`), name + ' is saved');
        check(JSON.stringify(await entries(file[name])) === JSON.stringify(before[name].names), name + ' keeps its pictures, attachment and drawing', await entries(file[name]));
        const read = await nmdoc.read(file[name], {assets: 'inline'});
        check(/First wordsz/.test(read.text) && read.assets['assets/p.png'] === PNG && graphics.decode(Buffer.from(read.assets['assets/d.svg.json'], 'base64')).strokes.length === 1, name + ' has the new text and its own picture', read.text);
      }
      check(/Unsaved words/.test((await nmdoc.read(file.Edited)).text), 'the unsaved words are in the file now');
      check(/Never saved as a file/.test((await tab('Idea')).text), 'the draft has its text again');
      report.ok = true;
      finish(0);
    } catch (error) {
      report.error = error.message;
      finish(1);
    }
  });
});
app.whenReady().then(() => {}).catch(() => {});
seed().then(() => require('../src/main/main.cjs'), error => { report.error = 'setup: ' + (error.stack || error.message); finish(1); });
