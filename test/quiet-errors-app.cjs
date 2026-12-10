const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');
const nmproject = require('../src/archive/nm-project.cjs');

// Failures reach the user as plain sentences, once: a stale project address and a vanished file go to the status line with no dialog;
// an explicit Save into a folder that refuses it is the one alert, with no Electron wrapper, error code or full path in it.
const root = path.resolve('test-results', 'quiet-errors-' + Date.now());
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(documents, 'NoteMind'), locked = path.join(root, 'Locked folder');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(notes, {recursive: true});
fs.mkdirSync(locked, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', documents);
app.disableHardwareAcceleration();

const report = {root, checks: [], dialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let savePath = null;
dialog.showMessageBox = async (owner, options) => { const request = options || owner; report.dialogs.push('message box: ' + (request.message || '')); return {response: request.cancelId ?? 0}; };
dialog.showSaveDialog = async () => savePath ? {canceled: false, filePath: savePath} : {canceled: true};
dialog.showOpenDialog = async () => ({canceled: true});
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };
const write = (file, text) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file; };

(async () => {
  const projectFile = path.join(notes, 'Quiet project.nmpr');
  await nmproject.writeNew(projectFile);
  await nmdoc.write({id: '33333333-3333-4333-8333-333333333333', text: '# Watched\n\nbody\n', assets: {}, meta: {}}, path.join(notes, 'Watched.nm'), {workRoot: path.join(root, 'w')});
  const gone = write(path.join(notes, 'Gone soon.md'), '# Gone soon\n\nbody\n');
  write(path.join(notes, 'Stays.md'), '# Stays\n\nbody\n');

  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [notes], files: []}));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(800, 760);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const alerts = () => js(() => window.__alerts || []);
      const status = () => js(() => document.getElementById('status').textContent);
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(400); fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG()); }
        nativeTheme.themeSource = 'system';
      };
      try {
        await js(() => {
          window.__alerts = []; window.__status = [];
          window.alert = text => { window.__alerts.push(String(text)); };
          window.confirm = () => true;
          new MutationObserver(() => window.__status.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), {childList: true, characterData: true, subtree: true});
        });
        await until('the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].some(row => /Stays/.test(row.textContent))));

        // (a) A stale project address is a plain sentence on the status line, never a dialog.
        const stale = await js(async file => { try { await window.notemind.project.renameItem(file, 'no-such-item', 'X'); return 'no error'; } catch (error) { window.NoteMindErrors.report(error); return error.message; } }, projectFile);
        check(stale !== 'no error' && !/Error invoking|ProjectError|remote method/.test(stale), 'a stale project address fails with a plain sentence: ' + stale);
        check((await status()) === stale && (await alerts()).length === 0, 'the sentence is on the status line and no alert was shown');
        const long = 'This is a long sentence of the kind the status line carries when something cannot be found.';
        await js(text => { document.getElementById('status').textContent = text; }, stale + ' ' + long);
        await shot('status-sentence');

        // (b) A file deleted behind the sidebar's back: opening its row drops the row, with no dialog.
        fs.rmSync(gone);
        await js(() => { const row = [...document.querySelectorAll('#sidebarTree .tree-row')].find(item => /Gone soon/.test(item.textContent)); row.click(); });
        await until('the vanished row to leave', async () => !(await js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].some(row => /Gone soon/.test(row.textContent)))));
        check((await alerts()).length === 0 && report.dialogs.length === 0, 'opening a vanished file shows no dialog or alert: ' + (await alerts()).join('; ') + report.dialogs.join('; '));

        // (c) An explicit Save into a folder that refuses it: exactly one alert, in plain words.
        fs.chmodSync(locked, 0o555);
        savePath = path.join(locked, 'Refused.md');
        await js(() => { document.getElementById('new').click(); rich.focus(); document.execCommand('insertText', false, 'text that cannot be saved'); });
        const before = (await alerts()).length;
        await js(() => document.getElementById('saveAs').click());
        await until('the one alert', async () => (await alerts()).length > before);
        await pause(600);
        const shown = (await alerts()).slice(before);
        check(shown.length === 1, 'the failed Save shows exactly one alert: ' + shown.join(' | '));
        check(!/Error invoking|EACCES|EPERM|\//.test(shown[0]), 'the alert has no wrapper, error code or path: ' + shown[0]);
        await shot('save-failed');
        fs.chmodSync(locked, 0o755);

        // (e) Autosave of a file deleted outside NoteMind does not claim the file was saved.
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), path.join(notes, 'Watched.nm'));
        await until('Watched to open', () => js(() => /body/.test(rich.textContent)));
        fs.rmSync(path.join(notes, 'Watched.nm'));
        await js(() => { rich.focus(); document.execCommand('insertText', false, ' typed after the delete'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        const missing = await until('the missing-file status', async () => { const text = await status(); return /is missing on disk/.test(text) && text; });
        check(/^"Watched" is missing on disk; changes kept. Use Save As\.$/.test(missing), 'autosave of a deleted file says so: ' + missing);
        await shot('missing-on-disk');

        // (d) Nothing shown anywhere looked like a raw error, an id or an internal path.
        const raw = /Error invoking|E[A-Z]{4,}:|\/private\/|[0-9a-f]{8}-[0-9a-f]{4}-/;
        const seen = [...await alerts(), ...await js(() => window.__status)];
        check(!seen.some(text => raw.test(text)), 'no alert or status text matched a raw-error pattern: ' + seen.filter(text => raw.test(text)).join(' | '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, alerts: window.__alerts})).catch(() => null);
        report.dialogsSeen = report.dialogs;
      }
      try { fs.chmodSync(locked, 0o755); } catch {}
      fs.writeFileSync(path.resolve('test-results', 'quiet-errors-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 60000).unref();
})();
