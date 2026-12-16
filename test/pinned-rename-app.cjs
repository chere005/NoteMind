const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');

// Rename… on a saved note's row under "Pinned" (a library row, named by the note's title) renames the file by its real name:
// the prompt shows the file's stem, the extension is kept, the folder row stays, and the open tab follows and still saves.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('pinned-rename');
const data = path.join(root, 'data'), notes = path.join(root, 'Documents', 'NoteMind');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', path.join(root, 'Documents'));
app.disableHardwareAcceleration();

const report = {root, checks: [], dialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = name => (...args) => { const request = args.find(value => value && typeof value === 'object') || {}; report.dialogs.push(name + ': ' + (request.message || args[0] || 'unknown')); return Promise.resolve({response: request.cancelId ?? 0, canceled: true}); };
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };
dialog.showMessageBox = record('message box');
dialog.showSaveDialog = record('save dialog');
dialog.showOpenDialog = record('open dialog');

(async () => {
  const pinnedFile = path.join(notes, 'Pinned file.nm'), renamedFile = path.join(notes, 'Renamed pin.nm');
  await nmdoc.write({id: '33333333-3333-4333-8333-333333333333', text: '# Content title\n\nbody\n', assets: {}, meta: {pinned: true}}, pinnedFile, {workRoot: path.join(root, 'w')});
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [notes], files: []}));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const status = () => js(() => document.getElementById('status').textContent);
      // The first row after the "Pinned" header for a path.
      const pinnedRow = file => js(file => { const header = [...document.querySelectorAll('#sidebarTree .library-section')].find(node => node.textContent === 'Pinned'); let node = header?.nextElementSibling; while (node && !node.classList.contains('library-section')) { if (node.dataset.path === file) return true; node = node.nextElementSibling; } return false; }, file);
      try {
        await js(() => {
          window.__alerts = []; window.addEventListener('error', event => window.__alerts.push('page error: ' + event.message)); window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true;
          window.__status = []; new MutationObserver(() => window.__status.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), {childList: true, characterData: true, subtree: true});
        });
        await until('the pinned row', () => pinnedRow(pinnedFile), 30000);
        check(true, 'the pinned note is listed under Pinned');
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), pinnedFile);
        await until('the note to open', () => js(file => doc.path === file && rich.textContent.includes('body'), pinnedFile));
        await js(() => { window.__prefill = null; window.notemindPrompt = async (title, value) => { window.__prefill = value; return 'Renamed pin'; }; });
        await js(file => { const header = [...document.querySelectorAll('#sidebarTree .library-section')].find(node => node.textContent === 'Pinned'); let node = header.nextElementSibling; while (node.dataset.path !== file) node = node.nextElementSibling; node.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 200})); }, pinnedFile);
        await until('the row menu', () => js(() => !!document.querySelector('[role="menu"]')));
        const clicked = await js(() => { const button = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find(node => node.textContent.trim() === 'Rename…'); if (!button) return false; button.click(); return true; });
        check(clicked, 'the pinned row offers Rename…');
        await until('the file to be renamed', () => !fs.existsSync(pinnedFile) && fs.readdirSync(notes).length === 1);
        const listed = fs.readdirSync(notes);
        check(JSON.stringify(listed) === JSON.stringify(['Renamed pin.nm']), 'the renamed file keeps its .nm extension: ' + listed.join(', '));
        check(await js(() => window.__prefill) === 'Pinned file', 'the prompt offers the file\'s own name: ' + await js(() => window.__prefill));
        await until('the tab to follow the rename', () => js(file => doc.path === file, renamedFile));
        await until('the pinned row to follow the rename', () => pinnedRow(renamedFile));
        await until('the folder row for the renamed file', () => js(file => [...document.querySelectorAll('#sidebarTree .tree-row')].filter(row => row.dataset.path === file).length >= 2, renamedFile));
        check(true, 'the file stays listed in its folder and under Pinned');
        await js(() => { rich.focus(); const range = getSelection(); range.selectAllChildren(rich); range.collapseToEnd(); document.execCommand('insertText', false, ' typed after rename'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await js(() => document.getElementById('save').click());
        await pause(800);
        const after = (await js(() => window.__status)).join('|');
        check(!/Choose a \.nm|Draft recovered|missing|could not/i.test(after), 'saving the renamed note raises no error: ' + after);
        fs.mkdirSync(path.join(root, 'r'), {recursive: true});
        const saved = await nmdoc.read(renamedFile, {directory: path.join(root, 'r')}).catch(error => ({text: 'read failed: ' + error.message}));
        check(/typed after rename/.test(saved.text || ''), 'the edit is saved into the renamed file');
        check(report.dialogs.length === 0 && (await js(() => window.__alerts)).length === 0, 'no dialog or alert: ' + report.dialogs.join('; ') + (await js(() => window.__alerts)).join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({path: doc.path, status: document.getElementById('status').textContent, history: (window.__status || []).slice(-8), rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .library-section')].map(row => row.className + ' :: ' + (row.dataset.path || '') + ' :: ' + row.textContent)})).catch(() => null);
        report.files = fs.existsSync(notes) ? fs.readdirSync(notes) : [];
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'pinned-rename-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 70000).unref();
})();
