// Hidden app check: a maximized window that is minimized and then closed (from the taskbar) is saved as maximized; one that was made
// smaller before it was minimized is not. No window is shown: the states are the ones Windows reports, given to the hidden window.
// Run: node_modules/.bin/electron test/hidden-runner.cjs shell-fixes-window-app (WINDOW_FIX_SCENARIO picks the case)
const {app, dialog} = require('electron'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const scenario = process.env.WINDOW_FIX_SCENARIO || 'maximized';
const root = process.env.WINDOW_FIX_ROOT || fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-window-fix-')), data = path.join(root, 'data');
fs.mkdirSync(data, {recursive: true});
Object.assign(process.env, {NOTEMIND_DATA: data, NOTEMIND_HOME: path.join(root, 'home'), NOTEMIND_TEST_NO_PAD: '1'});
delete process.env.NOTEMIND_ORIGIN;
app.setPath('documents', root);
app.disableHardwareAcceleration();
dialog.showMessageBox = async () => ({response: 0});
dialog.showErrorBox = () => {};
const file = path.join(data, 'window.json'), pause = ms => new Promise(resolve => setTimeout(resolve, ms)), report = {scenario};
const finish = code => { fs.mkdirSync('test-results', {recursive: true}); fs.writeFileSync('test-results/shell-fixes-window-app.json', JSON.stringify(report, null, 2)); app.exit(code); };
setTimeout(() => { report.error = 'timed out'; finish(1); }, 60000).unref();
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.once('did-finish-load', async () => {
    try {
      await pause(500);
      const state = {maximized: false, minimized: false}, set = (next, event) => { Object.assign(state, next); w.emit(event); };
      w.isMaximized = () => state.maximized; w.isMinimized = () => state.minimized;
      set({maximized: true}, 'maximize');
      if (scenario === 'restored') { set({minimized: true, maximized: false}, 'minimize'); set({minimized: false, maximized: true}, 'restore'); }
      if (scenario === 'smaller') set({maximized: false}, 'unmaximize');
      set({minimized: true, maximized: false}, 'minimize');
      fs.rmSync(file, {force: true});
      w.close();
      for (let i = 0; i < 150 && !fs.existsSync(file); i++) await pause(100);
      report.saved = JSON.parse(fs.readFileSync(file, 'utf8')); report.ok = true;
      finish(0);
    } catch (error) { report.error = error.message; finish(1); }
  });
});
require('../src/main/main.cjs');
