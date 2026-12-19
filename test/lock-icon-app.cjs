// Hidden app check of the lock beside password protected Notepads: the sidebar row, the tab, the Notepads list, File › Open Recent,
// the Welcome window and a protected project's name show it for a protected file and not for a plain one, and it follows a password
// that is set or removed without a reload.
// Run: node_modules/.bin/electron test/hidden-runner.cjs lock-icon-app   (NOTEMIND_LOCK_SHOTS=<folder> also writes screenshots)
const {app, BrowserWindow, Menu, dialog, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = require('./helpers/fixture-root.cjs').fixtureRoot('lock-icon-app');
const data = path.join(root, 'data'), notes = path.join(data, 'NoteMind'), make = path.join(root, 'make');
for (const dir of [path.join(data, 'workspaces'), notes, make]) fs.mkdirSync(dir, {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_TEST_NO_PAD = '1';
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_ORIGIN;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', path.join(root, 'Documents'));
app.disableHardwareAcceleration();
const shots = process.env.NOTEMIND_LOCK_SHOTS || '';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: [], dialogs: []};
const finish = code => {
  report.ok = code === 0;
  fs.writeFileSync(path.join('test-results', 'lock-icon-app.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(code);
};
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { try { if (await test()) return true; } catch {} } return false; };
const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };
const passwordWindow = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL()));
const answered = new Set();
const newPrompt = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && !answered.has(w) && /password\.html/.test(w.webContents.getURL()));
// A click that closes the prompt can destroy it before the script's reply arrives, so none is waited for.
const press = (run, button) => void run(`document.getElementById('${button}').click();true`).catch(() => {});
async function answer(values, button = 'ok') {
  check(await until(() => newPrompt() && !newPrompt().webContents.isLoading()), 'the password window is shown');
  const window = newPrompt(), run = code => window.webContents.executeJavaScript(code);
  await until(() => run("!!document.getElementById('title').textContent"));
  await run(`(()=>{const v=${JSON.stringify(values)};for(const [id,value] of Object.entries(v))document.getElementById(id).value=value;return true})()`);
  answered.add(window);
  press(run, button);
  check(await until(() => !passwordWindow()), 'the password window closes');
}
async function shot(window, name) {
  if (!shots) return;
  fs.mkdirSync(shots, {recursive: true});
  for (const theme of ['light', 'dark']) {
    nativeTheme.themeSource = theme;
    await pause(600);
    await window.webContents.capturePage();
    await pause(200);
    fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await window.webContents.capturePage()).toPNG());
  }
  nativeTheme.themeSource = 'system';
  await pause(300);
}
setTimeout(() => { report.error = 'stopped after ' + report.checks.at(-1); finish(1); }, 110000).unref();

const PROTECTED = path.join(notes, 'Salaries and reviews for everyone on the team, kept private until the next quarter.nm');
const PLAIN = path.join(notes, 'Weekly plan.nm');
const SHORT = path.join(notes, 'Diary.nm');
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1240, 760);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const run = code => w.webContents.executeJavaScript(code);
    const command = id => w.webContents.send('menu:command', id);
    // The lock of a sidebar row, a tab and a list row: [present, its accessible name, its tooltip].
    const rowLock = file => run(`(()=>{const row=[...document.querySelectorAll('#sidebarTree .note-row')].find(r=>r.dataset.path===${JSON.stringify(file)});if(!row)return null;const all=row.querySelectorAll('.lock-badge'),lock=all[0];return [all.length,lock?.getAttribute('role')||'',lock?.getAttribute('aria-label')||'',lock?.title||'',!!lock?.closest('.note-title-line')]})()`);
    const tabLock = file => run(`(()=>{const i=tabs.findIndex(t=>t.doc.path===${JSON.stringify(file)});if(i<0)return null;const tab=document.querySelectorAll('#documentTabs .document-tab')[i],lock=tab?.querySelector('.lock-badge');return [tab?.querySelectorAll('.lock-badge').length??-1,lock?.getAttribute('aria-label')||'',tab?.querySelector('.name').textContent||'']})()`);
    const recentItem = (menu, file) => { const item = Menu.getApplicationMenu().items.find(i => i.label === menu).submenu.items.find(i => i.label === 'Open Recent').submenu.items.find(i => i.label === path.basename(file)); return item ? {icon: !!item.icon && !item.icon.isEmpty() && item.icon.toBitmap().some((v, i) => i % 4 === 3 && v > 0), width: item.icon && !item.icon.isEmpty() ? item.icon.getSize().width : 0, toolTip: item.toolTip || ''} : null; };
    // Closes the open dialog and waits until it has left the page. Chromium fires a dialog's close event (which removes
    // it) with the next rendered frame, and a hidden window renders one only when asked, so ask for frames meanwhile.
    const closeDialog = async () => check(await run(`(()=>{const d=document.querySelector('dialog[open]');if(!d)return true;d.close();return new Promise(done=>{const end=Date.now()+5000,look=()=>d.isConnected&&Date.now()<end?requestAnimationFrame(look):done(!d.isConnected);requestAnimationFrame(look);})})()`), 'the dialog closes and leaves the page');
    const recentNames = menu => Menu.getApplicationMenu().items.find(i => i.label === menu).submenu.items.find(i => i.label === 'Open Recent').submenu.items.map(i => i.label);
    try {
      check(await until(() => run('!!window.NoteMindNotes?.ready')), 'the window is ready');
      await run('window.confirm=()=>true;true');
      const seal = require('../src/archive/nm-seal.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
      const maker = new NmSessions({workRoot: make, setTimer: () => null, clearTimer: () => {}, tempDirectory: root});
      for (const [file, text] of [[PROTECTED, '# Salaries\n\nprivate figures\n'], [PLAIN, '# Weekly plan\n\nMonday: review\n'], [SHORT, '# Diary\n\nentry\n']])
        await maker.save({id: require('node:crypto').randomUUID(), text, meta: {}, assets: {}}, file, {pack: true});
      await maker.closeAll();
      for (const file of [PROTECTED, SHORT]) await seal.rewrite(file, await seal.create('open sesame'));
      seal.forgetAll();
      check(fs.readFileSync(PROTECTED).subarray(0, 6).toString() === 'NMSEAL' && fs.readFileSync(PLAIN).subarray(0, 2).toString() === 'PK', 'one plain and two protected Notepads on disk');
      // Drafts made at start would push the rows down; the window keeps only the placeholder.
      await run('for(const tab of [...tabs])if(!tab.doc.path&&!tab.placeholder)closeTab(tab,{confirmed:true});true');

      // The sidebar knows from the library (the folder scan reads each file's first bytes only).
      check(await until(async () => (await rowLock(PROTECTED))?.[0] === 1 && (await rowLock(SHORT))?.[0] === 1), 'the protected rows show a lock');
      check(JSON.stringify(await rowLock(PROTECTED)) === JSON.stringify([1, 'img', 'Password protected', 'Password protected', true]), 'an image named Password protected, with that tooltip, beside the name');
      check((await rowLock(PLAIN))?.[0] === 0, 'the plain row shows none');
      check(await run(`(()=>{const row=[...document.querySelectorAll('#sidebarTree .note-row')].find(r=>r.dataset.path===${JSON.stringify(PROTECTED)});const title=row.querySelector('.title').getBoundingClientRect(),lock=row.querySelector('.lock-badge').getBoundingClientRect(),own=row.getBoundingClientRect();const text=row.querySelector('.title');return title.width>40&&lock.width>=10&&lock.left>=title.right-1&&lock.right<=own.right+1&&lock.top-title.top<6&&(text.scrollWidth>text.clientWidth||text.scrollHeight>text.clientHeight)})()`), 'a long name is clipped and the lock stays visible after it, on its first line');
      check(await run(`(()=>{const row=[...document.querySelectorAll('#sidebarTree .note-row')].find(r=>r.dataset.path===${JSON.stringify(PROTECTED)});return getComputedStyle(row.querySelector('.lock-badge')).color===getComputedStyle(row.querySelector('.row-icon')).color})()`), 'in the colour of the row icon');
      await shot(w, 'sidebar');

      // A password set on an open plain Notepad: its row and tab show the lock at once, and Open Recent too.
      await run(`openPathRequest(${JSON.stringify(PLAIN)}).then(()=>true)`);
      check(await until(async () => (await tabLock(PLAIN))?.[0] === 0), 'the plain Notepad opens, its tab without a lock');
      await pause(800);
      check(await until(() => recentItem('File', PLAIN) && !recentItem('File', PLAIN).icon), 'Open Recent lists it without a lock');
      command('notePassword');
      await answer({password: 'new words', confirm: 'new words'});
      check(await until(async () => /Password set/.test(await run("$('status').textContent"))), 'the password is set');
      check(await until(async () => (await rowLock(PLAIN))?.[0] === 1, 3000), 'its sidebar row shows the lock without a reload');
      check(await until(async () => (await tabLock(PLAIN))?.[0] === 1, 3000), 'its tab shows the lock');
      check((await tabLock(PLAIN))[1] === 'Password protected' && (await tabLock(PLAIN))[2] === 'Weekly plan', 'the tab keeps its name, the lock is named');
      check(await until(() => recentItem('File', PLAIN)?.icon && recentItem('File', PLAIN).toolTip === 'Password protected', 3000), 'Open Recent shows the lock');
      await shot(w, 'password-set');

      command('notePassword');
      await answer({current: 'new words'}, 'remove');
      check(await until(async () => /Password removed/.test(await run("$('status').textContent"))), 'the password is removed');
      check(await until(async () => (await rowLock(PLAIN))?.[0] === 0, 3000), 'its sidebar row loses the lock');
      check(await until(async () => (await tabLock(PLAIN))?.[0] === 0, 3000), 'its tab loses the lock');
      check((await tabLock(PLAIN))[2] === 'Weekly plan', 'and keeps its name');
      check(await until(() => recentItem('File', PLAIN) && !recentItem('File', PLAIN).icon, 3000), 'Open Recent loses the lock');
      check((await rowLock(PROTECTED))?.[0] === 1, 'the other protected rows keep theirs');

      // A protected Notepad opened with its password: its tab shows the lock, a plain tab beside it does not.
      const opened = run(`openPathRequest(${JSON.stringify(PROTECTED)}).then(()=>'opened',error=>error.message)`);
      await answer({password: 'open sesame'});
      check(await opened === 'opened', 'the protected Notepad opens with its password');
      check(await until(async () => (await tabLock(PROTECTED))?.[0] === 1), 'its tab shows the lock');
      check((await tabLock(PLAIN))?.[0] === 0, 'the plain tab still has none');
      check(await run(`(()=>{const i=tabs.findIndex(t=>t.doc.path===${JSON.stringify(PROTECTED)}),tab=document.querySelectorAll('#documentTabs .document-tab')[i],label=tab.querySelector('.tab-label').getBoundingClientRect(),lock=tab.querySelector('.lock-badge').getBoundingClientRect(),button=tab.querySelector('.name').getBoundingClientRect();return lock.width>=9&&lock.left>=label.right-1&&lock.right<=button.right+1&&tab.querySelector('.tab-label').scrollWidth>tab.querySelector('.tab-label').clientWidth})()`), 'a long tab name is clipped and its lock stays visible');
      check(await until(() => recentItem('File', PROTECTED)?.icon, 3000), 'Open Recent shows the lock for it');
      check(!recentItem('File', PLAIN).icon && recentItem('File', PLAIN).width === recentItem('File', PROTECTED).width && recentItem('File', PLAIN).width > 0 && !recentItem('File', PLAIN).toolTip, 'the plain entry beside it has a clear image of the same size, so the names line up');
      await shot(w, 'tabs');

      // The Notepads list.
      await run('window.NoteMindLibrary.library().then(()=>true)');
      check(await until(() => run(`[...document.querySelectorAll('.notes-record-open')].length>=3`)), 'the Notepads list opens');
      const listed = await run(`[...document.querySelectorAll('.notes-record-open')].map(b=>[b.querySelector('strong').textContent,b.querySelectorAll('strong .lock-badge[aria-label="Password protected"]').length])`);
      check(listed.filter(([name, locks]) => /^(Salaries|Diary)/.test(name) && locks === 1).length === 2 && listed.filter(([name, locks]) => /^Weekly plan/.test(name) && locks === 0).length === 1, 'the Notepads list shows the lock for the protected ones only: ' + JSON.stringify(listed));
      await shot(w, 'notepads-list');
      await closeDialog();

      // The Welcome window lists the recent files.
      Menu.getApplicationMenu().items.find(i => i.label === 'Help').submenu.items.find(i => i.label === 'Welcome Screen').click();
      const start = () => BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && /welcome\.html/.test(x.webContents.getURL()));
      check(await until(() => start() && !start().webContents.isLoading()), 'the Welcome window opens');
      const welcome = start(), inStart = code => welcome.webContents.executeJavaScript(code);
      check(await until(() => inStart(`!!document.querySelector('[data-start=files] [data-start=row]')`)), 'it lists recent files');
      const rows = await inStart(`[...document.querySelectorAll('[data-start=files] [data-start=row]')].map(r=>[r.dataset.path,r.querySelectorAll('[data-start=lock][role=img][aria-label="Password protected"][title="Password protected"]').length])`);
      check(rows.some(([file, locks]) => file === PROTECTED && locks === 1) && rows.some(([file, locks]) => file === PLAIN && locks === 0), 'the Welcome window shows the lock for the protected file only: ' + JSON.stringify(rows));
      welcome.setContentSize(780, 520);
      await shot(welcome, 'welcome');
      welcome.close();

      // The open protected Notepad renamed: Open Recent, the sidebar and the Notepads list follow it, with the lock.
      const RENAMED = path.join(notes, 'Reconciliation.nm');
      check(await run(`window.notemind.renameEntry(${JSON.stringify(PROTECTED)},'Reconciliation.nm').then(to=>{window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:{from:${JSON.stringify(PROTECTED)},to}}));return to})`) === RENAMED, 'the protected Notepad is renamed');
      check(await until(() => recentItem('File', RENAMED)?.icon && recentItem('File', RENAMED).toolTip === 'Password protected', 3000), 'Open Recent lists the new name with the lock');
      check(!recentNames('File').includes(path.basename(PROTECTED)), 'and not the old name: ' + JSON.stringify(recentNames('File')));
      check(await until(async () => (await rowLock(RENAMED))?.[0] === 1, 5000), 'the sidebar row under the new name has the lock');
      await run('window.NoteMindLibrary.library().then(()=>true)');
      check(await until(() => run(`[...document.querySelectorAll('.notes-record-open')].length>=3`)), 'the Notepads list opens again');
      const relisted = await run(`[...document.querySelectorAll('.notes-record-open')].map(b=>[b.querySelector('strong').textContent,b.querySelectorAll('strong .lock-badge').length])`);
      check(relisted.some(([name, locks]) => name === 'Reconciliation' && locks === 1) && !relisted.some(([name]) => /^Salaries/.test(name)), 'the Notepads list shows the new name with the lock: ' + JSON.stringify(relisted));
      await shot(w, 'renamed');
      await closeDialog();

      // A protected project: the lock follows its name at the foot of the sidebar.
      const nmproject = require('../src/archive/nm-project.cjs'), {ProjectSessions} = require('../src/archive/nm-project-session.cjs');
      const projectFile = path.join(root, 'Board minutes and hiring plans for the whole of next year.nmpr');
      await nmproject.writeNew(projectFile);
      const build = new ProjectSessions({workRoot: make, setTimer: () => null, clearTimer: () => {}, tempDirectory: root});
      const project = await build.open(projectFile), id = await project.createNote({name: 'Hiring plan'});
      await (await project.openNote(id)).applyDocument({id, text: '# Hiring plan\n\nroles\n', meta: {}, assets: {}});
      await build.closeAll();
      await seal.rewrite(projectFile, await seal.create('board'));
      seal.forgetAll();
      const workspaces = require('../src/main/workspaces.cjs');
      fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(await workspaces.readProject(projectFile, {id: 'protected-project'})));
      w.webContents.reload();
      await answer({password: 'board'});
      check(await until(async () => /Hiring plan/.test(await run('document.body.innerText'))), 'the unlocked project lists its note');
      check(await until(() => run(`document.querySelectorAll('#projectMenu .lock-badge[aria-label="Password protected"]').length===1`)), 'the project name shows the lock');
      check(await run(`(()=>{const menu=document.getElementById('projectMenu'),name=menu.querySelector('.project-name').getBoundingClientRect(),lock=menu.querySelector('.lock-badge').getBoundingClientRect(),box=menu.getBoundingClientRect();return lock.width>=10&&lock.left>=name.right-1&&lock.right<=box.right+1})()`), 'after the name, inside the button');
      await shot(w, 'project');
      finish(0);
    } catch (error) {
      report.error = error.stack;
      try { if (shots) fs.writeFileSync(path.join(shots, 'failure.png'), (await w.webContents.capturePage()).toPNG()); } catch {}
      finish(1);
    }
  });
});
require('../src/main/main.cjs');
require('./disable-native-pen.cjs');
