// Hidden app check: a window closed maximized comes back maximized. window.json keeps the normal bounds plus `maximized`;
// the saved state is applied when the window is first shown (never while it waits hidden behind Welcome), an old
// window.json without the field never maximizes, and a window process started hidden for a test never maximizes.
// Run: node_modules/.bin/electron test/hidden-runner.cjs window-maximized-app (WINDOW_MAX_SCENARIO picks the case)
const {app, BrowserWindow, dialog} = require('electron'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const scenario = process.env.WINDOW_MAX_SCENARIO || 'shown';
// The test removes WINDOW_MAX_ROOT after this process ends (Electron keeps files in its profile open until then).
const root = process.env.WINDOW_MAX_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-window-max-'));
const data = path.join(root, 'data');
fs.mkdirSync(data, {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_TEST_NO_PAD = '1';
delete process.env.NOTEMIND_ORIGIN;
// The hide flag tells window processes started for a test never to maximize; this check starts no other process, and the
// runner's BrowserWindow records maximize() without calling it, so only the 'hidden-process' case keeps the flag.
if (scenario !== 'hidden-process') delete process.env.NOTEMIND_TEST_HIDE_WINDOWS;
if (scenario === 'welcome') process.argv.push('--welcome');
app.setPath('documents', root);
app.disableHardwareAcceleration();
dialog.showMessageBox = async () => ({response: 0});
dialog.showErrorBox = () => {};
const saved = {x: 40, y: 40, width: 900, height: 700};
const windowFile = path.join(data, 'window.json');
fs.writeFileSync(windowFile, JSON.stringify({
  shown: {...saved, maximized: true}, welcome: {...saved, maximized: true}, 'hidden-process': {...saved, maximized: true},
  detached: {x: -100000, y: -100000, width: 900, height: 700, maximized: true}, old: saved,
}[scenario]));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await test()) return true; return false; };
const report = {scenario, checks: []};
const finish = code => {
  fs.mkdirSync('test-results', {recursive: true});
  fs.writeFileSync('test-results/window-maximized-app.json', JSON.stringify(report, null, 2));
  app.exit(code);
};
setTimeout(() => { report.error = 'timed out'; finish(1); }, 60000).unref();
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  const requests = () => w.maximizeRequests || 0;
  w.webContents.once('did-finish-load', async () => {
    report.atCreation = {visible: w.isVisible()};// the runner's isVisible() is set up after the window is created
    const check = (ok, name) => { if (!ok) throw Error(name + ' ' + JSON.stringify({requests: requests(), file: report.file})); report.checks.push(name); };
    const closeAndRead = async maximized => {
      fs.rmSync(windowFile, {force: true});
      w.isMaximized = () => maximized;
      w.close();
      if (!await until(() => fs.existsSync(windowFile))) throw Error('closing wrote no window.json');
      return report.file = JSON.parse(fs.readFileSync(windowFile, 'utf8'));
    };
    try {
      await pause(500);
      if (scenario === 'shown') {
        check(report.atCreation.visible && requests() === 1, 'a window created shown from a maximized window.json is maximized once');
        w.emit('show');
        check(requests() === 1, 'a later show does not maximize again');
        const kept = await closeAndRead(true), normal = w.getNormalBounds();
        check(kept.maximized === true && ['x', 'y', 'width', 'height'].every(key => kept[key] === normal[key]), 'closing a maximized window saves maximized:true with the normal bounds');
      } else if (scenario === 'welcome') {
        check(!report.atCreation.visible && requests() === 0, 'a window hidden behind Welcome is not maximized');
        w.show(); w.emit('show');
        check(requests() === 1, 'the saved maximized state is applied when the window is first shown');
        w.hide(); w.show(); w.emit('show');
        check(requests() === 1, 'only the first show applies it');
      } else if (scenario === 'old') {
        check(requests() === 0, 'a window.json without the maximized field does not maximize');
        w.emit('show');
        check(requests() === 0, 'nor when the window is shown');
        const kept = await closeAndRead(false);
        check(kept.maximized !== true && kept.width === w.getNormalBounds().width, 'closing an unmaximized window does not save it as maximized');
      } else if (scenario === 'detached') {
        w.emit('show');
        check(requests() === 0, 'a maximized window.json for a screen no longer attached is ignored with its bounds');
      } else if (scenario === 'hidden-process') {
        w.emit('show');
        check(requests() === 0, 'a window process started hidden for a test never maximizes');
      }
      report.ok = true;
      finish(0);
    } catch (error) {
      report.error = error.message;
      finish(1);
    }
  });
});
require('../src/main/main.cjs');
