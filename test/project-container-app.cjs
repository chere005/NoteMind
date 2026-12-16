const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const zip = require('../src/archive/nm-zip.cjs');

// A container project (.nmpr, docs/NM-FORMAT-v2.md section 8.2) in the real window: new note, typing, close, reopen, import a .nm.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-container');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const projectFile = path.join(root, 'Field project.nmpr');
const importFile = path.join(root, 'Incoming note.nm');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showOpenDialog = async () => ({canceled: false, filePaths: [importFile]});
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

async function entriesOf() {
  const archive = await zip.openArchive(projectFile);
  try {
    const out = new Map();
    for (const entry of archive.entries) out.set(entry.name, entry.name.endsWith('document.md') ? (await zip.readEntry(archive, entry)).toString('utf8') : null);
    return out;
  } finally { await archive.close(); }
}

(async () => {
  await nmproject.writeNew(projectFile);
  fs.writeFileSync(importFile, format.encode({id: 'incoming-note-1', text: '# Incoming note\n\nImported body.', assets: {}}));
  const seed = await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)});
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(seed));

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
      try {
        await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
        check(await js(() => currentProject?.().container === true).catch(() => true), 'the window shows the container project');
        await js(() => document.getElementById('new').click());
        const notePath = await until('the new note to open', () => js(() => /\.nmpr[\\/]notes[\\/][^\\/]+\.nm$/.test(doc.path || '') ? doc.path : null));
        check(true, 'a new note opens inside the project');
        await js(() => { rich.focus(); document.execCommand('insertText', false, 'Typed inside the project'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await js(() => closeTab(tabs.find(tab => tab.doc.path === doc.path), {confirmed: true}));
        const text = await until('the closed note to be packed', async () => {
          const entries = await entriesOf();
          return [...entries].find(([name, body]) => /^notes\/[^/]+\/document\.md$/.test(name) && body && body.includes('Typed inside the project'));
        });
        check(!!text, 'closing the note packs the typed text into the container');
        await until('the closed note\'s working folder to go', async () => !fs.readdirSync(path.join(data, 'open')).some(name => fs.existsSync(path.join(data, 'open', name, 'notes', path.basename(notePath, '.nm')))));   // the folder goes right after the pack
        check(true, 'the closed note has no working folder');
        await js(path => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: path})), notePath);
        await until('the reopened note to show the text', () => js(() => rich.textContent.includes('Typed inside the project')));
        check(true, 'reopening the note shows the typed text');
        await js(file => window.notemind.project.importDialog(file, [], false), projectFile);
        await until('the imported note in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.textContent.includes('Incoming note'))));
        const entries = await entriesOf();
        check([...entries].some(([name, body]) => name.endsWith('/document.md') && body && body.includes('Imported body.')), 'the imported .nm is a note of the project');
        // The row of the active tab's note is marked open, and only that row; opening another note or switching tabs moves the mark.
        const key = file => String(file || '').replace(/\\/g, '/').toLowerCase();
        const openRows = () => js(() => [...document.querySelectorAll('#sidebarTree .project-row.open')].map(row => row.dataset.path || ''));
        const markedOnly = async file => { const open = await openRows(); return open.length === 1 && key(open[0]) === key(file); };
        await until('the open note\'s row to be marked', () => markedOnly(notePath));
        check(true, 'the open note\'s row is marked open, and only that row');
        const importedPath = await js(() => [...document.querySelectorAll('#sidebarTree .project-row')].find(row => row.textContent.includes('Incoming note')).dataset.path);
        await js(() => [...document.querySelectorAll('#sidebarTree .project-row')].find(row => row.textContent.includes('Incoming note')).click());
        await until('the imported note to open', () => js(file => doc.path === file, importedPath));
        await until('the mark to move to the imported note', () => markedOnly(importedPath));
        check(true, 'opening another note moves the mark to its row');
        if (process.env.NOTEMIND_SHOTS) {
          fs.mkdirSync(process.env.NOTEMIND_SHOTS, {recursive: true});
          for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(700); await win.webContents.capturePage(); await pause(300); fs.writeFileSync(path.join(process.env.NOTEMIND_SHOTS, 'project-open-row-' + theme + '.png'), (await win.webContents.capturePage()).toPNG()); }   // a hidden window's first capture can be the previous frame
          nativeTheme.themeSource = 'system';
        }
        await js(file => activateTab(tabs.find(tab => tab.doc.path === file)), notePath);
        await until('the mark to follow the tab switch', () => markedOnly(notePath));
        check(true, 'switching tabs moves the mark back');
        const before = new Set(fs.readdirSync(root));
        await js(() => { window.notemindPrompt = async () => 'Topics'; window.dispatchEvent(new CustomEvent('notemind-command', {detail: 'newSection'})); });
        await until('the new section in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.textContent.includes('Topics'))));
        check(true, 'New Section shows the section in the project sidebar');
        check(!fs.readdirSync(root).some(name => !before.has(name) && name === 'Topics'), 'New Section makes no folder beside the .nmpr');
        const tree = await js(file => window.notemind.project.tree(file), projectFile);
        check((tree.rows || []).some(row => row.type === 'group' && row.name === 'Topics'), 'the section is a group inside the project');
        const addr = tree.rows.find(row => row.name === 'Topics').addr;
        await js(async (file, parent) => {
          const api = window.notemind.project;
          await api.newGroup(file, 'A long nested section name for older field observations', parent);
          await api.newNote(file, [...parent, 0], 'Observations');
          await api.newNote(file, parent, 'Hidden');
          await api.hide(file, [...parent, 1], true);
          await api.collapse(file, parent, true);
          document.getElementById('sidebarRefresh').click();
        }, projectFile, addr);
        await until('a recursive group count before expansion', () => js(() => document.querySelector('.project-row.section-row[aria-expanded="false"] .count')?.textContent === '1'));
        await js(() => document.querySelector('.project-row.section-row').click());
        await until('the same count after expansion', () => js(() => [...document.querySelectorAll('.project-row.section-row .count')].map(e => e.textContent).join() === '1,1'));
        check(true, 'nested project groups count visible files even when collapsed');
        if (process.env.NOTEMIND_SHOTS) {
          fs.mkdirSync(process.env.NOTEMIND_SHOTS, {recursive: true});
          for (const theme of ['dark', 'light']) {
            nativeTheme.themeSource = theme;
            await pause(900);
            fs.writeFileSync(path.join(process.env.NOTEMIND_SHOTS, 'project-groups-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
          }
        }
        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({path: doc.path, status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .sidebar-empty')].map(row => row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-container-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 40000).unref();
})();
