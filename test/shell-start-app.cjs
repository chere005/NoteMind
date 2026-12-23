// Hidden app check: starting with files, menu shortcuts on the Welcome screen, a file asked for while NoteMind quits, and the order
// in which an update is installed. Run: node_modules/.bin/electron test/hidden-runner.cjs shell-start-app (SHELL_START_SCENARIO)
const {app, autoUpdater, BrowserWindow, dialog, Menu} = require('electron'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module');
const scenario = process.env.SHELL_START_SCENARIO || 'files';
// The test removes SHELL_START_ROOT after this process ends (Electron keeps files in its profile open until then).
const root = process.env.SHELL_START_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-shell-start-'));
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_TEST_NO_PAD = '1';
process.env.NOTEMIND_NO_WELCOME_HANDOFF = '1';
process.env.NOTEMIND_LAUNCH_ARGS = '["the app"]';
for (const key of ['NOTEMIND_ORIGIN', 'NOTEMIND_UPDATE_API', 'NOTEMIND_WORKSPACE_STARTED']) delete process.env[key];
app.setPath('documents', root);
app.disableHardwareAcceleration();
dialog.showErrorBox = () => {};
const report = {scenario, checks: [], asked: []};
const save = () => { fs.mkdirSync('test-results', {recursive: true}); fs.writeFileSync('test-results/shell-start-app.json', JSON.stringify(report, null, 2)); };
const fail = error => { report.ok = false; report.error = error.stack || String(error); save(); app.exit(1); };
const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (test, ms = 20000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await test()) return true; return false; };
const note = name => { const file = path.join(root, name + '.md'); fs.writeFileSync(file, '# ' + name + '\n'); return file; };
dialog.showMessageBox = async (...args) => { const options = args.at(-1); report.asked.push(options.message); return {response: 0}; };
setTimeout(() => fail(Error('timed out')), 60000).unref();

const steps = [];
if (scenario === 'restart') {
  // As the installed app: the updater in place of electron-updater, whose installer ends NoteMind a second after it starts.
  Object.defineProperty(app, 'isPackaged', {value: true});
  Object.defineProperty(process, 'resourcesPath', {value: root});
  fs.writeFileSync(path.join(root, 'app-update.yml'), '');
  const engine = {checkForUpdates: async () => ({updateInfo: {version: '99.0.0'}}), downloadUpdate: async () => [], install: (...args) => { steps.push('installer ' + args.join(' ')); },
    quitAndInstall(...args) { this.install(...args); app.quit(); }};   // electron-updater's own order
  const load = Module._load;
  Module._load = function (request, ...rest) { return request === 'electron-updater' ? {autoUpdater: engine} : load.call(this, request, ...rest); };
}
const item = label => { const find = items => { for (const entry of items) { if (entry.label === label) return entry; const inner = entry.submenu && find(entry.submenu.items); if (inner) return inner; } return null; }; return find(Menu.getApplicationMenu().items); };
const welcome = () => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getTitle() === 'Welcome to NoteMind');
// The page refuses to close, with a message, while it still loads its drawing sheets.
const ready = w => w.webContents.executeJavaScript("!!window.NoteMindNotes?.ready&&!!document.querySelector('.tablet-pane')&&!/Loading sheets/.test(document.body.textContent)");
const scenarios = {
  async files(w) {
    const page = script => w.webContents.executeJavaScript(script), tabs = () => page('tabs.map(tab=>tab.doc.path||"")');
    const opened = async () => (await tabs()).map(file => path.basename(file));
    check(await until(async () => { const names = await opened(); return ['One.md', 'Two.md', 'Three.md'].every(name => names.includes(name)); }), 'three files asked for together while NoteMind starts all open');
    check(await until(() => ready(w)), 'the page is ready');
    w.close();
    check(await until(() => welcome()?.isVisible() && !w.isVisible() && !w.webContents.isLoading()), 'closing the window goes back to Welcome');
    check(await until(() => ready(w)), 'the hidden page has its tabs again');   // it opens them one by one after it has loaded
    const before = (await tabs()).length;
    item('New Notepad').click();
    check(await until(async () => w.isVisible() && !welcome() && (await tabs()).length === before + 1), 'New Notepad on Welcome shows the window with the new Notepad');
    check(await until(() => ready(w)), 'the page is ready again');
    w.close();
    check(await until(() => welcome()?.isVisible() && !w.isVisible() && !w.webContents.isLoading()), 'and back to Welcome again');
    check(await until(() => ready(w)), 'and once more');
    const kept = await tabs();
    app.once('will-quit', () => app.emit('second-instance', {}, ['NoteMind', note('Late')], root));
    let closed = false;
    welcome().once('closed', () => { closed = true; check(true, 'Close Tab on Welcome closes Welcome'); });
    item('Close Tab').click();
    if (process.platform !== 'darwin') { check(await until(() => closed), 'unreached: NoteMind has ended'); return; }   // closing Welcome ends NoteMind here
    check(await until(() => closed), 'Welcome is gone');
    check((await tabs()).length === kept.length, 'and no tab of the hidden window');
    app.quit();
  },
  // What Electron does on a Mac when an update is to be installed: it says so, closes every window, and only then asks to quit.
  async squirrel(w) {
    check(await until(() => ready(w)), 'the page is ready');
    autoUpdater.emit('before-quit-for-update');
    for (const window of BrowserWindow.getAllWindows()) window.close();
  },
  async restart(w) {
    check(await until(() => ready(w)), 'the page is ready');
    // A slow save: Quit waits for it.
    let saved = false;
    app.on('will-quit', event => { if (saved) return; event.preventDefault(); if (steps.includes('saving')) return; steps.push('saving'); setTimeout(() => { saved = true; steps.push('saved'); app.quit(); }, 2500); });
    item('Check for Updates…').click();
  },
};
app.relaunch = options => { (report.relaunched ||= []).push(options); };
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.once('did-finish-load', () => { pause(500).then(() => scenarios[scenario](w)).catch(fail); });
});
if (scenario === 'files') process.argv = [process.argv[0], note('One')];
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
if (scenario === 'files') for (const name of ['Two', 'Three']) app.emit('second-instance', {}, ['NoteMind', note(name)], root);
app.on('quit', (_, code) => { report.steps = steps; report.code = code; report.ok ??= true; setImmediate(save); process.nextTick(save); });
