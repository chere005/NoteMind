// Hidden app check of password protection: set, save, lock after eight hours, ask again, remove; then a protected project.
// Run: node_modules/.bin/electron test/hidden-runner.cjs password-app
const {app, BrowserWindow, dialog, nativeTheme, powerMonitor} = require('electron'), fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const root = fs.realpathSync((fs.mkdirSync('test-results', {recursive: true}), 'test-results')) + '/password-app-' + Date.now();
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
  fs.writeFileSync(path.join('test-results', 'password-app.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(code);
};
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) { try { if (await test()) return true; } catch {} } return false; };
const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
const SECRET = 'quetzal secret sentence', TITLE = 'Plans for the quarter with a deliberately long title that has to be clipped somewhere sensible';
const NAME = 'Quarterly plans, drafts and every other thing I would rather nobody else read';
const everyFile = dir => fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name));
// Chromium keeps empty LevelDB LOCK files unreadable on Windows. They can't contain any of the test strings.
const leaks = needle => [data, files].flatMap(everyFile)
  .filter(file => !file.endsWith('.log') && fs.statSync(file).size > 0 && fs.readFileSync(file).includes(needle))
  .map(file => file.slice(root.length + 1));
function png(width, height) {
  const chunk = (type, body) => { const head = Buffer.alloc(4), tail = Buffer.alloc(4), named = Buffer.concat([Buffer.from(type), body]); head.writeUInt32BE(body.length); tail.writeUInt32BE(zlib.crc32(named)); return Buffer.concat([head, named, tail]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height); for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set([x % 256, y % 256, 160], y * (width * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const passwordWindow = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && /password\.html/.test(w.webContents.getURL()));
// A prompt that is still closing must not be answered again.
const answered = new Set();
const newPrompt = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && !answered.has(w) && /password\.html/.test(w.webContents.getURL()));
setTimeout(() => { report.error = 'stopped after ' + report.checks.at(-1); finish(1); }, 100000);
const shot = async (window, name) => { await pause(250); fs.writeFileSync(path.join(root, name + '.png'), (await window.webContents.capturePage()).toPNG()); };
// A click that closes the prompt can destroy it before the script's reply arrives, so none is waited for.
const press = (run, button) => void run(`document.getElementById('${button}').click();true`).catch(() => {});
async function answer(values, {shots, button = 'ok'} = {}) {
  check(await until(() => newPrompt() && !newPrompt().webContents.isLoading()), 'the password window is shown');
  const window = newPrompt(), run = code => window.webContents.executeJavaScript(code);
  await until(() => run("!!document.getElementById('title').textContent"));
  await run(`(()=>{const v=${JSON.stringify(values)};for(const [id,value] of Object.entries(v))document.getElementById(id).value=value;return true})()`);
  if (shots) for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await shot(window, shots + '-' + theme); }
  answered.add(window);
  press(run, button);
  return {window, run};
}
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.once('did-finish-load', async () => {
    const run = code => w.webContents.executeJavaScript(code);
    const command = id => w.webContents.send('menu:command', id);
    const textShown = () => run("rich.innerText");
    try {
      check(await until(() => run('!!window.NoteMindNotes?.ready')), 'the window is ready');
      const seal = require('../src/archive/nm-seal.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
      const file = path.join(files, NAME + '.nm');
      const make = new NmSessions({workRoot: path.join(root, 'make'), setTimer: () => null, clearTimer: () => {}, tempDirectory: root});
      await make.save({id: '3f2c9a7e-0d1b-4f5e-9c3a-6b2d8e1f4a73', text: '# ' + TITLE + '\n\n' + SECRET + '\n\n![p](assets/p.png)\n', meta: {}, assets: {'assets/p.png': png(640, 360).toString('base64')}}, file, {pack: true});
      await make.closeAll();
      await run(`openPathRequest(${JSON.stringify(file)}).then(()=>true)`);
      check(await until(async () => (await textShown()).includes(SECRET)), 'the note opens');
      await pause(1500);

      command('notePassword');
      await answer({password: 'correct horse', confirm: 'correct horse'}, {shots: 'set'});
      check(await until(() => !passwordWindow() && fs.readFileSync(file).subarray(0, 8).equals(seal.MAGIC)), 'the file is encrypted');
      check(await until(async () => /Password set/.test(await run("$('status').textContent"))), 'the window reports it');
      check((await textShown()).includes(SECRET), 'the note is still open');
      check(await until(() => run("[...rich.querySelectorAll('img')].some(i=>i.naturalWidth>0)")), 'its picture still shows');

      await run(`rich.focus();const r=document.createRange();r.selectNodeContents(rich);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);document.execCommand('insertText',false,' added after protecting');true`);
      await pause(1500);
      await run('window.NoteMindNotes.saveActive().then(()=>true)');
      await pause(1000);
      for (const needle of [SECRET, TITLE, 'added after protecting']) check(!leaks(needle).length, 'no plain text on disk: ' + needle.slice(0, 20) + ' ' + leaks(needle).join(', '));
      await shot(w, 'open-' + 'dark');

      const real = Date.now;
      Date.now = () => real() + 8 * 3600 * 1000 + 1000;
      powerMonitor.emit('resume');
      check(await until(async () => !(await run(`tabs.some(t=>t.doc.path===${JSON.stringify(file)})`))), 'after eight hours the tab is closed');
      check(!(await textShown()).includes(SECRET), 'its text is off screen');
      check(await until(() => !seal.anyKeys()), 'the key is forgotten');
      check(!leaks(SECRET).length, 'nothing plain after locking');
      await shot(w, 'locked');

      const reopened = run(`openPathRequest(${JSON.stringify(file)}).then(()=>'opened',error=>error.message)`);
      const {window, run: inPrompt} = await answer({password: 'wrong'});
      check(await until(async () => (await inPrompt("document.getElementById('error').textContent")) === 'Wrong password.'), 'a wrong password is refused');
      await shot(window, 'unlock-wrong-dark');
      nativeTheme.themeSource = 'light';
      await shot(window, 'unlock-wrong-light');
      press(inPrompt, 'cancel');
      check(/is locked/.test(await reopened), 'cancelling leaves it locked');
      check(!(await textShown()).includes(SECRET), 'and nothing is shown');

      const again = run(`openPathRequest(${JSON.stringify(file)}).then(()=>'opened',error=>error.message)`);
      await answer({password: 'correct horse'});
      check(await again === 'opened', 'the right password opens it');
      check(await until(async () => (await textShown()).includes('added after protecting')), 'with the saved edit');

      command('notePassword');
      await answer({current: 'correct horse'}, {shots: 'manage', button: 'remove'});
      check(await until(() => !passwordWindow() && fs.readFileSync(file).subarray(0, 2).toString() === 'PK'), 'the password is removed');
      check(await until(async () => /Password removed/.test(await run("$('status').textContent"))), 'the window reports it');
      Date.now = real;

      // A protected project in this window.
      const nmproject = require('../src/archive/nm-project.cjs'), {ProjectSessions} = require('../src/archive/nm-project-session.cjs');
      const projectFile = path.join(files, 'Secret project with a long name that the sidebar has to clip.nmpr');
      await nmproject.writeNew(projectFile);
      const build = new ProjectSessions({workRoot: path.join(root, 'make'), setTimer: () => null, clearTimer: () => {}, tempDirectory: root});
      const project = await build.open(projectFile), id = await project.createNote({name: 'Salaries and reviews for everyone on the team'});
      await (await project.openNote(id)).applyDocument({id, text: '# Salaries\n\n' + SECRET + ' in a project\n', meta: {}, assets: {}});
      await project.newGroup('Board minutes');
      await build.closeAll();
      await seal.rewrite(projectFile, await seal.create('open sesame'));
      seal.forgetAll();
      const workspaces = require('../src/main/workspaces.cjs');
      fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(await workspaces.readProject(projectFile, {id: 'protected-project'})));
      w.webContents.reload();
      await answer({password: ''}, {button: 'cancel'});
      check(await until(async () => /Password protected/.test(await run("document.body.innerText"))), 'the sidebar shows a locked project');
      for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await shot(w, 'project-locked-' + theme); }
      check(!(await run('document.body.innerText')).includes('Salaries'), 'with none of its names');
      await run("[...document.querySelectorAll('button')].find(b=>b.textContent==='Unlock').click();true");
      await answer({password: 'open sesame'}, {shots: 'unlock-project'});
      check(await until(async () => /Salaries and reviews/.test(await run("document.body.innerText"))), 'unlocked, the tree shows');
      await run("[...document.querySelectorAll('button,[role=treeitem],.row')].find(e=>/^Salaries and reviews/.test(e.textContent.trim()))?.click();true");
      check(await until(async () => (await textShown()).includes(SECRET + ' in a project')), 'and its note opens without asking again');
      await shot(w, 'project-open-dark');
      command('projectPassword');
      await answer({current: 'open sesame', password: 'new words', confirm: 'new words'}, {shots: 'project-manage'});
      check(await until(async () => /Password changed/.test(await run("$('status').textContent"))), 'the project password changes');
      check((await textShown()).includes(SECRET + ' in a project'), 'the note stays open');
      check(!leaks(SECRET + ' in a project').length && !leaks('Board minutes').length, 'the project leaves nothing plain: ' + leaks('Board minutes').join(', '));
      finish(0);
    } catch (error) {
      report.error = error.stack;
      try { await shot(w, 'failure'); if (passwordWindow()) await shot(passwordWindow(), 'failure-password'); } catch {}
      finish(1);
    }
  });
});
require('../src/main/main.cjs');
