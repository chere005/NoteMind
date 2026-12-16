const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// The sidebar and library never list what is gone or is not a note: a missing file's row leaves quietly (no dialog), a linked file that is
// gone is dropped from the Default Workspace's list, copies and bundles are never indexed, and app state moves out of Documents/NoteMind into userData.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('stale-sidebar');
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(documents, 'NoteMind');
const shots = process.env.NOTEMIND_SHOTS || '';
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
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

const write = (file, text = 'x') => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); return file; };
const listing = folder => fs.existsSync(folder) ? fs.readdirSync(folder, {recursive: true}).map(String).filter(name => !name.startsWith('.')).sort().join('|') : '';

(async () => {
  const alive = write(path.join(notes, 'Alive.md'), '# Alive\n\nstays\n');
  const gone = write(path.join(notes, 'Gone.md'), '# Gone soon\n\nbody\n');
  write(path.join(notes, 'Backups', 'Old', 'Backup copy.md'), '# Backup copy\n');
  write(path.join(notes, 'Installation Backups', 'NoteMind 0.35.0.app', 'Contents', 'Resources', 'app', 'node_modules', 'pkg', 'README.md'), '# Package readme\n');
  write(path.join(notes, 'Recovered Myst copy2.tmp'), 'stray');
  write(path.join(notes, 'PDF Markup', 'job.json'), '{}');
  write(path.join(notes, 'Asset Sources', 'a', 'source.bin'), 'bin');
  write(path.join(notes, 'Devices', 'pad-owner.json'), '{}');
  write(path.join(notes, 'Work', 'Backups', 'Mine.md'), '# Mine in a user Backups folder\n');
  write(path.join(notes, 'Work', 'Devices', 'Phone.md'), '# Phone notes\n');
  const linked = write(path.join(root, 'Elsewhere', 'Linked.md'), '# Linked\n');
  const lostLink = path.join(root, 'Elsewhere', 'Lost link.md');
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [notes], files: [linked, lostLink]}));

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
      const rows = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ' :: ' + (row.dataset.path || '') + ' :: ' + (row.querySelector('.title,.name')?.textContent || '')));
      const alerts = () => js(() => window.__alerts || []);
      const status = () => js(() => document.getElementById('status').textContent);
      const library = () => js(async () => (await window.notemind.notes.list({})).map(record => record.path || record.title));
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) {
          nativeTheme.themeSource = theme;
          await pause(400);
          const image = await win.webContents.capturePage();
          fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), image.toPNG());
        }
        nativeTheme.themeSource = 'system';
      };
      try {
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = () => true; });
        // Start-up: app state left Documents/NoteMind, notes and backups did not.
        await until('the migration', () => !fs.existsSync(path.join(notes, 'PDF Markup')) && fs.existsSync(path.join(data, 'work', 'PDF Markup', 'job.json')));
        check(fs.existsSync(path.join(data, 'work', 'Asset Sources', 'a', 'source.bin')) && fs.existsSync(path.join(data, 'devices', 'pad-owner.json')), 'app work and device state moved into userData');
        check(!fs.existsSync(path.join(notes, 'Devices')) && !fs.existsSync(path.join(notes, 'Asset Sources')) && !fs.existsSync(path.join(notes, 'Recovered Myst copy2.tmp')), 'no app-state folder or stray temp file is left in Documents/NoteMind');
        check(fs.existsSync(path.join(notes, 'Backups', 'Old', 'Backup copy.md')) && fs.existsSync(path.join(notes, 'Installation Backups')) && fs.existsSync(alive), 'notes, Backups and Installation Backups stay');

        // The sidebar lists the notes, never the copies, and the library never indexes them.
        await until('the notes in the sidebar', async () => (await rows()).some(row => row.includes('Alive')) && (await rows()).some(row => row.includes('Gone')));
        const shown = (await rows()).join('\n');
        check(!/Backups|node_modules|Package readme|Recovered|PDF Markup|Devices|Asset Sources/.test(shown), 'the sidebar hides copies, bundles and app-state folders:\n' + shown);
        await until('the scan to index the notes', async () => { const paths = await library(); return paths.some(file => file.endsWith('Alive.md')) && paths.some(file => file.endsWith('Gone.md')); });
        const indexed = (await library()).join('\n');
        check(!/Installation|node_modules|Package readme|Recovered|Backup copy/.test(indexed), 'the library indexed nothing from the legacy Backups, bundles or stray temp files:\n' + indexed);
        // A user folder with a legacy name inside another folder is an ordinary folder: listed and indexed.
        const inner = await js(async folder => (await window.notemind.listFolder(folder)).map(item => item.name), path.join(notes, 'Work'));
        check(inner.includes('Backups') && inner.includes('Devices'), 'user folders named Backups and Devices inside a folder are listed: ' + inner);
        await until('the user Backups folder to be indexed', async () => { const paths = await library(); return paths.some(file => file.endsWith('Mine.md')) && paths.some(file => file.endsWith('Phone.md')); });
        const top = await js(async folder => (await window.notemind.listFolder(folder)).map(item => item.name), notes);
        check(!top.includes('Backups') && !top.includes('Devices'), 'the legacy folders directly under Documents/NoteMind stay hidden: ' + top);

        // A linked file that is gone is dropped from the Default Workspace's list: no dimmed row, no dialog, and the saved list no longer holds it.
        await until('the linked file to leave the list', async () => { const list = await js(async (a, b) => { void a; void b; return (await window.notemind.workspaceList()).find(item => item.id === 'default').files; }, lostLink, linked); return !list.includes(lostLink) && list.includes(linked); });
        const shownLinked = (await rows()).join('\n');
        check(/Linked/.test(shownLinked) && !/Lost link|missing/.test(shownLinked), 'the sidebar lists the present linked file and no row for the gone one:\n' + shownLinked);
        const savedDefault = path.join(data, 'Default Workspace.nmpr');
        if (fs.existsSync(savedDefault)) check(!fs.readFileSync(savedDefault).toString('latin1').includes('Lost link'), 'the saved Default Workspace no longer names the gone file');
        check(/Removed 1 missing Notepad from the list/.test(await status()), 'the status line notes the removal: ' + await status());
        check(report.dialogs.length === 0 && (await alerts()).length === 0, 'dropping a gone linked file shows no dialog: ' + report.dialogs.join('; '));
        await shot('missing-linked');

        // Move to Trash on a linked file outside the workspace's folders: the link is kept while the file is in Recently Deleted (the row is
        // hidden), the status is the trash message, and Restore brings the row back.
        const defaultFiles = () => js(async () => (await window.notemind.workspaceList()).find(item => item.id === 'default').files);
        await js(() => { window.__status = []; new MutationObserver(() => window.__status.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), {childList: true, characterData: true, subtree: true}); });
        check(await js(file => NoteMindNotes.trash({path: file}, false), linked), 'the linked file is moved to Trash');
        await until('the trashed link\'s row to hide', async () => !(await rows()).some(row => row.includes(':: ' + linked + ' ::')));
        await pause(1500);
        const trashStatus = (await js(() => window.__status)).join('|');
        check(!/missing Notepad/.test(trashStatus) && /Moved to Trash$/.test(await status()), 'the status is the trash message, not a removal: ' + trashStatus);
        check((await defaultFiles()).includes(linked), 'the trashed linked file stays in the Default Workspace\'s list');
        const entry = (await js(() => window.notemind.notes.deleted())).find(item => item.path === linked);
        check(!!entry, 'the linked file is in Recently Deleted');
        await js(async id => { await window.notemind.notes.restoreDeleted(id, false); window.dispatchEvent(new Event('notes-files-changed')); }, entry.id);
        await until('the restored file on disk', () => fs.existsSync(linked));
        await until('the restored link\'s row', async () => (await rows()).some(row => row.includes(':: ' + linked + ' ::')));
        check((await defaultFiles()).includes(linked), 'Restore brings the linked file\'s row back');

        // Context-menu actions on rows whose file vanished after listing: no dialog or alert, the row goes, Trash is silent.
        for (const action of ['Move to Trash…', 'Rename…', 'Show in File Manager', 'Duplicate', 'Open']) {
          const late = write(path.join(notes, 'Late ' + action.replace(/\W/g, '') + '.md'), '# Late\n');
          await js(() => window.notemind.notes.scan([], {}).catch(() => {}));
          await js(() => document.getElementById('sidebarRefresh').click());
          await until('the row for ' + action, async () => (await rows()).some(row => row.includes(':: ' + late + ' ::')));
          fs.rmSync(late);
          await js(file => document.querySelector('#sidebarTree .tree-row[data-path="' + file.replace(/\\/g, '\\\\') + '"]').dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 200})), late);
          await until('the menu', () => js(() => !!document.querySelector('[role="menu"]')));
          const clicked = await js(label => { const button = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find(node => node.textContent.trim() === label); if (!button) return false; button.click(); return true; }, action);
          check(clicked, 'the menu offers ' + action);
          await until('the row to leave after ' + action, async () => !(await rows()).some(row => row.includes(late)));
          check(report.dialogs.length === 0 && (await alerts()).length === 0, action + ' on a vanished file shows no dialog or alert: ' + report.dialogs.join('; ') + (await alerts()).join('; '));
          if (action !== 'Move to Trash…') check(/no longer there/.test(await status()), action + ' says it is no longer there: ' + await status());
          else check(!/error|ENOENT/i.test(await status()), 'Move to Trash on a vanished file succeeds silently: ' + await status());
        }

        // The trash handler treats a file that is already gone as trashed: it resolves, never rejects.
        const ghost = path.join(notes, 'Ghost.md');
        const trashed = await js(async file => { try { return await window.notemind.trashEntry(file); } catch (error) { return {error: error.message}; } }, ghost);
        check(trashed && trashed.missing === true && !trashed.error, 'trashEntry on a vanished file resolves as already trashed: ' + JSON.stringify(trashed));

        // A library file deleted behind the app's back: clicking its row removes it quietly.
        fs.rmSync(gone);
        await js(file => document.querySelector('#sidebarTree .tree-row[data-path="' + file.replace(/\\/g, '\\\\') + '"]').click(), gone);
        await until('the status for the deleted note', async () => /Gone\.md.*no longer there/.test(await status()));
        check(report.dialogs.length === 0, 'clicking a deleted note shows no dialog: ' + report.dialogs.join('; '));
        await until('the record to leave the library', async () => !(await library()).some(file => file.endsWith('Gone.md')));
        await until('the row to leave the sidebar', async () => !(await rows()).some(row => row.includes('Gone.md') || row.includes(':: Gone')));
        check(true, 'the deleted note left the library and the sidebar');
        await shot('after-click');

        // A normal session writes nothing new into Documents/NoteMind.
        const before = listing(notes);
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), alive);
        await until('Alive to open', () => js(() => rich.textContent.includes('stays')));
        await js(() => { rich.focus(); document.execCommand('insertText', false, ' typed'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await pause(1500);
        check(listing(notes) === before, 'opening and editing a note writes nothing new into Documents/NoteMind: ' + before + ' vs ' + listing(notes));
        check(report.dialogs.length === 0, 'no dialogs at all: ' + report.dialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        report.dialogsSeen = report.dialogs;
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'stale-sidebar-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 60000).unref();
})();
