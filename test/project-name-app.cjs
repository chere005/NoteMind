// Hidden app check of a protected project's name (docs/NM-FORMAT-v2.md sections 8.2 and 11). One phase per NoteMind process,
// as the app has one per window: `create` makes a protected project in the New Project window; `window` is the process the app
// started for it; `ordinary` sets and removes the password of a project with an open, edited note, typing while each runs;
// `lock` ends the eight hours after a password was set in its window, then types while a note is read again after Remove;
// `quit` quits in the second in which the password is set and `again` is the start after that.
// Run through project-name-app.test.cjs, which sets NOTEMIND_NAME_ROOT and NOTEMIND_NAME_PHASE.
const childProcess = require('node:child_process'), {EventEmitter} = require('node:events');
const fs = require('node:fs'), path = require('node:path');
const root = process.env.NOTEMIND_NAME_ROOT, phase = process.env.NOTEMIND_NAME_PHASE, shots = process.env.NOTEMIND_SHOTS || '';
const data = path.join(root, 'data'), documents = path.join(root, 'documents'), folder = process.env.NOTEMIND_NAME_FOLDER || documents;
const {found} = require('./helpers/name-scan.cjs');
// A password change that takes a moment, so that text arrives while it runs.
if (phase === 'ordinary') {
  const seal = require('../src/archive/nm-seal.cjs'), rewrite = seal.rewrite;
  seal.rewrite = async (...args) => { await new Promise(resolve => setTimeout(resolve, 2000)); return rewrite(...args); };
}
const spawned = [];
// Project windows and the Welcome screen are started as processes: recorded here, never run.
childProcess.spawn = (command, args, options) => {
  spawned.push({args, env: options.env});
  const child = Object.assign(new EventEmitter(), {pid: 999999, unref() {}});
  setImmediate(() => child.emit('spawn'));
  return child;
};
const {app, BrowserWindow, dialog, ipcMain, nativeTheme, powerMonitor, Menu, session} = require('electron');
// Text that arrives while the window waits for a file it reads again.
let reading = null;
if (phase === 'lock') {
  const handle = ipcMain.handle;
  ipcMain.handle = function (name, job) { return handle.call(this, name, name !== 'open-path-fresh' ? job : async (...args) => { const value = await job(...args); await reading?.(); return value; }); };
}
process.env.NOTEMIND_TEST_NO_PAD = '1';
process.env.NOTEMIND_NO_WELCOME_HANDOFF = '1';
process.env.NOTEMIND_LAUNCH_ARGS = '["."]';   // a test script has none of its own; nothing is started anyway
delete process.env.NOTEMIND_UPDATE_API;
if (phase === 'create') { process.env.NOTEMIND_DATA = data; delete process.env.NOTEMIND_HOME; delete process.env.NOTEMIND_WORKSPACE_STARTED; }
app.setPath('documents', documents);
app.disableHardwareAcceleration();
const MARK = 'Zyzzyva-marker', NEXT = 'Quokka-marker', PASSWORD = 'correct horse';
const LONG = path.join(documents, ...Array.from({length: 7}, (_, i) => 'A folder with a rather long name ' + i));
const pause = require('./helpers/app-pause.cjs');
const report = {checks: []};
const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name.replaceAll(MARK, 'first').replaceAll(NEXT, 'second')); };
const until = async (label, read, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { try { const value = await read(); if (value) return value; } catch {} } throw Error('Timed out waiting for ' + label); };
let closing = false;
const finish = async error => {
  if (closing) return; closing = true;
  report.ok = !error; if (error) report.error = String(error.stack || error);
  fs.writeFileSync(path.join('test-results', 'project-name-app.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (error) return app.exit(1);
  session.defaultSession.flushStorageData();
  app.quit();
};
setTimeout(() => void finish(Error('stopped after ' + report.checks.at(-1))), 600000).unref();
dialog.showSaveDialog = async () => { throw Error('the system save dialog is not used'); };
dialog.showMessageBox = async (owner, options) => ({response: (options || owner).cancelId ?? 0});
dialog.showOpenDialog = async () => ({canceled: false, filePaths: [LONG]});

const prompts = new Set();
const prompt = async () => {
  const window = await until('the password window', () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && !prompts.has(w) && /password\.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()));
  const run = code => window.webContents.executeJavaScript(code);
  await until('its title', () => run("!!document.getElementById('title').textContent"));
  return {window, run, title: () => run("document.getElementById('title').textContent"),
    fill: values => run(`(()=>{for(const [id,value] of Object.entries(${JSON.stringify(values)})){const e=document.getElementById(id);e.value=value;e.dispatchEvent(new Event('input'));}return true})()`),
    press: button => { if (button !== 'choose') prompts.add(window); void run(`document.getElementById('${button}').click();true`).catch(() => {}); },
    // A button that keeps the window open (a refusal, the folder chooser).
    click: button => run(`document.getElementById('${button}').click();true`)};
};
const shot = async (window, name) => {
  if (!shots) return;
  // A hidden page has no focus: emulated, so the focus ring is drawn as it is on screen.
  const debug = window.webContents.debugger;
  if (!debug.isAttached()) { debug.attach(); await debug.sendCommand('Emulation.setFocusEmulationEnabled', {enabled: true}); }
  for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(350); fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await window.webContents.capturePage()).toPNG()); }
  nativeTheme.themeSource = 'system';
};

app.once('browser-window-created', (_, win) => {
  win.setContentSize(1200, 820);
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', async () => {
    const js = code => win.webContents.executeJavaScript(code);
    const command = id => win.webContents.send('menu:command', id);
    const label = () => js("document.querySelector('#projectMenu .project-name')?.textContent");
    const status = () => js("$('status').textContent");
    const stored = () => js("JSON.stringify({...localStorage})");
    const named = () => Menu.getApplicationMenu().items.flatMap(function walk(item) { return [item.label, item.sublabel, ...(item.submenu?.items.flatMap(walk) || [])]; }).join('\n');
    const newNote = async text => {
      await js("$('new').click();true");
      await until('the new note', () => js("/\\.nmpr[\\\\/]notes[\\\\/]/.test(doc.path||'')"));
      await js(`rich.focus();document.execCommand('insertText',false,${JSON.stringify(text)});true`);
    };
    const newNote0 = async text => {
      await js(`rich.focus();document.execCommand('insertText',false,${JSON.stringify(text)});true`);
    };
    const passwordWindows = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL()));
    try {
      await until('the window', () => js('!!window.NoteMindNotes?.ready'));
      if (phase === 'create') {
        command('projectNew');
        let ask = await prompt();
        check(await ask.title() === 'New Project', 'New Project opens NoteMind\'s own window');
        check(await ask.run("document.activeElement.id==='name'&&document.activeElement.value==='Project'&&document.activeElement.selectionEnd===7"), 'the name is prefilled, selected and focused');
        check(await ask.run("document.getElementById('confirm').disabled&&getComputedStyle(document.getElementById('note')).visibility==='hidden'"), 'Repeat password waits for a password');
        const layout = () => ask.run("JSON.stringify([...document.querySelectorAll('input,#folder,button:not([hidden])')].map(e=>e.getBoundingClientRect().top))");
        const before = await layout();
        await shot(ask.window, 'new-empty');
        await ask.fill({password: PASSWORD});
        check(await ask.run("!document.getElementById('confirm').disabled&&getComputedStyle(document.getElementById('note')).visibility==='visible'"), 'the note shows once a password is typed');
        check(await layout() === before, 'and nothing moves');
        await shot(ask.window, 'new-password');
        await ask.click('ok');
        await until('the mismatch', () => ask.run("document.getElementById('error').textContent==='The passwords do not match.'"));
        check(await ask.run(`document.getElementById('password').value===${JSON.stringify(PASSWORD)}`), 'an error keeps what was typed');
        check(await layout() === before, 'and moves nothing');
        await shot(ask.window, 'new-error');
        await ask.click('choose');
        await until('the chosen folder', () => ask.run(`document.getElementById('folder').textContent===${JSON.stringify(LONG)}`));
        await ask.fill({name: 'A very long project name that keeps going well past the width of the window it is typed into', password: ''});
        await shot(ask.window, 'new-long');
        await ask.fill({name: 'bad/' + 'name '.repeat(30)});
        await ask.click('ok');
        await until('the refusal', () => ask.run("/special characters/.test(document.getElementById('error').textContent)"));
        await shot(ask.window, 'new-long-error');
        ask.press('cancel');
        await until('the window to close', () => !BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL())));
        check(!spawned.length, 'Cancel makes nothing');
        // Undo in that window is its own, and the command again does not open a second one.
        await newNote0('Words behind');
        command('projectNew');
        ask = await prompt();
        await ask.run("document.execCommand('insertText',false,'Typed over');true");
        const item = label => Menu.getApplicationMenu().items.find(i => i.label === 'Edit').submenu.items.find(i => i.label === label);
        item('Undo').click({}, ask.window);
        await until('the name field to undo', () => ask.run("document.getElementById('name').value==='Project'"), 60000);
        item('Redo').click({}, ask.window);
        await until('the name field to redo', () => ask.run("document.getElementById('name').value==='Typed over'"), 60000);
        await pause(500);
        check(await js("rich.innerText.includes('Words behind')"), 'the note behind keeps its text');
        command('projectNew');
        await pause(1500);
        check(BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL())).length === 1, 'there is one New Project window');
        ask.press('cancel');
        await until('the window to close', () => !BrowserWindow.getAllWindows().some(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL())));
        command('projectNew');
        ask = await prompt();
        const folder = await ask.run("document.getElementById('folder').textContent");
        check(folder.startsWith(root), 'the default folder is in the disposable data: ' + folder);
        await ask.fill({name: MARK, password: PASSWORD, confirm: PASSWORD});
        await ask.run("document.getElementById('form').requestSubmit();true").catch(() => {});
        prompts.add(ask.window);
        await until('the project window to start', () => spawned.length);
        const {args, env} = spawned[0];
        check(![...args, ...Object.values(env)].some(value => value.includes(MARK) || value.includes(PASSWORD)), 'neither name nor password reaches the new process');
        check(fs.existsSync(path.join(folder, 'Protected Project.nmpr')), 'the file has the neutral name');
        fs.writeFileSync(path.join(root, 'next.json'), JSON.stringify({NOTEMIND_DATA: env.NOTEMIND_DATA, NOTEMIND_HOME: env.NOTEMIND_HOME, NOTEMIND_WORKSPACES: env.NOTEMIND_WORKSPACES, NOTEMIND_WORKSPACE_STARTED: env.NOTEMIND_WORKSPACE_STARTED, NOTEMIND_ORIGIN: env.NOTEMIND_ORIGIN}));
      } else if (phase === 'window') {
        let ask = await prompt();
        check(await ask.title() === 'Password for “Protected Project”', 'the unlock window has the neutral name');
        check(await label() === 'Protected Project', 'and so has the locked project');
        await shot(ask.window, 'unlock');
        await ask.fill({password: 'wrong'});
        await ask.click('ok');
        await until('the refusal', () => ask.run("!!document.getElementById('error').textContent"));
        await shot(ask.window, 'unlock-error');
        // Anything that lists the project again while the window is open waits for the same answer.
        await js("window.dispatchEvent(new Event('notemind-protection'));true");
        await pause(500);
        await ask.fill({password: PASSWORD});
        ask.press('ok');
        await until('the name after unlocking', async () => await label() === MARK);
        check(true, 'the sidebar foot names the unlocked project');
        await newNote('Field Report');
        await js("$('save').click();true");
        await until('the tab tooltip', () => js(`document.querySelector('#documentTabs .tab.selected .name').title===${JSON.stringify(MARK + ' › Field Report')}`));
        check(await js(`document.title.includes(${JSON.stringify(MARK)})`), 'window title and tab tooltip name it');
        await shot(win, 'unlocked');
        await js(`window.__asked=[];window.__prompt=window.notemindPrompt;window.notemindPrompt=async(title,value)=>{__asked.push(value);return ${JSON.stringify(NEXT)};};true`);
        // The new name takes a moment to reach the file. Project Password asked for meanwhile waits for it, and then names the project.
        const {ProjectSession} = require('../src/archive/nm-project-session.cjs'), pack = ProjectSession.prototype.pack;
        let writing = false, write; const held = new Promise(resolve => { write = resolve; });
        ProjectSession.prototype.pack = async function (...args) { if (this.project.name === NEXT) { writing = true; await held; } return pack.apply(this, args); };
        command('projectRename');
        await until('the rename to reach the file', () => writing);
        // A second rename that is refused does not end that wait, and choosing Project Password again, then or while its window is open, opens no second one.
        await js("window.notemindPrompt=async()=>'bad/name';true");
        command('projectRename');
        await until('the second name to be refused', async () => /special characters/.test(await status()));
        command('projectPassword');
        command('projectPassword');
        await pause(1500);
        check(!passwordWindows().some(w => !prompts.has(w)), 'the password window waits for a rename that is being written');
        write(); ProjectSession.prototype.pack = pack;
        ask = await prompt();
        check(await ask.title() === 'Password for “' + NEXT + '”', 'managing the password names it');
        command('projectPassword');
        await pause(1500);
        check(passwordWindows().filter(w => !prompts.has(w)).length === 1, 'and there is one password window');
        await shot(ask.window, 'manage');
        ask.press('cancel');
        await until('the new name', async () => await label() === NEXT && await js(`document.title.includes(${JSON.stringify(NEXT)})`));
        check(await js(`__asked[0]===${JSON.stringify(MARK)}`), 'Rename offers the real name');
        await until('the tooltip to follow', () => js(`document.querySelector('#documentTabs .tab.selected .name').title.startsWith(${JSON.stringify(NEXT)})`));
        check(fs.existsSync(path.join(data, 'NoteMind', 'Protected Project.nmpr')), 'the file keeps its neutral name');
        let suggested = null;
        dialog.showSaveDialog = async (owner, options) => { suggested = options.defaultPath; return {canceled: true}; };
        command('projectSaveAs');
        await until('the Save Project As dialog', () => suggested);
        check(suggested === path.join(data, 'NoteMind', 'Protected Project 2.nmpr'), 'Save Project As suggests a free neutral name');
        await pause(1500);
        for (const [what, value] of [['localStorage', await stored()], ['the menus', named()]]) check(!value.includes(MARK) && !value.includes(NEXT), 'no name in ' + what);
        // The dialogs that show the name are open when the project locks.
        await js("window.notemindPrompt=__prompt;true");
        command('projectRename');
        await until('the Rename dialog', () => js(`document.querySelector('dialog.modal input')?.value===${JSON.stringify(NEXT)}`));
        command('projectPassword');
        const open = await prompt();
        check(await open.title() === 'Password for “' + NEXT + '”', 'the password window is open over it');
        const real = Date.now;
        Date.now = () => real() + 8 * 3600 * 1000 + 1000;
        powerMonitor.emit('resume');
        await until('the neutral name after locking', async () => await label() === 'Protected Project' && await js("/Password protected/.test($('sidebarTree').innerText)"));
        check(await js(`!document.title.includes(${JSON.stringify(NEXT)})&&!document.body.innerHTML.includes(${JSON.stringify(NEXT)})&&!document.body.innerHTML.includes(${JSON.stringify(MARK)})`), 'after eight hours no name is left in the window');
        check(!await js("!!document.querySelector('dialog.modal')"), 'the Rename dialog closed');
        await until('the password window to close', () => !passwordWindows().length, 60000);
        await shot(win, 'locked');
        // Unlocking again brings the name back, and locking it takes it away before quitting.
        await js("[...$('sidebarTree').querySelectorAll('button')].find(b=>b.textContent==='Unlock').click();true");
        ask = await prompt();
        await ask.fill({password: PASSWORD});
        ask.press('ok');
        await until('the name again', async () => await label() === NEXT);
        Date.now = () => real() + 16 * 3600 * 1000 + 2000;
        powerMonitor.emit('resume');
        await until('locked again', async () => await label() === 'Protected Project');
      } else if (phase === 'again') {
        const ask = await prompt();
        check(await ask.title() === 'Password for “Protected Project”', 'the next start asks for the neutral name');
        ask.press('cancel');
        await pause(1500);
        check(!(await stored()).includes('Ordinary plans'), 'no name in localStorage after one more start');
        check(!named().includes('Ordinary plans'), 'nor in the menus');
      } else if (phase === 'lock') {
        const words = "document.body.innerText.includes('Saved words')", setPassword = async values => { command('projectPassword'); const ask = await prompt(); await ask.fill(values); return ask; };
        await until('the project', () => js("!!document.querySelector('#sidebarTree .sidebar-empty')"));
        await newNote('Saved words');
        await js("$('save').click();true");
        await until('the note in the sidebar', () => js("$('sidebarTree').innerText.includes('Saved words')"));
        await pause(1200);
        (await setPassword({password: PASSWORD, confirm: PASSWORD})).press('ok');
        await until('the password to be set', async () => /Password set/.test(await status()));
        await pause(1500);
        const real = Date.now;
        Date.now = () => real() + 8 * 3600 * 1000 + 1000;
        powerMonitor.emit('resume');
        await until('Unlock in the sidebar', () => js("/Password protected/.test($('sidebarTree').innerText)"), 60000);
        await pause(1500);
        check(!await js(words) && await label() === 'Protected Project', 'eight hours after it was set no note is named: ' + await js("$('sidebarTree').innerText"));
        check(!passwordWindows().length, 'and no password is asked for');
        await shot(win, 'locked-after-set');
        await js("[...$('sidebarTree').querySelectorAll('button')].find(b=>b.textContent==='Unlock').click();true");
        let ask = await prompt();
        await ask.fill({password: PASSWORD});
        ask.press('ok');
        await until('the note', () => js("$('sidebarTree').innerText.includes('Saved words')"));
        await js("[...$('sidebarTree').querySelectorAll('*')].filter(e=>!e.children.length&&e.textContent.includes('Saved words'))[0].click();true");
        await until('the note to open', () => js("rich.innerText.includes('Saved words')&&!dirty"));
        await pause(1500);
        ask = await setPassword({current: PASSWORD});
        reading = async () => { reading = null; await js("rich.focus();document.execCommand('insertText',false,'Typed while reading ');true"); report.read = true; };
        ask.press('remove');
        await until('the password to go', async () => /Password removed/.test(await status()));
        check(report.read && !/not saved/.test(await status()), 'what was typed while the note was read again is saved: ' + await status());
        check(await js("rich.innerText.includes('Typed while reading')&&!dirty&&!doc.sealed"), 'and stays in the note, which is not protected any more');
        await js("rich.focus();document.execCommand('insertText',false,'then more ');$('save').click();true");
        await until('the save', () => js('!dirty'));
        check(await js('!dirty') && !/no longer|not saved|could not/i.test(await status()), 'and it saves on: ' + await status());
        Date.now = real;
      } else if (phase === 'quit') {
        await until('the project', () => js("!!document.querySelector('#sidebarTree .sidebar-empty')"));
        await newNote('Saved words');
        await js("$('save').click();true");
        await pause(1500);
        command('projectPassword');
        const ask = await prompt();
        await ask.fill({password: PASSWORD, confirm: PASSWORD});
        ask.press('ok');
        await pause(120);
      } else {
        const file = path.join(folder, 'Ordinary plans.nmpr'), hidden = path.join(folder, 'Protected Project.nmpr');
        const during = async text => { await pause(700); await js(`rich.focus();document.execCommand('insertText',false,${JSON.stringify(text)});true`); };
        await until('the project', () => js("!!document.querySelector('#sidebarTree .sidebar-empty')"));
        await newNote('Saved words');
        await js("$('save').click();true");
        await pause(1200);
        await js("rich.focus();document.execCommand('insertText',false,' and unsaved ones');true");
        command('projectPassword');
        let ask = await prompt();
        check(await ask.title() === 'Set password for “Ordinary plans”', 'set names the project');
        await shot(ask.window, 'set');
        await ask.fill({password: PASSWORD, confirm: PASSWORD});
        ask.press('ok');
        await pause(60);
        ask.window.close();
        await during(' typed meanwhile');
        await until('the password to be set', async () => /Password set/.test(await status()));
        check(!/not saved/.test(await status()), 'what was typed meanwhile is saved: ' + await status());
        check(fs.existsSync(hidden) && !fs.existsSync(file), 'the file took the neutral name');
        check(await label() === 'Ordinary plans', 'the window that set it still names it');
        await until('the note at its new place', () => js(`doc.path.startsWith(${JSON.stringify(hidden)})&&rich.innerText.includes('and unsaved ones')&&rich.innerText.includes('typed meanwhile')&&!dirty`));
        check(true, 'the open note follows with everything typed');
        check(await js('tabs.length') === 1, 'in the same tab');
        await js("rich.focus();document.execCommand('insertText',false,' then more');true");
        await js("$('save').click();true");
        await pause(1500);
        check(!/missing|could not/i.test(await status()), 'and saves there: ' + await status());
        // The browser's own storage keeps old bytes until it compacts (section 11.2); its values are checked at a later start.
        const leaked = found(root, ['Ordinary plans'], ['Local Storage']).map(hit => path.relative(root, hit));
        check(!leaked.length, 'the name is in no file while the project is protected: ' + leaked.join(', '));
        command('projectPassword');
        ask = await prompt();
        check(await ask.title() === 'Password for “Ordinary plans”', 'manage names it');
        await ask.fill({current: PASSWORD});
        ask.press('remove');
        await during(' and while removing');
        await until('the password to go', async () => /Password removed/.test(await status()));
        check(fs.existsSync(file) && !fs.existsSync(hidden), 'the file has its name again');
        await until('the note back', () => js(`doc.path.startsWith(${JSON.stringify(file)})&&rich.innerText.includes('then more')&&rich.innerText.includes('and unsaved ones')&&rich.innerText.includes('and while removing')&&!dirty`));
        check(await label() === 'Ordinary plans' && !await js('document.querySelector("#projectMenu .lock-mark")'), 'no lock is left');

        const index = path.join(process.env.NOTEMIND_WORKSPACES, 'index.json'), listed = JSON.parse(fs.readFileSync(index, 'utf8'));
        const menu = async () => { await js("$('projectMenu').click();true"); await pause(800); await js("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));true"); };
        const kept = () => js("JSON.parse(localStorage.getItem('notemind.workspaces')).items.some(w=>w.name==='Passing project')");
        fs.writeFileSync(index, JSON.stringify([...listed, {id: 'passing', name: 'Passing project', folders: [], file: path.join(documents, 'Passing project.nmpr')}]));
        await menu();
        check(await kept(), 'a listed project is stored by the window');
        fs.writeFileSync(index, JSON.stringify(listed));
        await menu();
        check(await kept(), 'one that is only unlisted stays');
        fs.writeFileSync(path.join(path.dirname(index), 'forgotten.json'), JSON.stringify(['passing']));
        await menu();
        check(!await kept(), 'and one the registry forgot is forgotten');

        const working = require('../src/archive/nm-working.cjs'), rename = working.renameWithRetry;
        working.renameWithRetry = async (from, to, ...rest) => { if (path.basename(to).startsWith('Protected Project')) throw Object.assign(Error('EBUSY'), {code: 'EBUSY'}); return rename(from, to, ...rest); };
        command('projectPassword');
        ask = await prompt();
        await ask.fill({password: PASSWORD, confirm: PASSWORD});
        ask.press('ok');
        await until('the warning', async () => /Password set\. The file keeps its name/.test(await status()));
        // A file that still shows its name is renamed with its notes closed.
        command('closeTab');
        await until('the note to close', () => js(`!/\\.nmpr[\\\\/]notes[\\\\/]/.test(doc.path||'')`));
        await pause(1500);
        await js("$('status').textContent='';window.notemindPrompt=async()=>'Renamed plans';true");
        command('projectRename');
        // Closing its note locked it in place, so the password is asked again.
        ask = await prompt();
        await ask.fill({password: PASSWORD});
        ask.press('ok');
        await until('the new name', async () => await label() === 'Renamed plans');
        check(/The file keeps its name/.test(await status()), 'Rename says the file kept its name');
        working.renameWithRetry = rename;
      }
      await finish();
    } catch (error) {
      try { await shot(win, 'failure-' + phase); } catch {}
      report.state = await js("JSON.stringify({status:$('status').textContent,path:doc.path,label:document.querySelector('#projectMenu .project-name')?.textContent})").catch(() => null);
      await finish(error);
    }
  });
});
require('../src/main/main.cjs');
