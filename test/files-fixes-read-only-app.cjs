// Hidden app check: typing in a read-only note says that the file does not hold it, and quitting offers Save As before the app ends.
// Run: node_modules/.bin/electron test/hidden-runner.cjs files-fixes-read-only-app
const {app, dialog} = require('electron'), fs = require('node:fs'), path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');
const root = require('./helpers/fixture-root.cjs').fixtureRoot('files-fixes-read-only');
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), file = path.join(documents, 'NoteMind', 'Locked.nm'), kept = path.join(root, 'Kept.nm');
fs.mkdirSync(data, {recursive: true});
fs.mkdirSync(path.dirname(file), {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
app.setPath('documents', documents);
app.disableHardwareAcceleration();
const report = {root, checks: [], dialogs: []}, pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showErrorBox = (title, content) => { report.dialogs.push(title + ' ' + content); };
dialog.showMessageBox = async (...args) => { const options = args.at(-1); report.dialogs.push(options.message); return {response: Math.max(0, options.buttons.indexOf('Save As…'))}; };
dialog.showSaveDialog = async () => ({canceled: false, filePath: kept});
const finish = () => {
  fs.mkdirSync('test-results', {recursive: true});
  fs.writeFileSync(path.resolve('test-results', 'files-fixes-read-only-app.json'), JSON.stringify(report, null, 2));
};
(async () => {
  await nmdoc.write({id: '00000001-1111-4111-8111-111111111111', text: '# Locked\n\nbody\n', assets: {}, meta: {}}, file, {workRoot: path.join(root, 'w')});
  fs.chmodSync(file, 0o444);
  app.once('browser-window-created', (_, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, probe) => { for (let i = 0; i < 100; i++) { if (await probe()) return check(true, label); await pause(100); } check(false, label); };
      try {
        await pause(1500);
        await js(target => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: target})), file);
        await until('the note opens', () => js(target => activeTab.doc.path === target, file));
        await js(() => { rich.focus(); document.execCommand('insertText', false, 'TYPED '); });
        await until('the status line says the file is read only', () => js(() => /"Locked" is read only.*Use Save As/.test(document.getElementById('status').textContent)));
        app.once('quit', () => {
          report.quit = true;
          report.ok = report.dialogs.length === 1 && /not in its file/.test(report.dialogs[0]) && fs.existsSync(kept);
          if (!report.ok) report.error = 'quit asked: ' + JSON.stringify(report.dialogs);
          finish();
        });
        app.quit();
      } catch (error) {
        report.ok = false;
        report.error = error.stack + '\nstatus: ' + await js(() => document.getElementById('status').textContent).catch(() => '');
        finish();
        app.exit(1);
      }
    });
  });
  require(path.resolve('src', 'main', 'main.cjs'));
  setTimeout(() => { report.ok = false; report.error ||= 'the app did not quit: ' + JSON.stringify(report); finish(); app.exit(1); }, 60000).unref();
})();
