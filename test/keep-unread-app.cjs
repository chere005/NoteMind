// One way out of a tab that has a picture whose file cannot be read, with the real commands: what was asked, and how it ended. Started by
// keep-unread-app.test.cjs with a job in NOTEMIND_KEEP_JOB: {root, way}. Run by hand: NOTEMIND_KEEP_JOB='{…}' electron test/hidden-runner.cjs keep-unread-app
const {app, dialog, shell, autoUpdater, Menu, BrowserWindow} = require('electron'), fs = require('node:fs'), path = require('node:path'), {randomUUID} = require('node:crypto');
const kinds = require('./helpers/keep-kinds.cjs'), pause = require('./helpers/app-pause.cjs');
const {root, way} = JSON.parse(process.env.NOTEMIND_KEEP_JOB), docs = path.join(root, 'docs'), at = name => path.join(docs, name), J = JSON.stringify;
process.env.NOTEMIND_DATA = path.join(root, 'data'); process.env.NOTEMIND_HOME = path.join(root, 'home'); process.env.NOTEMIND_TEST_NO_PAD = '1';
fs.mkdirSync(docs, {recursive: true}); app.setPath('documents', root); app.disableHardwareAcceleration();
const report = {way, asked: [], out: {}}, write = () => fs.writeFileSync(path.join(root, 'report.json'), J(report, null, 1));
// The button each question is answered with, by what it offers; one that is not listed is cancelled.
let answers = ['Keep Draft', 'Delete Anyway', 'Reload Anyway', 'Reload from Disk', 'Keep as Draft'], ending = 'Keep editing', saveTo = null;
const answered = box => {
  const wanted = box.buttons?.includes('Close without saving') ? ending : answers.find(answer => box.buttons?.includes(answer)), index = box.buttons?.indexOf(wanted) ?? -1, response = index < 0 ? box.cancelId ?? 0 : index;
  report.asked.push({by: 'main', message: box.message, detail: box.detail, buttons: box.buttons, offered: box.buttons?.[box.defaultId ?? 0], answer: box.buttons?.[response]}); write(); return response;
};
dialog.showMessageBox = async (...args) => ({response: answered(args.at(-1)), checkboxChecked: false}); dialog.showMessageBoxSync = (...args) => answered(args.at(-1));
dialog.showSaveDialog = async () => ({canceled: !saveTo, filePath: saveTo || undefined}); dialog.showErrorBox = (title, text) => { report.asked.push({by: 'error', message: title, detail: text}); write(); }; shell.beep = () => {};
app.on('web-contents-created', (_, contents) => contents.on('dom-ready', () => contents.executeJavaScript('window.asked=[];window.confirm=text=>{window.asked.push(String(text));return true;};window.alert=()=>{};void 0').catch(() => {})));
const until = async (test, ms = 20000) => { for (const stop = Date.now() + ms; Date.now() < stop; await pause(100)) if (await test().catch(() => false)) return true; return false; };

let started = false;
app.on('browser-window-created', (_, win) => {
  if (started) return; started = true; win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    const js = source => win.webContents.executeJavaScript(source).catch(error => { throw Error(String(error?.message || error).split('\n')[0] + ' In: ' + source.slice(0, 200)); });
    const flush = () => js('NoteMindNotes.flush().then(()=>null,error=>error.message)'), lock = () => fs.chmodSync(at('Source.nm'), 0), unlock = () => fs.chmodSync(at('Source.nm'), 0o644);
    const write2 = (name, text, assets = {}) => require('../src/archive/nm-document.cjs').write({id: randomUUID(), text, meta: {}, assets}, at(name), {workRoot: path.join(root, 'seed')});
    const menu = label => { const find = items => { for (const item of items) { if (item.label === label) return item; const inside = item.submenu && find(item.submenu.items); if (inside) return inside; } return null; }; find(Menu.getApplicationMenu().items).click(undefined, win, undefined); };
    // Source.nm, whose picture the Notepad below shows. Its tab closes once that one has it, and then nobody can read it.
    const make = () => js(`(async()=>{const from=await window.notemind.openPath(${J(at('Source.nm'))}),was=new Set(tabs);await addTab(from);window.origin=tabs.find(tab=>!was.has(tab));const name=Object.keys(origin.doc.assets)[0];window.picture={name,assets:origin.doc.assets};})()`);
    const words = `'Words of '+NAME+'\\n\\n![p]('+picture.name+')\\n'`;
    const draft = name => js(`(()=>{addTab({path:null,text:${words.replace('NAME', J(name))},assets:NoteMindDocumentSync.copyAssets(picture.assets),manualTitle:true,title:${J(name)},dirty:true});window.subject=activeTab;NoteMindNotes.changed(activeTab,{scheduleSave:false});return activeTab.doc.id;})()`);
    // The same in a note with a file.
    const changed = async file => { await js(`(async()=>{await addTab(await window.notemind.openPath(${J(file)}));window.subject=activeTab;rememberCurrent();activeTab.doc.assets[picture.name]=NoteMindDocumentSync.copyAssets(picture.assets)[picture.name];activeTab.doc.text=${words.replace('NAME', "'file'")};activeTab.dirty=dirty=true;activeTab.hadImageAssets=true;source.value=activeTab.doc.text;NoteMindNotes.changed(activeTab,{scheduleSave:false});})()`); return js('subject.doc.id'); };
    const there = () => js('tabs.includes(subject)'), settled = async () => { await until(async () => !await there(), 6000); await pause(1200); return !await there(); };
    const held = id => js(`NoteMindNotes.api.openDraft(${J(id)}).then(doc=>({words:/^Words of /.test(doc.text),picture:Object.keys(doc.assets||{}).length}),error=>error.message)`);
    const button = () => js(`(()=>{const label=document.querySelector('#documentTabs [role=tab][aria-selected=true]');label.parentElement.querySelector('.close-tab').click();})()`);
    const tabMenu = async label => {
      const item = `[...([...document.querySelectorAll('[role=menu]')].pop()?.querySelectorAll('button')||[])].find(node=>node.textContent.trim()===${J(label)})`;
      await js(`(()=>{document.querySelector('#documentTabs [role=tab][aria-selected=true]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:300,clientY:60}));})()`);
      if (!await until(() => js(`!!${item}`), 8000)) throw Error('the menu of the tab has no ' + label); await js(`${item}.click();void 0`);
    };
    const questions = async () => { for (const text of await js('asked.splice(0)')) report.asked.push({by: 'page', message: text}); write(); };
    const end = async run => { const before = report.asked.length, shown = () => report.asked.slice(before).some(box => box.buttons?.includes('Close without saving')); win.show(); run(); await until(async () => shown() || win.isDestroyed() || !win.isVisible(), 25000); return shown(); };
    try {
      await until(() => js('!!window.NoteMindNotes?.ready')); await pause(400);
      await write2('Source.nm', '![p](assets/p.png)\n', {'assets/p.png': kinds.png(40, 90, 200).toString('base64')}); await write2('Note.nm', 'Start\n'); fs.writeFileSync(at('Note.md'), 'Start\n');
      const [what, kind] = way.split(' of '), files = {note: at('Note.nm'), markdown: at('Note.md')}, file = files[kind]; let id;
      await make();
      if (kind === 'project') {
        const nmproject = require('../src/archive/nm-project.cjs'), nmFiles = require('../src/archive/nm-open-files.cjs'); await nmproject.writeNew(at('Field.nmpr'));
        const project = await nmFiles.projectSessions().open(at('Field.nmpr')), made = await project.createNote({name: 'Trip', text: 'Start\n'}); await project.pack({reason: 'save'}); id = await changed(nmproject.notePath(project.file, typeof made === 'string' ? made : made.id));
      } else id = file ? await changed(file) : await draft('one');
      lock(); await js('closeTab(origin,{confirmed:true})');
      if (what !== 'close at once') { await flush(); report.out.known = await js('!!NoteMindNotes.unsaved(subject)?.unread'); }
      const out = report.out;
      if (/^close|^tab menu|^menu|^middle/.test(what)) {
        if (what === 'close, cancelled') { answers = []; await button(); await pause(1500); out.stays = await there(); answers = ['Keep Draft']; }
        if (what === 'close others') { await js(`(()=>{addTab({path:null,text:'Another',assets:{}});})()`); await flush(); await tabMenu('Close Other Tabs'); }
        else if (what === 'tab menu') await tabMenu('Close Tab');
        else if (what === 'middle click') await js(`(()=>{const node=document.querySelector('#documentTabs [role=tab][aria-selected=true]');node.parentElement.dispatchEvent(new MouseEvent('auxclick',{button:1,bubbles:true,cancelable:true}));})()`);
        else if (what === 'menu') menu('Close Tab'); else await button();
        out.closed = await settled();
        if (!out.closed) { await button(); out.closedSecond = await settled(); }
        out.kept = await held(id);
      }
      if (what === 'delete for good') { answers = ['Delete Permanently']; await button(); out.closed = await settled(); }
      if (/^delete(, cancelled| from the sidebar)?$/.test(what)) {
        if (what === 'delete, cancelled') answers = [];
        if (what === 'delete from the sidebar') await js(`void NoteMindNotes.trash({id:${J(id)},title:'one'},false).catch(error=>{window.refused=error.message;})`); else menu('Delete Notepad…');
        out.closed = await settled(); out.refused = await js('window.refused||null'); out.status = await js(`$('status').textContent`); if (file) out.file = fs.existsSync(file);
        out.deleted = await js(`NoteMindNotes.api.deleted().then(list=>list.length)`);
      }
      if (what === 'reload') {
        await js(`(()=>{addTab({path:null,text:'Another',assets:{}});})()`); await pause(300); fs.rmSync(file); if (kind === 'note') await write2('Note.nm', 'Newer\n'); else fs.writeFileSync(file, 'Newer\n');
        await js('void activateTab(subject)'); await until(async () => /Newer/.test(await js('subject.doc.text')), 8000); await pause(800);
        out.reloaded = await js('/Newer/.test(subject.doc.text)&&!subject.dirty'); out.status = await js(`$('status').textContent`);
        out.versions = await js(`(async()=>{const api=NoteMindNotes.api,out=[];for(const version of await api.versions(subject.doc.id))out.push(/^Words of /.test((await api.version(subject.doc.id,version.id)).text));return out.some(Boolean);})()`).catch(error => error.message);
      }
      if (what === 'keep as draft') { await js(`void window.notemind.trashEntry(${J(file)})`); await until(() => js('!subject.doc.path'), 8000); out.detached = await js('!subject.doc.path'); id = await js('subject.doc.id'); await flush(); await js('activateTab(subject)'); await pause(300); await button(); out.closed = await settled(); out.kept = await held(id); }
      if (what === 'save as') { answers = ['Save As…']; saveTo = at('Saved.nm'); await button(); out.closed = await settled(); out.saved = fs.existsSync(saveTo); out.status = await js(`$('status').textContent`); answers = ['Keep Draft']; if (!out.closed) { await button(); out.closedSecond = await settled(); } }
      if (what === 'readable again') { unlock(); await flush(); await flush(); out.unread = await js('!!NoteMindNotes.unsaved(subject)?.unread'); await button(); out.closed = await settled(); out.kept = await held(id); }
      await questions();
      if (['quit', 'window', 'update'].includes(what)) {
        const run = {window: () => win.close(), quit: () => app.quit(), update: () => { autoUpdater?.emit?.('before-quit-for-update'); win.close(); }}[what];
        // Quit and an update end the process: the test looks at its exit. The last window only goes back to Welcome, and NoteMind ends with the Quit after that.
        app.on('will-quit', () => { report.ended = true; unlock(); write(); });
        out.askedToEnd = await end(run); await pause(500); if (out.askedToEnd) { out.stays = win.isVisible() && await there(); out.kept = await held(id); ending = 'Close without saving'; write(); run(); }
        if (what !== 'window') return;
        out.hidden = await until(async () => !win.isDestroyed() && !win.isVisible(), 15000); await until(() => js('!!window.NoteMindNotes?.ready')); await pause(3000);
        out.welcome = BrowserWindow.getAllWindows().some(other => other !== win && /welcome/i.test(other.webContents.getURL())); out.askedAfter = report.asked.length; write(); app.quit(); return;
      }
      unlock(); report.done = true; write(); app.exit(0);
    } catch (error) { report.error = String(error?.stack || error); try { unlock(); } catch { /* it was never made */ } write(); app.exit(1); }
  });
});
require('../src/main/main.cjs');
setTimeout(() => { report.error ||= 'timed out'; write(); app.exit(2); }, 90000).unref();
