const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// The main section of the Default Workspace (its loose notes and drafts) ends with its own New Notepad row, before the first folder:
// in both sort modes, with folders open or closed, never in search, a library filter or the empty state, and a real click on it
// makes an unfiled draft even while a note inside a folder is the active one.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('sidebar-top-row');
const data = path.join(root, 'data'), notes = path.join(data, 'NoteMind');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_ORIGIN;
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
const write = (file, text) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file; };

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
    // The tree as a list: 'add' (the top-level row), 'add:<folder>' (a folder's row), 'section:<path>', 'note:<path>', 'draft'.
    const layout = () => js(() => [...document.getElementById('sidebarTree').children].map(node => node.classList.contains('add-row') ? (node.title === 'Create a Notepad' ? 'add' : 'add:' + node.title) : node.classList.contains('section-row') ? 'section:' + (node.dataset.path || node.textContent) : node.dataset.path ? 'note:' + node.dataset.path : node.dataset.noteId ? 'draft' : node.className));
    const addRows = () => js(() => document.querySelectorAll('#sidebarTree .add-row').length);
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
    const sort = async label => { await js(label => NoteMindSidebar.menuItems().find(item => item.label === 'Sort Notepads').submenu.find(item => item.label === label).run(), label); await pause(200); };
    // A real mouse click at the middle of the top-level row.
    const clickTopRow = async () => {
      const point = await js(() => { const row = [...document.querySelectorAll('#sidebarTree .add-row')].find(node => node.title === 'Create a Notepad'); row.scrollIntoView({block: 'nearest'}); const r = row.getBoundingClientRect(); const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2); return document.elementFromPoint(x, y)?.closest('.add-row') === row ? {x, y} : null; });
      if (!point) throw Error('the top-level row is not under its own centre');
      win.webContents.sendInputEvent({type: 'mouseMove', ...point}); await pause(80);
      win.webContents.sendInputEvent({type: 'mouseDown', button: 'left', clickCount: 1, ...point});
      win.webContents.sendInputEvent({type: 'mouseUp', button: 'left', clickCount: 1, ...point});
      await pause(300);
    };
    try {
      await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true; });
      // A fresh window opens one blank draft; closing it leaves a placeholder and an empty project.
      await until('the first sidebar', () => js(() => document.getElementById('sidebarTree').children.length > 0));
      await js(() => { for (const tab of [...tabs]) if (!tab.doc.path && !tab.placeholder) closeTab(tab, {confirmed: true}); });
      await until('the empty state', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
      await pause(300);
      check(await addRows() === 0, 'the empty state has no New Notepad row');

      const loose = write(path.join(notes, 'A loose note with a very long title that keeps going well past the sidebar edge.md'), '# Loose\n');
      const second = write(path.join(notes, 'Second loose note.md'), '# Second\n');
      const alpha = path.join(notes, 'Alpha section'), beta = path.join(notes, 'Beta section with a long folder name that will not fit');
      const inside = write(path.join(alpha, 'Inside alpha with another quite long title for the row.md'), '# Inside alpha\n');
      write(path.join(beta, 'Inside beta.md'), '# Inside beta\n');
      await until('the loose notes and sections', async () => { const rows = await layout(); return rows.includes('note:' + loose) && rows.includes('note:' + second) && rows.includes('section:' + alpha) && rows.includes('section:' + beta); });
      await pause(400);

      const topOrder = rows => { const add = rows.indexOf('add'), firstSection = rows.findIndex(row => row.startsWith('section:')), lastTop = Math.max(...rows.map((row, i) => (row.startsWith('note:') && path.dirname(row.slice(5)) === notes) || row === 'draft' ? i : -1)); return rows.filter(row => row === 'add').length === 1 && add > lastTop && add === firstSection - 1; };
      const setOpen = async (folder, open) => { if (await js(folder => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.dataset.path === folder).getAttribute('aria-expanded'), folder) !== String(open)) await js(folder => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.dataset.path === folder).click(), folder); await until('the section to ' + (open ? 'open' : 'close'), () => js((folder, open) => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.dataset.path === folder).getAttribute('aria-expanded') === String(open), folder, open)); await pause(150); };
      await setOpen(alpha, false); await setOpen(beta, false);
      for (const label of ['Manual', 'Title']) {
        await sort(label);
        const rows = await layout();
        check(topOrder(rows) && !rows.some(row => row.startsWith('add:')), label + ' sort: one top-level New Notepad row right after the loose notes and before the first (collapsed) folder: ' + rows.join(' | '));
      }
      const before = await js(() => document.getElementById('note-count').textContent);
      check(before === '4', 'the note count counts the four notes: ' + before);
      await setOpen(alpha, true);
      await until('the open section', async () => (await layout()).includes('note:' + inside));
      for (const label of ['Title', 'Manual']) {
        await sort(label);
        const rows = await layout();
        check(topOrder(rows) && rows.filter(row => row.startsWith('add:')).length === 1 && rows.indexOf('add:Create a Notepad in this folder') === rows.indexOf('note:' + inside) + 1 && rows.indexOf('section:' + beta) === rows.length - 1, label + ' sort with one folder open: the folder keeps its own row and the closed one has none: ' + rows.join(' | '));
      }
      check(await js(() => document.getElementById('note-count').textContent) === before && await js(() => [...document.querySelectorAll('#sidebarTree .add-row')].every(node => !node.matches('.tree-row') && !node.draggable && !node.dataset.path && !node.dataset.noteId)), 'the rows leave the note count alone and are not tree rows, draggable or addressed');
      check(await js(() => { const top = [...document.querySelectorAll('#sidebarTree .add-row')].find(node => node.title === 'Create a Notepad'), note = document.querySelector('#sidebarTree .note-row'); return parseFloat(top.style.paddingLeft) === 8 && Math.abs(top.querySelector('svg').getBoundingClientRect().left - note.querySelector('.row-icon').getBoundingClientRect().left) <= 1; }), 'the top-level row lines up with the top-level notes');
      await shot('link-project');

      // Search and a library filter list matches only.
      await js(() => { const field = document.getElementById('sidebarSearch'); field.value = 'Inside'; field.dispatchEvent(new Event('input')); });
      await until('search results', () => js(() => !!document.querySelector('#sidebarTree .hit-row')));
      await pause(300);
      check(await addRows() === 0, 'search results have no New Notepad row');
      await js(() => document.querySelector('.side-search .clear').click());
      await until('the tree back', () => addRows().then(count => count === 2));
      await js(() => NoteMindSidebar.menuItems().find(item => item.label === 'Pinned Notepads').run());
      await until('the library filter', () => js(() => !!document.querySelector('#sidebarTree .library-filter-back')));
      await pause(200);
      check(await addRows() === 0, 'a library filter has no New Notepad row');
      await js(() => document.querySelector('#sidebarTree .library-filter-back').click());
      await until('the tree back', () => addRows().then(count => count === 2));

      // With a note inside a folder active, the top-level row still makes an unfiled draft (the toolbar plus would use that folder).
      await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), inside);
      await until('the folder note to open', () => js(file => doc.path === file, inside));
      await js(() => { window.__folders = []; window.addEventListener('notemind-new-in-folder', event => window.__folders.push(event.detail.folder)); });
      const tabsBefore = await js(() => tabs.length);
      const alphaBefore = fs.readdirSync(alpha).sort().join();
      await clickTopRow();
      await until('the new draft', () => js(count => tabs.length === count + 1 && !doc.path, tabsBefore));
      check(await js(() => !doc.path && !doc.initialFolder && window.__folders.length === 0), 'a real click on the top-level row opens an unfiled draft, not a note in the active note\'s folder');
      await pause(500);
      check(fs.readdirSync(alpha).sort().join() === alphaBefore && fs.readdirSync(notes).filter(name => !name.startsWith('.')).length === 4, 'no file was created in the folder or the project');
      const rows = await layout();
      check(rows.filter(row => row === 'draft').length === 1 && rows.indexOf('draft') < rows.indexOf('add') && topOrder(rows), 'the new draft is listed in the main section, above the New Notepad row: ' + rows.join(' | '));
      check(await js(() => document.getElementById('note-count').textContent) === '5', 'the count grows by the draft only');
      await sort('Title');
      check(topOrder(await layout()), 'sorted: the row stays after the draft and loose notes');
      await sort('Manual');

      // Manual order: the row takes no drop, and dropping the first top-level row after the last one still works.
      const dragged = await js(() => {
        const tree = document.getElementById('sidebarTree'), nodes = [...tree.children], add = nodes.find(node => node.title === 'Create a Notepad');
        const tops = nodes.slice(0, nodes.indexOf(add)), source = tops[0], target = tops[tops.length - 1], dataTransfer = new DataTransfer();
        const at = (node, fraction) => { const r = node.getBoundingClientRect(); return {bubbles: true, cancelable: true, dataTransfer, clientX: Math.round(r.left + 30), clientY: Math.round(r.top + r.height * fraction)}; };
        source.dispatchEvent(new DragEvent('dragstart', {bubbles: true, cancelable: true, dataTransfer}));
        const overAdd = !add.dispatchEvent(new DragEvent('dragover', at(add, .5))) || !add.dispatchEvent(new DragEvent('dragover', at(add, .9)));
        const marked = add.matches('.drop-before,.drop-after,.drop-target,.drop-over');
        const overLast = !target.dispatchEvent(new DragEvent('dragover', at(target, .9)));
        target.dispatchEvent(new DragEvent('drop', at(target, .9)));
        source.dispatchEvent(new DragEvent('dragend', {bubbles: true, dataTransfer}));
        return {overAdd, marked, overLast, moved: source.dataset.noteId ? 'draft' : 'note:' + source.dataset.path, count: tops.length};
      });
      await pause(300);
      const reordered = await layout();
      check(!dragged.overAdd && !dragged.marked, 'the New Notepad row is not a drop target for a dragged top-level row');
      check(dragged.overLast && dragged.count === 3 && reordered.indexOf(dragged.moved) === reordered.indexOf('add') - 1 && topOrder(reordered), 'dropping after the last top-level row puts it last, just above the New Notepad row: ' + reordered.join(' | '));
      // The contrast: with the same note active, the toolbar's New Notepad does pick its folder.
      await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), inside);
      await until('the folder note to open again', () => js(file => doc.path === file, inside));
      await js(() => NoteMindSidebar.newNotepad());
      await until('the toolbar draft', () => js(() => !doc.path && window.__folders.length === 1));
      check(await js(folder => window.__folders[0] === folder && doc.initialFolder === folder, alpha), 'with that note active the toolbar plus targets its folder, so the scenario is the one that matters');
      check(report.dialogs.length === 0 && (await js(() => window.__alerts)).length === 0, 'no dialog was shown: ' + report.dialogs.join('; '));
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      report.state = await layout().catch(() => null);
      const image = await win.webContents.capturePage().catch(() => null);
      if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
    }
    fs.writeFileSync(path.resolve('test-results', 'sidebar-top-row-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 60000).unref();
