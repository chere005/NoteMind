const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');

// "Decide Later" in the file-changed dialog is followed by a status line, never a second popup; a project folder that is gone leaves the
// project with one status line, an unmounted one is hidden quietly; no error on every refresh.
const root = path.resolve('test-results', 'decide-later-missing-folder-' + Date.now());
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(documents, 'NoteMind');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', documents);
app.disableHardwareAcceleration();

const report = {root, checks: [], dialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (...args) => { const request = args.find(value => value && typeof value === 'object' && !value.webContents) || {}; report.dialogs.push(request.message || request.title || 'unknown'); return {response: request.title === 'File Changed Outside NoteMind' ? 3 : (request.cancelId ?? 0)}; };
dialog.showSaveDialog = async () => ({canceled: true});
dialog.showOpenDialog = async () => ({canceled: true});
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };

(async () => {
  const doomed = path.join(notes, 'Doomed.nm');
  await nmdoc.write({id: '11111111-1111-4111-8111-111111111111', text: '# Doomed\n\nbody\n', assets: {}, meta: {}}, doomed, {workRoot: path.join(root, 'w')});
  const missing = path.join(root, 'Archive of the northern harbour survey 2019 (moved to the old server)');
  const offline = '/Volumes/NoNotemindTestDrive-' + Date.now() + '/Offline drive archive';
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [notes, missing, offline], files: []}));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const status = () => js(() => document.getElementById('status').textContent);
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(400); fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG()); }
        nativeTheme.themeSource = 'system';
      };
      try {
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true; });

        // F11: a project folder that is gone leaves the project (one status line); one on an unmounted volume is hidden quietly. Never dimmed.
        const rows = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(r => ({cls: r.className, text: r.textContent})));
        await until('the status line', async () => /^Removed .Archive of the northern/.test(await status()));
        const first = await status();
        check(!/Error invoking|ENOENT|ENOTDIR|not found|not available/.test(first), 'the status line is a sentence: ' + first);
        check(!(await rows()).some(r => /Archive of the northern|Offline drive archive/.test(r.text)), 'no row for a gone or unmounted folder');
        check(!(await rows()).some(r => /unavailable/.test(r.cls) || /not found|not available/.test(r.text)), 'nothing is dimmed or says not found');
        await js(() => { document.getElementById('status').textContent = 'SENTINEL'; });
        for (let i = 0; i < 3; i++) { await js(() => document.getElementById('sidebarRefresh').click()); await pause(700); }
        check(await status() === 'SENTINEL', 'three refreshes do not repeat the message: ' + await status());
        check((await js(() => window.__alerts)).length === 0 && report.dialogs.length === 0, 'no alert or dialog for a missing folder');
        const saved = {folders: await js(() => JSON.parse(localStorage.getItem('notemind.workspaces')).items.find(w => w.id === 'default').folders)};
        check(!saved.folders.includes(missing) && saved.folders.includes(notes), 'the gone folder was dropped from the saved project: ' + JSON.stringify(saved.folders));
        check(saved.folders.includes(offline), 'the folder on an unmounted volume stays in the project');
        await shot('missing-folder');

        // F10: the file is deleted behind an open tab, then saved with "Decide Later"
        await js(p => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: p})), doomed);
        await until('Doomed to open', () => js(() => typeof rich !== 'undefined' && rich.textContent.includes('Doomed')));
        fs.rmSync(doomed);
        await js(() => { rich.focus(); document.execCommand('insertText', false, ' more'); });
        await js(() => document.getElementById('save').click());
        await until('the status after the dialog', async () => /^Not saved\./.test(await status()));
        await pause(1500);
        const answered = report.dialogs.filter(text => /Doomed/.test(text));
        check(answered.length === 1, 'exactly one dialog about the file: ' + report.dialogs.join('; '));
        check((await js(() => window.__alerts)).length === 0, 'no alert follows Decide Later: ' + (await js(() => window.__alerts)).join('; '));
        check(/^Not saved\./.test(await status()), 'the status says it was not saved: ' + await status());
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, alerts: window.__alerts, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        report.dialogsSeen = report.dialogs;
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'decide-later-missing-folder-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 50000).unref();
})();
