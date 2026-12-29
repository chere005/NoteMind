// One turn of NoteMind with tabs whose files are behind, or that have the last copy of a picture, up to one way of ending and past it; then the same data
// folder is opened again. Started by keep-unsaved-app.test.cjs with a job in NOTEMIND_KEEP_JOB: {root, end: tab | window | quit | update, full, disk, mixed, phase}.
// Run by hand: NOTEMIND_KEEP_JOB='{…}' electron test/hidden-runner.cjs keep-unsaved-app
const {app, dialog, shell, autoUpdater} = require('electron'), fs = require('node:fs'), path = require('node:path'), {createHash} = require('node:crypto');
const kinds = require('./helpers/keep-kinds.cjs'), pause = require('./helpers/app-pause.cjs');
const job = JSON.parse(process.env.NOTEMIND_KEEP_JOB), {root, end, full, disk, mixed, phase} = job, docs = path.join(root, 'docs'), at = (...names) => path.join(docs, ...names);
process.env.NOTEMIND_DATA = path.join(root, 'data'); process.env.NOTEMIND_HOME = path.join(root, 'home'); process.env.NOTEMIND_TEST_NO_PAD = '1';
fs.mkdirSync(docs, {recursive: true}); app.setPath('documents', root); app.disableHardwareAcceleration();
const report = {phase, checks: [], asked: []}, file = path.join(root, phase + '.json'), write = () => fs.writeFileSync(file, JSON.stringify(report, null, 1));
const check = (what, actual, wanted = true) => { report.checks.push({what, ok: JSON.stringify(actual) === JSON.stringify(wanted), actual, wanted}); write(); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
let answer = 'Keep editing', saveTo = phase === 'b' ? at('Rescued.nm') : null;
const answered = box => { const wanted = box.buttons?.includes('Close without saving') ? answer : mixed && phase === 'b' && box.buttons?.includes('Keep Both') ? 'Keep Both' : box.buttons?.includes('Quit Anyway') ? 'Quit Anyway' : box.buttons?.includes('Save As…') && (phase === 'b' || end === 'quit') ? 'Save As…' : null, at = box.buttons?.indexOf(wanted) ?? -1; report.asked.push({message: box.message, detail: box.detail, buttons: box.buttons, answer: at < 0 ? box.buttons?.[box.cancelId ?? 0] : wanted}); write(); return at < 0 ? box.cancelId ?? 0 : at; };
dialog.showMessageBox = async (...args) => ({response: answered(args.at(-1)), checkboxChecked: false}); dialog.showMessageBoxSync = (...args) => answered(args.at(-1));
dialog.showSaveDialog = async (...args) => mixed ? {canceled: false, filePath: args.at(-1).defaultPath} : {canceled: !saveTo, filePath: saveTo || undefined}; dialog.showErrorBox = (title, text) => { report.asked.push({message: title, detail: text}); write(); }; shell.beep = () => {};
shell.trashItem = async item => fs.rmSync(item, {recursive: true, force: true});
const question = () => report.asked.findLast(box => box.buttons?.includes('Close without saving'));
const until = async (test, ms = 30000) => { for (const stop = Date.now() + ms; Date.now() < stop; await pause(100)) if (await test().catch(() => false)) return true; return false; };
// NoteMind's own disk is full: no recovery copy, version, receipt, list of tabs or working copy can be written.
function fill() {
  if (disk) {   // the data folder is a small disk of its own: it is really full, and stays so when something on it is deleted
    const handle = fs.openSync(path.join(root, 'data', 'filler.bin'), 'a'), more = () => { for (const size of [1 << 24, 1 << 20, 65536, 4096, 512]) for (const chunk = Buffer.alloc(size, 7);;) try { fs.writeSync(handle, chunk); } catch (error) { if (error.code === 'ENOSPC') break; throw error; } };
    more(); setInterval(more, 100).unref(); return;
  }
  const fail = async () => { throw Object.assign(Error('ENOSPC: no space left on device, write'), {code: 'ENOSPC'}); }, {NotesStore} = require('../src/main/notes-store.cjs');
  for (const name of ['register', 'draft', 'version', 'versionFromFile', 'recordCommitIntent', 'takeName', 'session']) if (typeof NotesStore.prototype[name] === 'function') NotesStore.prototype[name] = fail;
  const sessions = require('../src/archive/nm-open-files.cjs').sessions(); sessions.save = fail; fs.writeFileSync(path.join(root, 'no-folder'), ''); sessions.workRoot = path.join(root, 'no-folder');
}
app.on('web-contents-created', (_, contents) => contents.on('dom-ready', () => contents.executeJavaScript('window.asked=[];window.sure=true;window.confirm=text=>{window.asked.push(String(text));return window.sure;};window.alert=()=>{};void 0').catch(() => {})));

let started = false;
app.on('browser-window-created', (_, win) => {
  if (started) return; started = true; win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    const js = source => win.webContents.executeJavaScript(source).catch(error => { throw Error(String(error?.message || error).split('\n')[0] + ' In: ' + source.slice(0, 200)); }), J = JSON.stringify;
    const flush = () => js('NoteMindNotes.flush().then(()=>null,error=>String(error))');
    const open = async name => { await js(`(async()=>{await addTab(await window.notemind.openPath(${J(at(name))}));switchMode(true);rich.focus();})()`); await pause(400); };
    const shown = name => js(`(activeTab?.doc.path||'').split(/[\\\\/]/).pop()===${J(name)}`);   // a tab can take a moment to come to the front
    const show = async name => { await js(`(()=>{activateTab(tabs.find(tab=>(tab.doc.path||'').split(/[\\\\/]/).pop()===${J(name)}));})()`); if (!await until(() => shown(name), 8000)) throw Error(name + ' did not come to the front'); await js('switchMode(true);rich.focus();void 0'); await pause(250); };
    const type = text => js(`(()=>{const p=[...rich.querySelectorAll('p')].at(-1),s=getSelection();rich.focus();s.selectAllChildren(p);s.collapseToEnd();document.execCommand('insertText',false,${J(text)});})()`);
    const bar = () => js(`(()=>{const box=document.getElementById('heldBackNotice');return box&&box.getBoundingClientRect().height>10?box.firstChild.textContent:null;})()`);
    // Every tab as it is: text, what is in it by kind, and the hash of each asset.
    const dump = async () => {
      const list = await js(`(async()=>{rememberCurrent();const out=[];for(const tab of tabs){if(tab.placeholder)continue;const assets={};for(const [name,data] of Object.entries(tab.doc.assets||{})){assets[name]=typeof data==='string'?data:await NoteMindDocumentSync.withAssetBytes(tab.doc.assets,name,{},bytes=>{let out='';for(let at=0;at<bytes.length;at+=32768)out+=String.fromCharCode(...bytes.subarray(at,at+32768));return btoa(out);}).catch(()=>null);}out.push({name:(tab.doc.path||'').split(/[\\\\/]/).pop(),text:tab.doc.text,meta:tab.doc.meta||{},assets,dirty:tab.dirty});}return out;})()`);
      return Object.fromEntries(list.map(tab => { const whole = Object.values(tab.assets).every(data => data !== null); return [tab.name, {text: tab.text.trimEnd(), hashes: Object.fromEntries(Object.keys(tab.assets).map(name => [name, tab.assets[name] === null ? '?' : sha(Buffer.from(tab.assets[name], 'base64'))])), inventory: whole ? kinds.inventory(tab) : null, dirty: tab.dirty}]; }));
    };
    const ended = async (press, run) => { answer = press; const before = report.asked.length; run(); return until(async () => win.isDestroyed() || !win.isVisible() && report.closing || report.asked.slice(before).some(box => box.buttons?.includes('Close without saving')), 30000); };
    try {
      await until(() => js('!!window.NoteMindNotes?.ready')); await pause(400);
      if (mixed) await (phase === 'a' ? every() : everyAgain()); else if (phase === 'a') await first(); else await second();
      report.done = true; write(); if (phase === 'b') app.exit(0);
    } catch (error) { report.error = String(error?.stack || error); write(); app.exit(1); }

    async function first() {
      const pictures = {}, picture = (name, shade) => { fs.mkdirSync(at(name + '-pics')); for (const [key, bytes] of [['a.png', kinds.png(200, 10, shade)], ['b.png', kinds.png(10, shade, 10)]]) fs.writeFileSync(at(name + '-pics', key), bytes); pictures[name] = fs.readFileSync(at(name + '-pics', 'b.png')); fs.writeFileSync(at(name + '.md'), `![a](${name}-pics/a.png) ![b](${name}-pics/b.png)\n\nEnd\n`); };
      const note = await kinds.sample('unsaved');
      await js(`(async()=>{await addTab(${J(note)});switchMode(true);rich.focus();})()`); await pause(300); saveTo = at('Note.nm'); check('Note.nm saved', await js('NoteMindNotes.saveTab(activeTab,true).then(ok=>ok,error=>String(error))')); saveTo = null;
      if (!full) { fs.writeFileSync(at('Held.md'), 'Start\n\nEnd\n'); await open('Held.md'); await js(`(()=>{const note=${J(await kinds.sample('held'))};NoteMindNotes.insertMarkdownFor(NoteMindNotes.captureInsertion(),'\\n\\n'+note.text+'\\n\\n',{assets:note.assets,attachments:Object.entries(note.meta.attachments).map(([name,info])=>({name,info})),graphics:[{name:'assets/sketch.svg',pane:{version:1}},{name:'assets/leaf.png',width:240}]});})()`); await pause(300); await type(' typed'); }
      fs.writeFileSync(at('Plain.md'), 'Plain start\n\nEnd\n'); await open('Plain.md'); await flush();
      picture('Never', 40); picture('Edited', 90); await open('Never.md'); await open('Edited.md'); await flush();
      const saved = kinds.inventory(await require('../src/archive/nm-document.cjs').read(at('Note.nm'), {assets: 'inline'})); check('Note.nm holds every kind', kinds.lostFrom({...kinds.inventory(note), text: undefined}, saved), []);
      const before = {plain: fs.readFileSync(at('Plain.md')), note: fs.readFileSync(at('Note.nm'))};
      // The fault.
      if (full) fill(); else { fs.chmodSync(at('Plain.md'), 0o444); fs.chmodSync(at('Note.nm'), 0o444); }
      for (const name of ['Never', 'Edited']) fs.rmSync(at(name + '-pics', 'b.png'));
      for (const name of ['Plain.md', 'Note.nm', 'Edited.md']) { await show(name); await type(' typed'); await flush(); }
      if (full) { for (let n = 0; n < 5 && await js('tabs.some(tab=>tab.dirty)'); n++) { await flush(); await pause(500); } }
      const names = full ? ['Never.md', 'Edited.md'] : ['Note.nm', 'Held.md', 'Plain.md', 'Never.md', 'Edited.md'], said = {};
      for (const name of names) { await show(name); await until(async () => said[name] = await bar(), 8000); if (!await shown(name)) throw Error('another tab came to the front of ' + name); }
      for (const name of ['Never.md', 'Edited.md']) check(name + ' says that its picture is gone', /^"b\.png" is no longer on disk\. This tab still has it\.$/.test(said[name]) || said[name]);
      if (full) {
        check('Plain.md has the words', fs.readFileSync(at('Plain.md'), 'utf8'), 'Plain start\n\nEnd typed\n'); check('Edited.md has the words', /End typed\n$/.test(fs.readFileSync(at('Edited.md'), 'utf8')));
        const now = await require('../src/archive/nm-document.cjs').read(at('Note.nm'), {assets: 'inline'}); check('Note.nm has the words', /typed/.test(now.text)); check('and everything else', kinds.lostFrom({...saved, text: undefined}, kinds.inventory(now)), []); check('its text is that of the tab', now.text.trimEnd(), (await dump())['Note.nm'].text); // The replaced file waits there for its second look, some seconds, when NoteMind's folder is on another disk (docs/NM-FORMAT-v2.md section 7.5).
        const beside = () => fs.readdirSync(docs).filter(name => /^\./.test(name)); check('nothing else is left beside the files', beside().filter(name => !/^\.~.*\.tmp$/.test(name)), []); await until(async () => !beside().length, 10000); check('nothing is left beside the files', beside(), []);
        await show('Plain.md'); saveTo = at('Copy.md'); check('Save goes on', await js('NoteMindNotes.saveTab(activeTab).then(ok=>ok,error=>String(error))')); check('Save As goes on', await js('NoteMindNotes.saveTab(activeTab,true).then(ok=>ok,error=>String(error))')); check('the copy', fs.readFileSync(at('Copy.md'), 'utf8'), 'Plain start\n\nEnd typed\n'); saveTo = null; await until(async () => /cannot keep a recovery copy/.test(await bar()), 8000); check('the page says that there is no recovery copy', /cannot keep a recovery copy[^]*own data is full[^]*The file has everything/.test(await bar()) || await bar());
      } else {
        check('Held.md is held back', /^The latest changes are not in the file\. Not saved: "Held\.md" cannot keep everything\.[^]*kept in a recovered draft\.$/.test(said['Held.md']) || said['Held.md']); check('Plain.md cannot be written', /^The latest changes are not in the file\. [^]*kept in a recovered draft\.$/.test(said['Plain.md']) || said['Plain.md']); check('Note.nm is read only', /^The latest changes are not in the file\. [^]*kept in (?:NoteMind|a recovered draft)\.$/.test(said['Note.nm']) || said['Note.nm']);
        check('the files are as they were', [fs.readFileSync(at('Plain.md')).equals(before.plain), fs.readFileSync(at('Note.nm')).equals(before.note)], [true, true]);
      }
      const base = await dump(); fs.writeFileSync(path.join(root, 'base.json'), JSON.stringify(base));
      const same = async what => { const now = await dump(); for (const name in base) check(what + ': ' + name, now[name] && [now[name].text, now[name].hashes], [base[name].text, base[name].hashes]); };
      if (end === 'tab') {
        for (const name of names) {
          if (name === 'Note.nm') continue;   // read only: NoteMind offers Save As… once it is closed, and that is the one question
          await show(name); await js('asked=[];sure=false;void 0'); check(name + ' stays when the answer is no', await js('closeTab(activeTab)'), false);
          const text = await js('asked.join("|")'); check(name + ' asks', (/\.png/.test(said[name]) ? /^Close this Notepad\?[^]*"b\.png" is no longer on disk, and this tab may have the last copy/ : /^Close this Notepad\? Its file does not have your latest changes\.[^]*(?:remain in recovered drafts|are kept in NoteMind)\.$/).test(text) || text);
        }
        await same('after no'); await js('asked=[];sure=true;void 0');
        for (const name of names) { check(name + ' closes', await js(`closeTab(tabs.find(tab=>(tab.doc.path||'').split(/[\\\\/]/).pop()===${J(name)}))`)); await pause(300); if (name === 'Note.nm' && !full) { check('Note.nm: the page asks nothing', await js('asked.length'), 0); check('Note.nm: Save As… is offered', await until(async () => report.asked.length === 1 && /"Note" are not in its file/.test(report.asked[0].message), 8000)); } }
        report.closing = true; report.done = true; write(); answer = 'Close without saving'; app.quit(); return;
      }
      const run = {window: () => win.close(), quit: () => app.quit(), update: () => { autoUpdater?.emit?.('before-quit-for-update'); win.close(); }}[end];
      check('it asks', await ended('Keep editing', run)); await pause(600); const box = question(); check('Keep editing keeps the window', !win.isDestroyed() && win.isVisible());
      const later = !full && end !== 'window' ? ['Note.nm'] : [], named = names.filter(name => !later.includes(name));   // asked about, with Save As…, when NoteMind ends
      check('the title is true', full ? /^Files that 2 Markdown files link to are no longer on disk\.$/.test(box?.message) || box?.message : new RegExp('^' + (3 - later.length) + ' files do not have your latest changes\\.$').test(box?.message) || box?.message);
      check('the other question is left to say it', later.filter(name => box?.detail.includes('"' + name.replace('.nm', '') + '"')), []); check('every file is named', named.filter(name => !box?.detail.includes('"' + name.replace('.nm', '') + '"')), []); check('the text is said to be kept only where it is', /only in this window\./.test(box?.detail), false);
      await same('after Keep editing');
      if (end === 'window') {   // Put Back, then the same files only for what is still behind
        for (const name of ['Never.md', 'Edited.md']) { await show(name); await js(`[...document.querySelectorAll('#heldBackNotice button')].find(button=>button.textContent==='Put Back').click();void 0`); check(name + ' has its picture back', await until(async () => fs.readFileSync(at(name.slice(0, -3) + '-pics', 'b.png')).equals(pictures[name.slice(0, -3)]), 8000)); await until(async () => !/b\.png/.test(await bar() || ''), 8000); check(name + ' says nothing of it any more', /b\.png/.test(await bar() || ''), false); }
      }
      report.closing = true; report.done = true; write();
      if (end === 'quit') saveTo = at('Rescued.nm');
      const asked = report.asked.length; await ended('Close without saving', run); await pause(300);
      if (end === 'window' && full) check('nothing is asked when nothing is behind', report.asked.length, asked);
      if (end !== 'quit') app.quit();
    }

    // Files of every sort, behind for every reason, closed three times: each is asked about once in each closing that ends, and never in between.
    async function every() {
      const nmdoc = require('../src/archive/nm-document.cjs'), nmproject = require('../src/archive/nm-project.cjs'), nmFiles = require('../src/archive/nm-open-files.cjs'), {randomUUID} = require('node:crypto');
      for (const manager of [nmFiles.sessions(), nmFiles.projectSessions()]) { manager.debounceMs = 1e9; manager.packMinutes = () => 1e4; }   // the timed packs, which ask too, come where timers() below says
      const make = (name, text) => nmdoc.write({id: randomUUID(), text, meta: {}, assets: {}}, at(name), {workRoot: path.join(root, 'seed')});
      const other = name => { fs.rmSync(at(name)); return make(name, 'Written by another program\n'); }, lock = name => fs.chmodSync(at(name), 0o444);
      const faults = {'Plain.md': lock, 'RO.nm': lock, 'Gone.nm': name => fs.rmSync(at(name)), 'Changed.nm': other, 'Late.nm': null, 'Fine.nm': null, Trip: () => full ? fill() : lock('Field.nmpr')}, names = Object.keys(faults);
      fs.writeFileSync(at('Plain.md'), 'Start\n'); for (const name of names) if (/\.nm$/.test(name)) await make(name, 'Start\n');
      await nmproject.writeNew(at('Field.nmpr')); const project = await nmFiles.projectSessions().open(at('Field.nmpr')), made = await project.createNote({name: 'Trip', text: 'Start\n'}), trip = nmproject.notePath(project.file, typeof made === 'string' ? made : made.id); await project.pack({reason: 'save'});
      const tabOf = name => `tabs.find(tab=>${name === 'Trip' ? `tab.doc.path===${J(trip)}` : `(tab.doc.path||'').split(/[\\\\/]/).pop()===${J(name)}`})`;
      const front = async name => { await js(`(()=>{activateTab(${tabOf(name)});})()`); if (!await until(() => js(`activeTab===${tabOf(name)}`), 8000)) throw Error(name + ' did not come to the front'); await js('switchMode(true);rich.focus();void 0'); await pause(250); };
      const shownAs = {}, bars = {};
      for (const name of names) {
        await js(`(async()=>{await addTab(await window.notemind.openPath(${J(name === 'Trip' ? trip : at(name))}));switchMode(true);rich.focus();})()`); await pause(400); shownAs[name] = await js(`NoteMindNames.name((${tabOf(name)}).doc)`);
        await faults[name]?.(name); await type(' typed ' + name); await flush();
      }
      await other('Late.nm');   // after its autosave: nothing told the page
      await pause(4500);
      for (const name of ['Plain.md', 'RO.nm', 'Gone.nm', 'Changed.nm', 'Trip']) { await front(name); await until(async () => bars[name] = await bar(), 8000); }
      check('the bars say why', Object.values(bars).map(text => /^The latest changes are not in the file\. [^]*(read only|missing on disk|Another program changed it|cannot be written|not allowed to change)/.exec(text || '')?.[1] || text).slice(1, full ? 4 : 5), ['read only', 'missing on disk', 'Another program changed it', ...(full ? [] : ['read only'])]);
      if (full) check('Trip is not in its file', /^The latest changes are not in the file\./.test(bars.Trip) || bars.Trip);
      await front('Fine.nm'); await flush();
      const named = (boxes, name) => boxes.filter(box => [shownAs[name], name, name === 'Trip' ? 'Field' : name].some(shown => (box.message + '\n' + box.detail).includes('"' + shown + '"'))).length, count = (from, list) => Object.fromEntries(list.map(name => [name, named(report.asked.slice(from), name)]));
      const all = (list, n) => Object.fromEntries(list.map(name => [name, n])), timers = async () => { for (const session of [...nmFiles.sessions().list(), ...nmFiles.projectSessions().list()]) void session.timedPack('debounce'); await pause(1500); };
      const later = end === 'window' ? [] : full ? ['RO.nm'] : ['RO.nm', 'Trip'], now = names.filter(name => name !== 'Fine.nm' && !later.includes(name));   // Save As… is offered for those when NoteMind ends
      if (end === 'tab') {
        for (const name of names) {
          await front(name); const from = report.asked.length; await js('asked=[];sure=true;void 0'); check(name + ' closes', await js('closeTab(activeTab)')); await pause(1500); // The tab that comes to the front instead may have a changed file too, and is asked about reading that again: not about closing.
          const texts = [...report.asked.slice(from).map(box => box.message).filter(text => !/^This file (?:changed outside|is no longer)/.test(text)), ...await js('asked')]; report.checks.push({what: name, ok: true, actual: texts});
          check(name + ' is asked about once', texts.length, name === 'Fine.nm' ? 0 : 1);
        }
        report.closing = true; report.done = true; write(); answer = 'Close without saving'; app.quit(); return;
      }
      const run = {window: () => win.close(), quit: () => app.quit(), update: () => { autoUpdater?.emit?.('before-quit-for-update'); win.close(); }}[end];
      for (const time of ['first', 'second']) {
        const from = report.asked.length; check(time + ' closing asks', await ended('Keep editing', run)); await pause(600);
        check(time + ' closing: once', count(from, now), all(now, 1)); check(time + ' closing: left to the other question', count(from, [...later, 'Fine.nm']), all([...later, 'Fine.nm'], 0));
        const after = report.asked.length; await timers(); check('nothing more is asked after the ' + time, report.asked.slice(after).map(box => box.message), []);
        await front('Late.nm'); check('Late.nm has its bar', await until(async () => /Another program changed it/.test(await bar() || ''), 8000));
      }
      fs.writeFileSync(path.join(root, 'last.json'), JSON.stringify({from: report.asked.length, names, shownAs, now, later})); report.closing = true; report.done = true; write(); await ended('Close without saving', run); await pause(1500); if (end === 'window') app.quit();
    }
    async function everyAgain() {
      if (end !== 'tab') {
        const last = JSON.parse(fs.readFileSync(path.join(root, 'last.json'), 'utf8')), boxes = JSON.parse(fs.readFileSync(path.join(root, 'a.json'), 'utf8')).asked.slice(last.from), first = boxes[0], text = box => box.message + '\n' + box.detail;
        const named = (list, name) => list.filter(box => [last.shownAs[name], name, name === 'Trip' ? 'Field' : name].some(shown => text(box).includes('"' + shown + '"'))).length;
        check('the last closing: once', Object.fromEntries([...last.now, ...last.later].map(name => [name, named(end === 'window' ? [first] : boxes, name)])), Object.fromEntries([...last.now, ...last.later].map(name => [name, 1])));
      }
      await pause(4000); if (end === 'tab') await open('Plain.md');   // its tab was closed: opening it brings the recovered draft
      const nmdoc = require('../src/archive/nm-document.cjs'), texts = [...(await js('(()=>{rememberCurrent();return tabs.map(tab=>tab.doc.text||"");})()'))];
      for (const name of fs.readdirSync(docs)) if (/\.nm$/.test(name)) texts.push((await nmdoc.read(at(name), {assets: 'inline'})).text); else if (/\.nmpr$/.test(name)) { const project = await require('../src/archive/nm-project.cjs').readContainer(at(name)); try { for (const entry of project.archive.entries) if (/document\.md$/.test(entry.name)) texts.push(String(await require('../src/archive/nm-zip.cjs').readEntry(project.archive, entry))); } finally { await project.archive.close(); } }
      check('what was typed is all there', ['Plain.md', 'RO.nm', 'Gone.nm', 'Changed.nm', 'Late.nm', 'Fine.nm', ...(full ? [] : ['Trip'])].filter(name => !texts.some(text => text.includes('typed ' + name))), []);
      check('no box shows a code or a folder', [...JSON.parse(fs.readFileSync(path.join(root, 'a.json'), 'utf8')).asked, ...report.asked].map(box => box.message + ' ' + box.detail).filter(text => /\bE[A-Z]{4,}\b|[\\/](?:docs|data)[\\/]/.test(text)), []); check('read again', texts.length > 5);
    }

    async function second() {
      check('nothing was left beside the files at the end', fs.readdirSync(docs).filter(name => /^\.~/.test(name)), []);
      await pause(1500); const base = JSON.parse(fs.readFileSync(path.join(root, 'base.json'), 'utf8')), back = {...(full ? {Note: 'Note.nm', Copy: 'Copy.md'} : {Plain: 'Plain.md'}), Never: 'Never.md', Edited: 'Edited.md', ...(full ? {} : {Held: 'Held.md'})};
      const restored = await dump(); report.restored = Object.keys(restored); for (const name of Object.values(back)) if (!restored[name]) await open(name); await pause(600); const now = await dump(); report.now = now; report.base = base; write();
      for (const name of Object.values(back)) {
        const tab = now[name], had = base[name]; if (!tab) { check(name + ' opens again', false); continue; }
        check(name + ': text', tab.text, had.text); // A .nm writes strokes in a form of its own; they are compared stroke by stroke below.
        const lost = Object.entries(had.hashes).filter(([asset]) => name !== 'Note.nm' || !/\.json$/.test(asset) || asset === 'assets/table.json').filter(([, hash]) => !Object.values(tab.hashes).includes(hash)).map(([asset]) => asset);
        check(name + ': pictures, files, strokes and marks', lost, /^(Never|Edited)/.test(name) && end !== 'window' && !(name === 'Edited.md' && lost.length === 0) ? [name.slice(0, -3) + '-pics/b.png'] : []);
        if (!/^(Never|Edited)/.test(name)) check(name + ': all of it could be read', [!!had.inventory, !!tab.inventory], [true, true]);
        if (had.inventory && tab.inventory && !/^(Never|Edited)/.test(name)) check(name + ': by kind', kinds.lostFrom(had.inventory, tab.inventory), []);
      }
      const closing = JSON.parse(fs.readFileSync(path.join(root, 'a.json'), 'utf8')).asked.filter(box => /"Note" are not in its file/.test(box.message));
      check('Note.nm: asked once before NoteMind ended', closing.map(box => box.answer), full ? [] : [end === 'quit' ? 'Save As…' : 'Keep for Next Start']); if (end === 'quit') check('and not again now', report.asked.filter(box => /"Note"/.test(box.message)), []);
      if (!full) {   // The file could not be changed: what was typed is offered at the start, and all of it is in the file it is saved as
        check('Note.nm: what was typed is saved as another file', await until(async () => fs.existsSync(at('Rescued.nm')), 15000)); await pause(500); const rescued = await require('../src/archive/nm-document.cjs').read(at('Rescued.nm'), {assets: 'inline'});
        check('Note.nm: text', rescued.text.trimEnd(), base['Note.nm'].text); check('Note.nm: by kind', kinds.lostFrom(base['Note.nm'].inventory, kinds.inventory(rescued)), []);
        await show('Plain.md'); check('the bar is there again', await until(async () => /latest changes are not in the file/.test(await bar() || ''), 9000)); }
    }
  });
});
require('../src/main/main.cjs');
setTimeout(() => { report.error ||= 'timed out'; write(); app.exit(2); }, 120000).unref();
