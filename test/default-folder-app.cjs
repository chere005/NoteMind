const {app, dialog, nativeTheme, shell, Menu} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// A project is defined by its folder: the Default Workspace shows every note and folder in its own folder with nothing linked by hand,
// picks up what lands there while the app is open, keeps what the user removed from the project out, and leaves other projects' folders alone.
// The data folder is reached through a link (like a relocated Documents or /var -> /private/var): saved projects hold the resolved paths.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('default-folder');
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(data, 'NoteMind'), link = path.join(root, 'data-link');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.symlinkSync(data, link, process.platform === 'win32' ? 'junction' : 'dir');
process.env.NOTEMIND_DATA = link;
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
report.revealed = [];
shell.showItemInFolder = file => { report.revealed.push(file); };

const write = (file, text = '# note\n') => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file; };

(async () => {
  const early = write(path.join(notes, 'Early.md'), '# Early\n');
  const inner = write(path.join(notes, 'Section', 'Inner.md'), '# Inner\n');
  const other = path.join(notes, 'Other Project');
  const linked = write(path.join(other, 'Other Project.nmpr'), JSON.stringify({version: 2, folders: [], files: ['Theirs.md']}));
  write(path.join(notes, 'Other Project', 'Theirs.md'), '# Theirs\n');
  const standalone = path.join(notes, 'Field Notes.nmpr');
  await require('../src/archive/nm-project.cjs').writeNew(standalone);
  const sub = path.join(notes, 'Section', 'Archive');
  write(path.join(sub, 'Year', 'Spring.md'));
  write(path.join(sub, 'Summer.md'));
  write(path.join(sub, '.hidden.md'));
  write(path.join(sub, 'Empty', 'unsupported.bin'));
  const longName = 'A very long note name that keeps going '.repeat(4) + 'to the end.md';
  write(path.join(notes, longName), '# Long\n');
  const late = path.join(notes, 'Late.md');
  // A profile after its first launch: the registry entry of the Default Workspace carries its file (in userData).
  fs.writeFileSync(path.join(data, 'Default Workspace.nmpr'), JSON.stringify({version: 2, folders: [notes, other], excluded: [], files: []}));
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
      const status = () => js(() => document.getElementById('status').textContent);
      const onDisk = () => { try { return JSON.parse(fs.readFileSync(saved, 'utf8')); } catch { return null; } };
      const menuClick = label => js(text => { const button = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find(node => node.textContent.trim() === text); if (!button) return false; button.click(); return true; }, label);
      const contextMenu = file => js(target => document.querySelector('#sidebarTree .tree-row[data-path="' + target.replace(/\\/g, '\\\\') + '"]').dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 200})), file);
      const shot = async (name, target = win) => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) {
          nativeTheme.themeSource = theme;
          await pause(400);
          fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await target.webContents.capturePage()).toPNG());
        }
        nativeTheme.themeSource = 'system';
      };
      try {
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true; });

        check(!!(await js(async () => (await window.notemind.workspaceList()).find(item => item.id === 'default').file)), 'the Default Workspace entry carries its file');
        await until('the note already in the folder', () => hasRow(early));
        check(true, 'a note already in the folder has a row with nothing linked beforehand');
        await until('the long name', async () => (await rows()).some(row => row.includes(longName)));
        check(true, 'a file with a very long name shows');
        await until('the sub-folder section', () => hasRow(path.join(notes, 'Section'), 'tree-row section-row'));
        await until('the note inside the section', () => hasRow(inner));
        check(true, 'a sub-folder shows as a section with its note inside');
        await pause(500);
        check(!(await rows()).some(row => row.includes('Other Project') || row.includes('Theirs')), 'a sub-folder that holds a project file does not show');
        const count = dir => js(folder => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.dataset.path === folder)?.querySelector('.count')?.textContent, dir);
        const total = () => js(() => document.getElementById('note-count').textContent);
        const before = await total();
        check(await count(sub) === '2' && await count(path.dirname(sub)) === '3' && !await hasRow(path.join(sub, 'Summer.md')), 'a never-expanded section counts nested files and excludes hidden or unsupported entries');
        check(!onDisk().folders.includes(notes) && !onDisk().folders.includes(other), 'old whole-folder and project-folder links leave the Default Workspace');
        const toggle = () => js(folder => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.dataset.path === folder).click(), sub);
        await toggle();
        check(await count(path.join(sub, 'Empty')) === '0' && await count(sub) === '2' && await total() === before, 'only an empty section shows zero and expansion leaves the total unchanged');
        await toggle();
        write(path.join(sub, 'Year', 'Autumn.md'));
        await until('a collapsed folder to update', async () => await count(sub) === '3' && Number(await total()) === Number(before) + 1);
        const marker = write(path.join(sub, 'Year', 'Seasons.nmpr'), JSON.stringify({version: 2, files: ['Spring.md', 'Autumn.md']}));
        const nativeProjects = () => Menu.getApplicationMenu().items.find(item => item.label === 'Projects').submenu.items.map(item => item.label);
        await until('late marker to take its subtree out of the section', async () => await count(sub) === '1' && nativeProjects().includes('Seasons'));
        check(nativeProjects().includes('Other Project') && nativeProjects().includes('Field Notes'), 'the native Projects menu includes linked and standalone projects without opening them');
        await js(() => document.getElementById('projectMenu').click());
        await until('the discovered projects in the sidebar menu', () => js(() => ['Field Notes','Other Project','Seasons'].every(name => [...document.querySelectorAll('[role="menuitem"]')].some(item => item.textContent.trim() === name))));
        await shot('document-projects');
        await js(() => document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})));
        fs.unlinkSync(marker);
        await until('the section to return after the marker leaves', async () => await count(sub) === '3' && !nativeProjects().includes('Seasons'));
        check((await js(() => window.notemind.workspaceRecent())).length === 0 && JSON.parse(fs.readFileSync(linked)).version === 2, 'discovery does not open, upgrade, or remember projects');

        write(late, '# Late\n');
        await until('the note written after launch', () => hasRow(late), 8000);
        check(true, 'a note written into the folder after launch gets a row with no click');

        const persisted = await until('the Default Workspace file to list the adopted items', () => { const project = onDisk(); const real = file => fs.realpathSync(file); return project && [early, late, longName && path.join(notes, longName)].every(file => (project.files || []).includes(real(file))) && (project.folders || []).includes(real(path.join(notes, 'Section'))) && project; });
        check(!(persisted.folders || []).concat(persisted.files || []).some(file => file.includes('Other Project')), 'the Default Workspace file on disk lists the adopted items and nothing of the other project');
        await shot('default-folder');

        // A synced Documents folder can disappear before a click reaches a row. The drive itself is still mounted.
        const away = path.join(root, 'temporarily-away');
        const savedLinks = fs.readFileSync(saved, 'utf8');
        fs.renameSync(notes, away);
        await js(file => NoteMindSidebar.entryActions({path: file, type: 'file', name: 'Early.md'}, false)
          .find(item => item.label === 'Open').run(), early);
        await until('the disconnected files and sections to hide', async () => !await hasRow(early) && !await hasRow(path.dirname(inner)));
        const current = await js(() => JSON.parse(localStorage.getItem('notemind.workspaces')).items.find(item => item.id === 'default'));
        check(current.files.includes(early) && current.folders.includes(path.dirname(inner)) && fs.readFileSync(saved, 'utf8') === savedLinks,
          'a missing Documents folder keeps its saved links even when a stale row is clicked');
        fs.renameSync(away, notes);
        await until('the files and projects to return without a click', async () => await hasRow(early) && await hasRow(inner) && nativeProjects().includes('Field Notes'));
        check(fs.readFileSync(saved, 'utf8') === savedLinks, 'reconnecting preserves the saved order and links');

        // F3: with a sub-folder adopted and a top-level note active, New Section and New Notepad work on the project folder, not on the sub-folder.
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), early);
        await until('the note to open', () => js(() => rich.textContent.includes('Early')));
        await js(() => { window.__folders = []; window.addEventListener('notemind-new-in-folder', e => window.__folders.push(e.detail.folder)); window.notemindPrompt = async () => 'Fresh'; });
        await js(() => NoteMindSidebar.newMenu()[1].run());
        await until('the new section', () => hasRow(path.join(notes, 'Fresh'), 'tree-row section-row'));
        check(fs.existsSync(path.join(notes, 'Fresh')) && !fs.existsSync(path.join(notes, 'Section', 'Fresh')) && !fs.existsSync(path.join(data, 'Fresh')) && !fs.readdirSync(data).some(name => name === 'Fresh'), 'New Section with a top-level note active creates a top-level section in the project folder, not in the data folder');
        await js(() => document.getElementById('projectMenu').click());
        await until('the project menu to reveal', () => js(() => !!document.querySelector('[role="menu"]')));
        check(await menuClick('Reveal in File Manager'), 'the project menu offers Reveal in File Manager');
        await until('the reveal', () => report.revealed.length > 0);
        check(report.revealed.at(-1) === notes, 'Reveal in File Manager shows the Default Workspace folder, not its project file: ' + report.revealed.at(-1));
        await js(() => NoteMindSidebar.newNotepad());
        await pause(300);
        check((await js(() => window.__folders)).length === 0 && fs.readdirSync(path.join(notes, 'Section')).sort().join() === 'Archive,Inner.md', 'New Notepad does not create a file inside the first adopted sub-folder');

        // A sentinel note proves a watcher refresh with adoption ran since the last change.
        let sentinels = 0;
        const settled = async () => { const file = write(path.join(notes, 'Sentinel ' + (++sentinels) + '.md')); await until('the sentinel row', () => hasRow(file), 8000); };

        // Remove from Project hides it for good; file Undo and Hidden Items bring it back.
        const removeFromMenu = async (file, label) => { await contextMenu(file); await until('the row menu', () => js(() => !!document.querySelector('[role="menu"]'))); check(await menuClick(label), 'the row menu offers ' + label); await until('the row to leave', async () => !(await hasRow(file))); };
        const hiddenOnDisk = file => { const project = onDisk(); return !!project && (project.excluded || []).includes(file); };
        const show = async name => { await js(() => document.getElementById('projectMenu').click()); await until('the project menu', () => js(() => !!document.querySelector('[role="menu"]'))); check(await menuClick('Hidden Items…'), 'the project menu offers Hidden Items'); await until('the Show entry', () => menuClick('Show ' + name)); };
        await removeFromMenu(late, 'Remove from Project');
        await settled();
        check(!(await hasRow(late)), 'a refresh does not bring a removed item back');
        await until('the hidden path on disk', () => hiddenOnDisk(fs.realpathSync(late)));
        check(!(onDisk().files || []).includes(fs.realpathSync(late)), 'the removed file is in excluded and out of files on disk');
        await js(() => window.dispatchEvent(new CustomEvent('notemind-command', {detail: 'undoFile'})));
        await until('Undo to bring the row back', () => hasRow(late));
        await until('Undo to clear excluded on disk', () => !hiddenOnDisk(fs.realpathSync(late)) && (onDisk().files || []).includes(fs.realpathSync(late)));
        check(true, 'file Undo after Remove from Project brings the row back and clears excluded on disk');

        await removeFromMenu(late, 'Remove from Project');
        await show('Late.md');
        await until('the item to come back', () => hasRow(late));
        check(true, 'Hidden Items, Show brings a file back at once');

        const section = path.join(notes, 'Section');
        await removeFromMenu(section, 'Remove Folder from Project');
        await settled();
        check(!(await hasRow(section, 'tree-row section-row')) && !(await hasRow(inner)), 'a removed folder stays out after a refresh');
        await until('the folder hidden on disk', () => hiddenOnDisk(section));
        await show('Section');
        await until('the folder to come back with its note', async () => (await hasRow(section, 'tree-row section-row')) && (await hasRow(inner)));
        check(true, 'Hidden Items, Show brings a folder back at once');

        // F4: linking a hidden item back lifts its hiding and the row returns.
        await removeFromMenu(late, 'Remove from Project');
        await until('the hidden path on disk again', () => hiddenOnDisk(fs.realpathSync(late)));
        await js(file => NoteMindSidebar.keepGuide(file), late);
        await until('the row after keepGuide', () => hasRow(late));
        await until('excluded to lose the path', () => !hiddenOnDisk(fs.realpathSync(late)) && (onDisk().files || []).includes(fs.realpathSync(late)));
        check(!/Project changed on disk/.test(await status()), 'adding a hidden file back shows its row, clears excluded and raises no conflict: ' + await status());

        // A file deleted on disk leaves the list.
        fs.rmSync(late);
        await until('the deleted row to leave', async () => !(await hasRow(late)), 8000);
        await until('the deleted file to leave the saved list', () => { const project = onDisk(); return project && !(project.files || []).some(file => file.endsWith('Late.md')); });
        check(true, 'a file deleted from the folder leaves the list');

        // F1: after the project is reloaded from disk (saved paths are resolved) each file and folder still has exactly one row, and Remove from Project still sticks.
        const project = onDisk();
        fs.writeFileSync(saved, JSON.stringify({...project, note: 'edited elsewhere'}, null, 1));
        await removeFromMenu(path.join(notes, 'Early.md'), 'Remove from Project');
        await until('the conflict', async () => /Project changed on disk/.test(await status()));
        await js(() => document.getElementById('projectMenu').click());
        await until('the project menu', () => js(() => !!document.querySelector('[role="menu"]')));
        check(await menuClick('Reload Project from Disk'), 'the project menu offers Reload Project from Disk');
        await until('the reload', async () => /Project reloaded from disk/.test(await status()));
        await settled();
        const counts = async file => (await rows()).filter(row => row.includes(':: ' + file + ' ::')).length;
        check((await counts(early)) === 1 && (await counts(section)) === 1 && (await counts(inner)) === 1 && (await counts(path.join(notes, longName))) === 1, 'after a reload from disk every file and folder has exactly one row: ' + (await rows()).join('\n'));
        const reloaded = onDisk();
        check(new Set([...reloaded.files, ...reloaded.folders]).size === reloaded.files.length + reloaded.folders.length, 'the saved project lists nothing twice');
        await removeFromMenu(early, 'Remove from Project');
        await settled();
        check(!(await hasRow(early)), 'Remove from Project still sticks after a reload from disk');
        await until('the hidden path on disk after the reload', () => hiddenOnDisk(fs.realpathSync(early)));

        // H1: a note linked on purpose from inside a hidden folder shows, and the folder stays hidden.
        await removeFromMenu(section, 'Remove Folder from Project');
        await until('the folder hidden on disk for the link check', () => hiddenOnDisk(fs.realpathSync(section)));
        await js(file => NoteMindSidebar.keepGuide(file), inner);
        await until('the linked note inside the hidden folder', () => hasRow(inner));
        await settled();
        check((await hasRow(inner)) && !(await hasRow(section, 'tree-row section-row')), 'a note linked from inside a hidden folder shows while the folder stays hidden');

        const welcome = new Promise(resolve => app.once('browser-window-created', (_, w) => w.webContents.once('did-finish-load', () => resolve(w))));
        Menu.getApplicationMenu().items.find(item => item.label === 'Help').submenu.items.find(item => item.label === 'Welcome Screen').click();
        const start = await welcome;
        const projectNames = () => start.webContents.executeJavaScript("[...document.querySelectorAll('[data-kind=project] .start-row-name')].map(item=>item.textContent)");
        await until('both discovered projects on Welcome', async () => (await projectNames()).join() === 'Field Notes,Other Project');
        await shot('welcome-projects', start);
        const incoming = write(path.join(notes, 'Incoming.nmpr'), '{"version":2}');
        await until('Welcome to refresh while open', async () => (await projectNames()).includes('Incoming'));
        fs.unlinkSync(incoming);
        await until('Welcome to remove the departed project', async () => !(await projectNames()).includes('Incoming'));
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
