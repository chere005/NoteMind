const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// The Default Workspace's folder does not exist at launch: once it appears and one refresh has run, notes that land in it show up with no further click.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('default-folder-late');
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(data, 'NoteMind');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_ORIGIN;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', documents);
app.disableHardwareAcceleration();

const report = {root, checks: [], dialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = name => (...args) => { const request = args.find(value => value && typeof value === 'object') || {}; report.dialogs.push(name + ': ' + (request.message || args[0] || 'unknown')); return Promise.resolve({response: request.cancelId ?? 0, canceled: true}); };
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };
dialog.showMessageBox = record('message box');
dialog.showSaveDialog = record('save dialog');
dialog.showOpenDialog = record('open dialog');
const write = (file, text = '# note\n') => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file; };

(async () => {
  const first = path.join(notes, 'First.md'), second = path.join(notes, 'Second.md');
  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); }
        throw Error('Timed out waiting for ' + label);
      };
      const rows = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.dataset.path || ''));
      try {
        await pause(1500);
        check(!fs.existsSync(notes), 'the folder does not exist at launch');
        write(first);
        await js(() => document.getElementById('sidebarRefresh').click());
        await until('the first note after one refresh', async () => (await rows()).includes(first));
        write(second);
        await until('the second note with no further click', async () => (await rows()).includes(second), 8000);
        check(true, 'a folder that appears after launch is watched once a refresh has seen it');
        check(report.dialogs.length === 0, 'no dialog was shown');
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.dialogsSeen = report.dialogs;
      }
      fs.writeFileSync(path.resolve('test-results', 'default-folder-late-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 60000).unref();
})();
