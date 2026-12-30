const {app, dialog, nativeTheme, ipcMain} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');

// A container project's root ends with a New Notepad row (the root menu's New Note): after its items, never in search, the empty
// state or a read-only project, and a real click on it adds a note at the root even while a note inside a group is active.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('sidebar-top-row-project');
const data = path.join(root, 'data');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_ORIGIN;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const projectFile = path.join(root, 'Field project.nmpr');
const report = {root, checks: [], dialogs: []};
const pause = require('./helpers/app-pause.cjs');
dialog.showMessageBox = async (owner, options) => { const request = options || owner; report.dialogs.push(request.message || 'Unknown dialog'); return {response: request.cancelId ?? 0}; };
// "Open in another window" is another process's lock; the listing's readOnly flag stands in for it.
let readOnly = false;
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (name, job) => handle(name, name === 'project-tree' ? async (...args) => { const listing = await job(...args); return readOnly ? {...listing, readOnly: true} : listing; } : job);

(async () => {
  await nmproject.writeNew(projectFile);
  const seed = await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)});
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(seed));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 60000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); }
        throw Error('Timed out waiting for ' + label);
      };
      const layout = () => js(() => [...document.getElementById('sidebarTree').children].map(node => node.classList.contains('add-row') ? 'add' : node.classList.contains('project-row') ? node.dataset.projectItem + ':' + node.title : node.className));
      const addRows = () => js(() => document.querySelectorAll('#sidebarTree .add-row').length);
      const listing = () => js(file => window.notemind.project.tree(file), projectFile);
      const rerender = () => js(() => { const field = document.getElementById('sidebarSearch'); field.value = ''; field.dispatchEvent(new Event('input')); });
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) {
          nativeTheme.themeSource = theme;
          await pause(600);
          await win.webContents.capturePage();
          await pause(200);
          fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG());
        }
        nativeTheme.themeSource = 'system';
      };
      try {
        await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
        check(await addRows() === 0, 'the empty project has no New Notepad row');
        await js(() => document.getElementById('new').click());
        await until('the first note', async () => (await listing()).rows.length === 1);
        const long = 'Meeting notes with a long title that runs well past the edge of the sidebar';
        await js(async (file, long) => {
          const api = window.notemind.project;
          await api.renameItem(file, [0], long);
          await api.newGroup(file, 'Open group', []); await api.newNote(file, [1], 'Inside the open group');
          await api.newGroup(file, 'Closed group with a long name that will not fit either', []); await api.newNote(file, [2], 'Inside the closed group');
          await api.collapse(file, [2], true);
          await api.newNote(file, [], 'Last root note');
        }, projectFile, long);
        await rerender();
        await until('the project rows', async () => (await layout()).includes('note:Last root note'));
        await pause(300);
        let rows = await layout();
        check(JSON.stringify(rows) === JSON.stringify(['note:' + long, 'group:Open group', 'note:Inside the open group', 'group:Closed group with a long name that will not fit either', 'note:Last root note', 'add']), 'the root ends with one New Notepad row after its items, open and closed groups alike: ' + rows.join(' | '));
        check(await js(() => document.getElementById('note-count').textContent) === '4', 'the note count counts the four notes only');
        check(await js(() => { const add = document.querySelector('#sidebarTree .add-row'), note = document.querySelector('#sidebarTree .project-row.note-row'); return !add.matches('.tree-row') && !add.draggable && !add.dataset.path && !add.dataset.noteId && add.title === 'Create a Notepad' && add.textContent === 'New Notepad' && !!add.querySelector('svg') && Math.abs(add.querySelector('svg').getBoundingClientRect().left - note.querySelector('.row-icon').getBoundingClientRect().left) <= 1; }), 'the row is a plain button with the plus icon, lined up with the root notes');
        check(await js(() => { const add = document.querySelector('#sidebarTree .add-row'), r = add.getBoundingClientRect(), dataTransfer = new DataTransfer(); dataTransfer.setData('application/x-notemind-row', '{}'); return add.dispatchEvent(new DragEvent('dragover', {bubbles: true, cancelable: true, dataTransfer, clientX: r.left + 20, clientY: r.top + 10})); }), 'the row takes no drop');
        await shot('container-project');

        await js(() => { const field = document.getElementById('sidebarSearch'); field.value = 'Inside'; field.dispatchEvent(new Event('input')); });
        await until('search results', () => js(() => !!document.querySelector('#sidebarTree .hit-row')));
        await pause(300);
        check(await addRows() === 0, 'search results have no New Notepad row');
        await js(() => document.querySelector('.side-search .clear').click());
        await until('the tree back', () => addRows().then(count => count === 1));

        // A note inside a group is active; the row still adds its note at the root.
        const inside = (await listing()).rows[1].children[0].path;
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), inside);
        await until('the group note to open', () => js(file => doc.path === file, inside));
        const place = () => js(() => { const row = document.querySelector('#sidebarTree .add-row'), r = row.getBoundingClientRect(), x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); return document.elementFromPoint(x, y)?.closest('.add-row') === row ? {x, y} : null; });
        // The sidebar moves a little when the note has just opened: the click goes where the row stays.
        let point = null, still = 0;
        await until('the sidebar to be still', async () => { const next = await place(); still = next && point && next.x === point.x && next.y === point.y ? still + 1 : 0; point = next; return still >= 8; });
        check(!!point, 'the row is under its own centre');
        win.webContents.sendInputEvent({type: 'mouseMove', ...point}); await pause(80);
        win.webContents.sendInputEvent({type: 'mouseDown', button: 'left', clickCount: 1, ...point});
        win.webContents.sendInputEvent({type: 'mouseUp', button: 'left', clickCount: 1, ...point});
        const after = await until('the new root note', async () => { const result = await listing(); return result.rows.length === 5 && result; });
        const made = after.rows[4];
        check(made.type === 'note' && after.rows[1].children.length === 1 && after.rows[2].children.length === 1, 'a real click adds a note at the root, not in the active note\'s group');
        await until('the new note to open', () => js(file => doc.path === file, made.path));
        await until('the new row', async () => { const list = await layout(); return list.length === 7 && list[6] === 'add' && list[5].startsWith('note:'); });
        check(await js(() => document.getElementById('note-count').textContent) === '5', 'the new note opens, is listed above the row and counts once');

        readOnly = true;
        await rerender();
        await until('the read-only notice', () => js(() => [...document.querySelectorAll('#sidebarTree .empty-tree')].some(node => node.textContent.startsWith('Read only'))));
        rows = await layout();
        check(!rows.includes('add') && rows.filter(row => /^(note|group):/.test(row)).length === 6, 'a read-only project lists its items without the New Notepad row: ' + rows.join(' | '));
        readOnly = false;
        await rerender();
        await until('the row back', () => addRows().then(count => count === 1));
        check(report.dialogs.length === 0, 'no dialog was shown: ' + report.dialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await layout().catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'sidebar-top-row-project-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 600000).unref();
})();
