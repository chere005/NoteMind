const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// A project is defined by its folder: the Default Workspace shows every note and folder in its own folder with nothing linked by hand,
// picks up what lands there while the app is open, keeps what the user removed from the project out, and leaves other projects' folders alone.
const root = path.resolve('test-results', 'default-folder-' + Date.now());
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(data, 'NoteMind');
const shots = process.env.NOTEMIND_SHOTS || '';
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
  const early = write(path.join(notes, 'Early.md'), '# Early\n');
  const inner = write(path.join(notes, 'Section', 'Inner.md'), '# Inner\n');
  write(path.join(notes, 'Other Project', 'Other Project.nmpr'), 'PK');
  write(path.join(notes, 'Other Project', 'Theirs.md'), '# Theirs\n');
  const longName = 'A very long note name that keeps going '.repeat(4) + 'to the end.md';
  write(path.join(notes, longName), '# Long\n');
  const late = path.join(notes, 'Late.md');
  const saved = path.join(data, 'Default Workspace.nmpr');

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
      const rows = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ' :: ' + (row.dataset.path || '') + ' :: ' + row.textContent));
      const hasRow = async (file, kind = '') => (await rows()).some(row => row.includes(kind + ' :: ' + file + ' ::') || (!kind && row.includes(':: ' + file + ' ::')));
      const onDisk = () => { try { return JSON.parse(fs.readFileSync(saved, 'utf8')); } catch { return null; } };
      const menuClick = label => js(text => { const button = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find(node => node.textContent.trim() === text); if (!button) return false; button.click(); return true; }, label);
      const contextMenu = file => js(target => document.querySelector('#sidebarTree .tree-row[data-path="' + target.replace(/\\/g, '\\\\') + '"]').dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 200})), file);
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) {
          nativeTheme.themeSource = theme;
          await pause(400);
          fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
        }
        nativeTheme.themeSource = 'system';
      };
      try {
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true; });

        await until('the note already in the folder', () => hasRow(early));
        check(true, 'a note already in the folder has a row with nothing linked beforehand');
        await until('the long name', async () => (await rows()).some(row => row.includes(longName)));
        check(true, 'a file with a very long name shows');
        await until('the sub-folder section', () => hasRow(path.join(notes, 'Section'), 'tree-row section-row'));
        await until('the note inside the section', () => hasRow(inner));
        check(true, 'a sub-folder shows as a section with its note inside');
        await pause(500);
        check(!(await rows()).some(row => row.includes('Other Project') || row.includes('Theirs')), 'a sub-folder that holds a project file does not show');

        write(late, '# Late\n');
        await until('the note written after launch', () => hasRow(late), 8000);
        check(true, 'a note written into the folder after launch gets a row with no click');

        const persisted = await until('the Default Workspace file to list the adopted items', () => { const project = onDisk(); const real = file => fs.realpathSync(file); return project && [early, late, longName && path.join(notes, longName)].every(file => (project.files || []).includes(real(file))) && (project.folders || []).includes(real(path.join(notes, 'Section'))) && project; });
        check(!(persisted.folders || []).concat(persisted.files || []).some(file => file.includes('Other Project')), 'the Default Workspace file on disk lists the adopted items and nothing of the other project');
        await shot('default-folder');

        // Remove from Project hides it for good; Hidden Items brings it back.
        await contextMenu(late);
        await until('the row menu', () => js(() => !!document.querySelector('[role="menu"]')));
        check(await menuClick('Remove from Project'), 'the row menu offers Remove from Project');
        await until('the row to leave', async () => !(await hasRow(late)));
        await js(() => document.getElementById('sidebarRefresh').click());
        await pause(1500);
        check(!(await hasRow(late)), 'a refresh does not bring a removed item back');
        const hidden = await until('the hidden path on disk', () => { const project = onDisk(); return project && (project.excluded || []).includes(fs.realpathSync(late)) && project; });
        check(!(hidden.files || []).includes(fs.realpathSync(late)), 'the removed file is in excluded and out of files on disk');
        await js(() => document.getElementById('projectMenu').click());
        await until('the project menu', () => js(() => !!document.querySelector('[role="menu"]')));
        check(await menuClick('Hidden Items…'), 'the project menu offers Hidden Items');
        await until('the Show entry', async () => (await menuClick('Show Late.md')));
        await until('the item to come back', () => hasRow(late));
        check(true, 'Show in Hidden Items brings the item back at once');

        // A file deleted on disk leaves the list.
        fs.rmSync(late);
        await until('the deleted row to leave', async () => !(await hasRow(late)), 8000);
        await until('the deleted file to leave the saved list', () => { const project = onDisk(); return project && !(project.files || []).some(file => file.endsWith('Late.md')); });
        check(true, 'a file deleted from the folder leaves the list');

        check(report.dialogs.length === 0 && (await js(() => window.__alerts)).length === 0, 'no dialog was shown: ' + report.dialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        report.dialogsSeen = report.dialogs;
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'default-folder-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 60000).unref();
})();
