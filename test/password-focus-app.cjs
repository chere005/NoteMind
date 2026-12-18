// Hidden app check: a password protected Notepad locks in place when it loses focus (another tab, the window losing focus) and
// asks again when it is shown; its tab stays open and unsaved changes survive.
// Run: node_modules/.bin/electron test/hidden-runner.cjs password-focus-app
const {app, BrowserWindow, nativeTheme} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = fs.realpathSync((fs.mkdirSync('test-results', {recursive: true}), 'test-results')) + '/password-focus-app-' + Date.now();
const data = path.join(root, 'data'), files = path.join(root, 'files');
for (const dir of [data, files]) fs.mkdirSync(dir, {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
process.env.NOTEMIND_TEST_NO_PAD = '1';
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
const finish = code => {
  report.ok = code === 0;
  fs.writeFileSync(path.join('test-results', 'password-focus-app.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(code);
};
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { try { if (await test()) return true; } catch {} } return false; };
const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
const SECRET = 'quetzal focus sentence', EDIT = ' typed before leaving';
const answered = new Set();
const newPrompt = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && !answered.has(w) && /password\.html/.test(w.webContents.getURL()));
const prompts = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL())).length;
const press = (run, button) => void run(`document.getElementById('${button}').click();true`).catch(() => {});
async function answer(values, {button = 'ok'} = {}) {
  check(await until(() => newPrompt() && !newPrompt().webContents.isLoading()), 'the password window is shown');
  const window = newPrompt(), run = code => window.webContents.executeJavaScript(code);
  await until(() => run("!!document.getElementById('title').textContent"));
  await run(`(()=>{const v=${JSON.stringify(values)};for(const [id,value] of Object.entries(v))document.getElementById(id).value=value;return true})()`);
  answered.add(window);
  press(run, button);
  return {window, run};
}
setTimeout(() => { report.error = 'stopped after ' + report.checks.at(-1); finish(1); }, 100000);
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.once('did-finish-load', async () => {
    const run = code => w.webContents.executeJavaScript(code);
    const command = id => w.webContents.send('menu:command', id);
    const textShown = () => run('rich.innerText');
    const locked = () => run("document.body.classList.contains('protect-locked')&&!document.getElementById('protectCover').hidden&&rich.parentElement.inert&&$('toolbar').inert");
    try {
      check(await until(() => run('!!window.NoteMindNotes?.ready')), 'the window is ready');
      const seal = require('../src/archive/nm-seal.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
      const file = path.join(files, 'Focus.nm');
      const make = new NmSessions({workRoot: path.join(root, 'make'), setTimer: () => null, clearTimer: () => {}, tempDirectory: root});
      await make.save({id: '6a1c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a75', text: '# Focus\n\n' + SECRET + '\n', meta: {}, assets: {}}, file, {pack: true});
      await make.closeAll();
      await seal.rewrite(file, await seal.create('pw'));
      seal.forgetAll();

      const opened = run(`openPathRequest(${JSON.stringify(file)}).then(()=>'opened',error=>error.message)`);
      await answer({password: 'pw'});
      check(await opened === 'opened' && await until(async () => (await textShown()).includes(SECRET)), 'the protected note opens after its password');
      await run(`rich.focus();const r=document.createRange();r.selectNodeContents(rich.querySelector('p'));r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);document.execCommand('insertText',false,${JSON.stringify(EDIT)});true`);
      check(await until(() => run('activeTab.dirty===true')), 'it has an unsaved change');
      const protectedTab = 'tabs.find(t=>t.doc.sealed)';

      // Another tab: the protected one locks, its tab stays open.
      await run("addTab({path:null,text:'Other note',assets:{},meta:{}});true");
      check(await until(() => run(`!!${protectedTab}&&activeTab!==${protectedTab}&&!document.body.classList.contains('protect-locked')`)), 'switching away leaves the tab open and shows the other note');
      check(prompts() === 0, 'nothing is asked while the other note is shown');
      // A file-backed tab is shown after an async check of its file; the cover goes up in the same step that shows it.
      await run(`Promise.resolve(activateTab(${protectedTab})).then(()=>true)`);
      check(await run(`activeTab===${protectedTab}`) && await locked(), 'coming back shows the cover at once');
      check(!(await textShown()).includes(SECRET), 'its text is hidden');
      for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(200); fs.writeFileSync(path.join(root, 'locked-' + theme + '.png'), (await w.webContents.capturePage()).toPNG()); }
      nativeTheme.themeSource = 'system';
      const {run: inPrompt} = await answer({password: 'wrong'});
      check(await until(async () => (await inPrompt("document.getElementById('error').textContent")) === 'Wrong password.'), 'a wrong password is refused');
      check(await locked(), 'and it stays locked');
      press(inPrompt, 'cancel');
      check(await until(() => prompts() === 0) && await locked(), 'cancelling keeps the cover');
      command('fmtBold');
      check(await until(async () => /Unlock this Notepad first/.test(await run("$('status').textContent"))), 'editing commands wait for the password');
      await run("document.querySelector('#protectCover button').click();true");
      await answer({password: 'pw'});
      check(await until(async () => !(await run("document.body.classList.contains('protect-locked')"))), 'the right password removes the cover');
      const kept = await run('({text:rich.innerText,dirty:activeTab.dirty,saved:activeTab.doc.text})');
      check(kept.text.includes(SECRET + EDIT), 'the change made before leaving is still there: ' + JSON.stringify(kept));

      // The window losing focus locks it too; focus coming back asks once.
      app.emit('browser-window-blur', {}, w);
      check(await until(locked), 'the window losing focus locks the shown note');
      check(prompts() === 0, 'nothing is asked while the window is in the background');
      await run("window.dispatchEvent(new Event('focus'));true");
      await answer({password: ''}, {button: 'cancel'});
      await run("window.dispatchEvent(new Event('focus'));true");
      await pause(600);
      check(prompts() === 0 && await locked(), 'after a cancel, focus does not ask again');
      await run("document.querySelector('#protectCover button').click();true");
      await answer({password: 'pw'});
      check(await until(async () => (await textShown()).includes(SECRET + EDIT)), 'unlocking again shows it with its change');

      // Saving keeps the change in the file, still encrypted.
      await run('window.NoteMindNotes.saveActive().then(()=>true)');
      check(await until(() => run('activeTab.dirty===false')), 'the change saves');
      check(!fs.readFileSync(file).includes(SECRET), 'the file stays encrypted');
      finish(0);
    } catch (error) {
      report.error = error.stack;
      finish(1);
    }
  });
});
require('../src/main/main.cjs');
