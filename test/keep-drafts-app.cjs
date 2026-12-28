// Hidden app check: a start after a crash. The unsaved text of a file that is gone is in the sidebar and opens; changes answered with Later are asked
// about once, their tab says that they wait, and asked for there they are in the file and in the tab.
// Run: node_modules/.bin/electron test/hidden-runner.cjs keep-drafts-app
const {app, dialog} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = require('./helpers/fixture-root.cjs').fixtureRoot('keep-drafts');
const data = path.join(root, 'data'), notes = path.join(root, 'Documents', 'NoteMind'), file = path.join(notes, 'Note.nm'), other = path.join(notes, 'Other.nm'), held = path.join(notes, 'Held.md');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
fs.mkdirSync(data, {recursive: true});
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
app.setPath('documents', path.join(root, 'Documents'));
app.disableHardwareAcceleration();
const report = {root, checks: [], dialogs: []}, pause = require('./helpers/app-pause.cjs');
let answer = 'Later';
dialog.showErrorBox = (title, content) => { report.dialogs.push(title + ' ' + content); };
dialog.showMessageBox = async (...args) => { const options = args.at(-1); report.dialogs.push(options.message); return {response: Math.max(0, options.buttons.indexOf(answer))}; };
const finish = code => { fs.mkdirSync('test-results', {recursive: true}); fs.writeFileSync(path.resolve('test-results', 'keep-drafts-app.json'), JSON.stringify(report, null, 2)); app.exit(code); };
(async () => {
  const nmdoc = require('../src/archive/nm-document.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs'), {LOCK_NAME} = require('../src/archive/nm-working.cjs'), {NotesStore} = require('../src/main/notes-store.cjs');
  for (const [target, id] of [[file, '1'], [other, '2']]) await nmdoc.write({id: '0000000' + id + '-1111-4111-8111-111111111111', text: 'older words\n', assets: {}, meta: {}}, target, {workRoot: path.join(root, 'w')});
  // What a crash leaves: a working copy with more in it, and the list of tabs.
  const store = new NotesStore(path.join(data, 'notes-library'), path.join(data, 'note-recovery')), sessions = new NmSessions({workRoot: nmdoc.defaultWorkRoot()}), {session, doc} = await sessions.openDocument(file);
  await sessions.save({...doc, text: 'newer words\n'}, file); session.clearTimers(); session.closed = true; fs.rmSync(path.join(session.folder, LOCK_NAME), {force: true}); sessions.forget(session);
  const tabs = [];
  for (const target of [other, file]) { const {id} = await store.draft({...await nmdoc.read(target), path: target, dirty: false}); tabs.push({id, path: target, visual: true}); }
  await store.draft({path: held, text: '# Held\n\ntyped later\n\n![p](Held.assets/p.png)\n', meta: {}, assets: {'Held.assets/p.png': PNG}, dirty: true});
  await store.session({tabs, active: tabs[1].id});
  app.once('browser-window-created', (_, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, probe) => { for (let i = 0; i < 300; i++) { if (await probe()) return check(true, label); await pause(100); } check(false, label); };
      const bar = () => js(() => { const box = document.getElementById('waitingNotice'); return !!box && box.getBoundingClientRect().height > 0; });
      const show = target => js(target => Promise.resolve(activateTab(tabs.find(tab => tab.doc.path === target))).then(() => 0), target);
      try {
        await until('both tabs come back', () => js(() => NoteMindNotes.ready && tabs.length === 2 && !!activeTab?.doc.path));
        await pause(4000);
        await show(file);
        check(await js(() => currentText().includes('older words')), 'the tab has the text of the file');
        check(report.dialogs.length === 1, 'asked once: ' + JSON.stringify(report.dialogs));
        check(await bar(), 'the tab says that newer changes wait');
        await show(other); check(!await bar(), 'the other tab does not');
        await show(file); check(await bar(), 'and it says so again');
        await js(() => { document.querySelector('#waitingNotice button').click(); });
        await until('it asks again', () => report.dialogs.length === 2);
        await pause(500); check(await bar() && await js(() => currentText().includes('older words')), 'Later leaves it as it is');
        answer = 'Recover';
        await js(() => { document.querySelector('#waitingNotice button').click(); });
        await until('the tab has the newer words', () => js(() => currentText().includes('newer words')));
        check(!await bar(), 'nothing waits any more');
        check(report.dialogs.length === 3, 'one question each time: ' + JSON.stringify(report.dialogs));
        check(await js(() => tabs.length === 2), 'in the same tab');
        await js(() => { switchMode(true); rich.focus(); document.execCommand('insertText', false, 'TYPED '); });
        await js(() => NoteMindNotes.saveActive().then(() => 0));
        const text = (await nmdoc.read(file)).text; check(/newer words/.test(text) && /TYPED/.test(text), 'and it goes on from there: ' + text);
        const title = 'Unsaved changes to "Held.md"';
        await until('the sidebar lists the text whose file is gone', () => js(title => document.getElementById('sidebarTree').textContent.includes(title), title));
        await js(title => { [...document.querySelectorAll('#sidebarTree *')].reverse().find(node => node.textContent.trim() === title).click(); }, title);
        await until('it opens with its text', () => js(() => currentText().includes('typed later')));
        await until('and with its picture', () => js(() => !doc.path && Object.keys(doc.assets).length === 1 && rich.querySelector('img')?.naturalWidth === 1));
        report.ok = true; finish(0);
      } catch (error) {
        report.ok = false; report.error = error.stack + '\nstatus: ' + await js(() => document.getElementById('status').textContent).catch(() => ''); finish(1);
      }
    });
  });
  require(path.resolve('src', 'main', 'main.cjs'));
  setTimeout(() => { report.ok = false; report.error = 'the check did not end'; finish(1); }, 600000).unref();
})().catch(error => { report.ok = false; report.error = error.stack; finish(1); });
