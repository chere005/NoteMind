// Hidden app check: a project window (a process started by launchWorkspace, NOTEMIND_WORKSPACE_STARTED set) ends its process
// when its window closes, never opens a Welcome window.
// Run: node_modules/.bin/electron test/hidden-runner.cjs project-window-close-app
const {app, BrowserWindow} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/project-window-close-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_WORKSPACE_STARTED = String(process.hrtime.bigint());
process.env.NOTEMIND_TEST_NO_PAD = '1';
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
const finish = code => {
  fs.mkdirSync('test-results', {recursive: true});
  fs.writeFileSync('test-results/project-window-close-app.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(code);
};
let started = false, welcomeSeen = false;
app.on('browser-window-created', (_, w) => {
  if (started) { welcomeSeen = true; return; }
  started = true;
  w.webContents.once('did-finish-load', async () => {
    try {
      await pause(1500);
      // The process ends by itself when the window closes, so the report is written from will-quit.
      app.once('will-quit', () => {
        if (welcomeSeen) { report.ok = false; report.error = 'a Welcome window opened'; finish(1); return; }
        report.checks.push('closing a project window quits its process without a Welcome window');
        report.ok = true;
        finish(0);
      });
      w.close();
      await pause(8000);
      throw Error('closing a project window left its process running');
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      finish(1);
    }
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => { report.error = report.error || 'timed out'; finish(1); }, 40000).unref();
