const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const {dragDriver} = require('./helpers/drag-driver.cjs');

// An unsaved Notepad (a draft) in the sidebar drags onto a folder section and is saved there as a .nm without a dialog; a second one
// with the same title gets a free name; a draft shows nothing over a file row.
const root = path.resolve('test-results', 'draft-drag-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const work = path.join(root, 'Work'), section = path.join(work, 'Section');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};
dialog.showSaveDialog = async () => { report.unexpectedDialogs.push('save dialog'); return {canceled: true}; };

(async () => {
  for (const dir of [work, section]) fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(work, 'One.md'), '# One\n\nbody\n');
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [work], files: []}));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 9000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { const value = await read(); if (value) return value; await pause(60); }
        throw Error('Timed out waiting for ' + label);
      };
      const dbg = win.webContents.debugger;
      const {dragRow, at} = dragDriver({dbg, js});
      const names = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => (row.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '')).join('|'));
      const drafts = () => js(() => [...document.querySelectorAll('#sidebarTree .note-row[data-note-id]')].map(row => row.querySelector('.title').textContent));
      const openRow = file => js(file => !!document.querySelector('#sidebarTree .tree-row.open[data-path="' + file.replace(/\\/g, '\\\\') + '"]'), file);
      const newDraft = async text => {
        await js(text => { document.getElementById('new').click(); const rich = document.getElementById('rich'); rich.focus(); document.execCommand('insertText', false, text); }, text);
        await until('the draft row for ' + text.split('\n')[0], async () => (await drafts()).includes(text.split('\n')[0]));
      };
      const documentText = file => cp.execFileSync(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xOf', file, 'document.md'], {windowsHide:true,encoding: 'utf8'});
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('Input.setInterceptDrags', {enabled: true});
        await until('the folder in the sidebar', async () => (await names()).includes('Section'));
        await newDraft('Drag Draft\nfirst body line');

        // Over a file row a draft is refused; over a folder it shows the drop target.
        let seen = await dragRow('Drag Draft', at('One.md', .5), {release: false});
        check(seen.marks.length === 0, 'a draft over a file row shows nothing: ' + seen.marks.join());
        seen = await dragRow('Drag Draft', at('Work', .2), {release: false});
        check(seen.marks.join() === 'drop-target', 'a draft over a folder shows only the drop target, not before/after: ' + seen.marks.join());
        check((await drafts()).includes('Drag Draft') && !fs.readdirSync(section).length, 'a cancelled drag saves nothing');

        // An unsaved edit made last is part of the file.
        await js(() => { const rich = document.getElementById('rich'); rich.focus(); document.execCommand('insertText', false, ' EDITED-LAST'); });
        seen = await dragRow('Drag Draft', at('Section', .5));
        check(seen.marks.join() === 'drop-target', 'a folder section shows the drop target for a draft');
        const file = path.join(section, 'Drag Draft.nm');
        await until('the file in the section', async () => fs.existsSync(file));
        check(true, 'the draft was saved as a .nm named after its title inside the folder');
        await until('the draft row gone', async () => !(await drafts()).includes('Drag Draft'));
        check(true, 'the draft leaves the library list');
        await until('the open tab on the saved file', () => openRow(file));
        check(true, 'the open tab now shows the saved file');
        check(/EDITED-LAST/.test(documentText(file)), 'unsaved edits in the open tab are in the file');
        await until('the status', async () => /^Saved Drag Draft\.nm into Section\.$/.test(await js(() => document.getElementById('status').textContent)));
        check(true, 'the status reports the save');

        // Same title again: a free name.
        await newDraft('Drag Draft\nsecond body');
        await dragRow('Drag Draft', at('Section', .5));
        const second = path.join(section, 'Drag Draft (2).nm');
        await until('the second file', async () => fs.existsSync(second));
        check(/second body/.test(documentText(second)) && /EDITED-LAST/.test(documentText(file)), 'a second draft with the same title gets a new name and clobbers nothing');
        await until('the second draft row gone', async () => !(await drafts()).includes('Drag Draft'));
        check(report.unexpectedDialogs.length === 0, 'no dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'draft-drag-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
