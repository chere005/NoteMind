const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmdoc = require('../src/archive/nm-document.cjs');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');

// A project note is named by the project everywhere (tab, window title, tooltips, aria labels), its tab menu offers only project actions,
// Delete on it is the project's own Delete, and saving never adds the .nmpr to the project as a folder.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-note-names');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const shots = process.env.NOTEMIND_SHOTS || '';
const projectFile = path.join(root, 'Field project.nmpr');
const plainFile = path.join(root, 'Plain file.nm');
const report = {root, checks: [], dialogs: [], titles: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let deleteAnswer = 1;   // 1 = Cancel, 0 = Delete in the project's own dialog
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.dialogs.push(request.title + ': ' + (request.message || ''));
  return {response: request.title === 'Delete from Project' ? deleteAnswer : (request.cancelId ?? 0)};
};
dialog.showSaveDialog = async () => ({canceled: true});
dialog.showOpenDialog = async () => ({canceled: true});
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };

(async () => {
  await nmproject.writeNew(projectFile);
  await nmdoc.write({id: '22222222-2222-4222-8222-222222222222', text: '# Plain file\n\nbody\n', assets: {}, meta: {}}, plainFile, {workRoot: path.join(root, 'w')});
  const seed = await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)});
  // The damage an older version left: the project's own file (and a note's address) listed as folders.
  seed.folders = [projectFile, path.join(projectFile, 'notes')];
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(seed));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { const value = await read(); if (value) return value; await pause(80); } throw Error('Timed out waiting for ' + label); };
      const shot = async name => {
        if (!shots) return;
        fs.mkdirSync(shots, {recursive: true});
        for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(400); fs.writeFileSync(path.join(shots, name + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG()); }
        nativeTheme.themeSource = 'system';
      };
      const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-/i, nmpr = /\.nmpr/i;
      const labels = () => js(() => [...document.querySelectorAll('#documentTabs .tab')].map(tab => ({
        text: tab.querySelector('.name').textContent, tip: tab.querySelector('.name').title, closeTip: tab.querySelector('.close').title, aria: tab.querySelector('.close').getAttribute('aria-label'), selected: tab.classList.contains('selected')})));
      const selected = async () => (await labels()).find(tab => tab.selected);
      const title = () => js(() => ({head: document.getElementById('title').textContent, doc: document.title}));
      const status = () => js(() => document.getElementById('status').textContent);
      const tabMenu = async index => {
        report.menuTry = await js(i => { try { const node = document.querySelectorAll('#documentTabs .tab .name')[i]; return String(!!node.oncontextmenu) + ' ' + (node.oncontextmenu ? '' : 'none'); } catch (error) { return error.message; } }, index);
        await js(i => document.querySelectorAll('#documentTabs .tab .name')[i].dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 300, clientY: 60})), index);
        await until('the tab menu', () => js(() => !!document.querySelector('[role=menu]')));
        return js(() => [...[...document.querySelectorAll('[role=menu]')].pop().children].map(node => node.textContent.trim() || '-'));
      };
      const closeMenu = async () => { win.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Escape'}); win.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Escape'}); await until('the menu to close', () => js(() => !document.querySelector('[role=menu]'))); };
      try {
        await js(() => {
          window.__alerts = []; window.addEventListener('error', event => window.__alerts.push('page error: ' + event.message + ' ' + (event.error && event.error.stack))); window.alert = text => { window.__alerts.push(String(text)); }; window.confirm = text => { window.__alerts.push('confirm: ' + text); return true; };
          window.__status = []; new MutationObserver(() => window.__status.push(document.getElementById('status').textContent)).observe(document.getElementById('status'), {childList: true, characterData: true, subtree: true});
        });

        // F6: damage already on disk is repaired once, after load
        await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
        await until('the damaged folders to be dropped', () => js(() => { const stored = JSON.parse(localStorage.getItem('notemind.workspaces') || 'null'); const active = stored?.items.find(w => w.id === stored.active); return !!active?.container && active.folders.length === 0; }));
        check(true, 'a container project with its own .nmpr in folders is repaired on load');

        // F4: a project note shows its name everywhere
        await js(() => document.getElementById('new').click());
        await until('the new note to open', () => js(() => /\.nmpr[\\/]notes[\\/]/.test(doc.path || '')));
        await js(() => { rich.focus(); document.execCommand('insertText', false, 'Field Report'); });
        await js(() => document.getElementById('save').click());
        await until('the tab to carry the name', async () => /Field Report/.test((await selected())?.text || ''));
        await until('the save to settle', async () => !/•/.test((await title()).head));
        for (let i = 0; i < 2; i++) { await js(() => { rich.focus(); const range = getSelection(); range.selectAllChildren(rich); range.collapseToEnd(); document.execCommand('insertParagraph'); document.execCommand('insertText', false, 'more'); }); await js(() => document.getElementById('save').click()); await pause(500); }
        const tab = await selected(), head = await title();
        for (const [label, value] of [['tab text', tab.text], ['tab tooltip', tab.tip], ['close tooltip', tab.closeTip], ['aria-label', tab.aria], ['#title', head.head], ['document.title', head.doc], ['window title', win.getTitle()]]) {
          check(/Field Report/.test(value), label + ' names the note: ' + value);
          check(!uuid.test(value) && !nmpr.test(value), label + ' shows no uuid or .nmpr: ' + value);
        }
        report.titles.push(win.getTitle());
        check(/ — Field project — NoteMind$/.test(win.getTitle()), 'window title names note and project: ' + win.getTitle());
        check(/^Field project › Field Report/.test(tab.tip), 'tooltip is Project › Note: ' + tab.tip);
        const seen = (await js(() => window.__status)).join('|');
        check(!/Could not open folder|ENOTDIR|\.nmpr/.test(seen) && !uuid.test(seen), 'the status line never showed a folder error, .nmpr or uuid: ' + seen);
        const folders = await js(() => JSON.parse(localStorage.getItem('notemind.workspaces')).items.map(w => w.folders));
        check(folders.every(list => !list.some(folder => /\.nmpr/i.test(folder))), 'saving did not add the .nmpr to the project as a folder: ' + JSON.stringify(folders));
        const listed = await js(() => window.notemind.workspaceList());
        check(listed.every(w => !(w.folders || []).some(folder => /\.nmpr/i.test(folder))), 'the registry holds no .nmpr folder');
        await shot('short-name');

        // a long name follows the tree rename
        const longName = ('A very long project note name that goes on and on ').repeat(3).slice(0, 119).trim() + '!';
        await js(name => { window.notemindPrompt = async () => name; }, longName);
        const actions = await js(() => NoteMindProjectTree.noteActions(doc.path).map(item => typeof item === 'string' ? item : item.label));
        check(JSON.stringify(actions) === JSON.stringify(['Rename…', 'Export as .nm…', '-', 'Delete…']), 'noteActions are the project set: ' + actions);
        await js(() => NoteMindProjectTree.noteActions(doc.path)[0].run());
        await until('the tab to follow the rename', async () => (await selected())?.text.startsWith('A very long project note'));
        const renamed = await selected();
        check(renamed.text.length >= 100 && renamed.aria.includes('A very long') && /A very long/.test((await title()).doc), 'tab, aria and title follow the 120-character name');
        check(!uuid.test(renamed.text + renamed.tip + renamed.aria), 'no uuid in the long-name labels');
        check(await js(() => { const name = document.querySelector('#documentTabs .tab.selected .name'); return name.scrollWidth <= name.clientWidth + 1 || getComputedStyle(name).overflow !== 'visible'; }), 'the long name is clipped by the tab');
        await shot('long-name');

        // a second, unnamed note and a file tab
        await js(() => document.getElementById('new').click());
        await until('the second note', () => js(() => tabs.filter(t => /\.nmpr[\\/]notes[\\/]/.test(t.doc.path || '')).length === 2));
        const second = await selected();
        check(second.text === 'Untitled', 'an unnamed empty project note is Untitled: ' + second.text);
        await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), plainFile);
        await until('the file tab', () => js(() => tabs.some(t => t.doc.path && /Plain file\.nm$/.test(t.doc.path))));
        check((await selected()).text === 'Plain file' && (await selected()).tip === plainFile, 'a file tab keeps its name and full path tooltip');
        await js(() => activateTab(tabs[0]));

        // R5: the tab menu of a project note, and of a file
        const menu = await tabMenu(0);
        check(JSON.stringify(menu) === JSON.stringify(['Close Tab', 'Close Other Tabs', 'Move Left', 'Move Right', '-', 'Rename…', 'Export as .nm…', '-', 'Delete…']), 'the project note tab menu is exactly the project set: ' + menu.join(' | '));
        await shot('tab-menu');
        await closeMenu();
        const fileMenu = await tabMenu(2);
        check(fileMenu.includes('Duplicate') || fileMenu.includes('Move to Trash'), 'a file tab still has the file actions: ' + fileMenu.join(' | '));
        await closeMenu();
        await js(() => activateTab(tabs[0]));
        await shot('three-tabs');

        // Delete on the tab: Cancel keeps it, Delete removes row and tab
        await js(() => { rich.focus(); });
        const countBefore = await js(() => tabs.length), pathBefore = await js(() => doc.path);
        deleteAnswer = 1;
        await js(() => window.dispatchEvent(new CustomEvent('notemind-command', {detail: 'deleteNote'})));
        await until('the cancelled delete dialog', () => report.dialogs.some(text => /^Delete from Project/.test(text)));
        await pause(500);
        check(await js(() => tabs.length) === countBefore && await js(() => doc.path) === pathBefore, 'Cancel leaves the tab');
        check(await js(p => [...document.querySelectorAll('#sidebarTree .project-row')].some(r => r.dataset.path === p), pathBefore), 'Cancel leaves the row');
        const dialogsBefore = report.dialogs.length;
        deleteAnswer = 0;
        await js(() => window.dispatchEvent(new CustomEvent('notemind-command', {detail: 'deleteNote'})));
        await until('the tab to close', () => js(n => tabs.length === n - 1, countBefore));
        check(!(await js(p => tabs.some(t => t.doc.path === p), pathBefore)), 'Delete removes the tab');
        await until('the row to go', () => js(p => ![...document.querySelectorAll('#sidebarTree .project-row')].some(r => r.dataset.path === p), pathBefore));
        const deleted = await until('the deletion status after saving the session', async () => {
          const message = await status();
          return /^Deleted “.+” from the project\.$/.test(message) && message;
        });
        check(deleted, 'status says it was deleted: ' + deleted);
        check(report.dialogs.length === dialogsBefore + 1 && /^Delete from Project/.test(report.dialogs[dialogsBefore]), 'the project\'s own Delete dialog was the only dialog: ' + report.dialogs.slice(dialogsBefore).join('; '));
        const alerts = await js(() => window.__alerts);
        check(alerts.length === 0, 'no confirm or alert (none names a .nm file): ' + alerts.join('; '));
        const all = (await js(() => window.__status)).join('|');
        check(!/Could not open folder|ENOTDIR/.test(all) && !uuid.test(all), 'the status line never showed a folder error or uuid');

        // Delete… on an open note's sidebar row, and Delete Group and Its Content… on a group holding an open note: the tabs close, and the
        // next save raises no error.
        const rowByPath = file => js(file => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.dataset.path === file), file);
        const rowMenuRun = async (find, label) => {
          await js(find => { const row = [...document.querySelectorAll('#sidebarTree .project-row')].find(row => find.path ? row.dataset.path === find.path : row.classList.contains('section-row') && row.textContent.includes(find.group)); row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 200})); }, find);
          await until('the row menu', () => js(() => !!document.querySelector('[role="menu"]')));
          const clicked = await js(label => { const button = [...document.querySelectorAll('[role="menu"] [role="menuitem"]')].find(node => node.textContent.trim() === label); if (!button) return false; button.click(); return true; }, label);
          check(clicked, 'the row menu offers ' + label);
        };
        const openTyped = async (file, text) => {
          await js(file => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: file})), file);
          await until('the note to open', () => js(file => doc.path === file, file));
          await js(text => { rich.focus(); document.execCommand('insertText', false, text); }, text);
          await js(() => NoteMindNotes.flush({requireDurable: true}));
          await until('its sidebar row', () => rowByPath(file));
        };
        const saveIsQuiet = async label => {
          await js(() => { window.__status = []; });
          await js(() => document.getElementById('save').click());
          await pause(1200);
          const seenAfter = (await js(() => window.__status)).join('|'), alertsAfter = await js(() => window.__alerts);
          check(!/missing from the project|Draft recovered|could not/i.test(seenAfter + ' ' + await status()) && alertsAfter.length === 0, label + ': the next save raises no error: ' + seenAfter + ' ' + alertsAfter.join('; '));
        };
        deleteAnswer = 0;
        const rowNote = (await js(file => window.notemind.project.newNote(file, [], 'Row delete'), projectFile)).path;
        await openTyped(rowNote, 'Deleted from its row');
        await rowMenuRun({path: rowNote}, 'Delete…');
        await until('the row-deleted note\'s tab to close', () => js(file => !tabs.some(t => t.doc.path === file), rowNote));
        await until('the row to go after Delete…', async () => !(await rowByPath(rowNote)));
        check(true, 'Delete… on the sidebar row closes the note\'s tab');
        await saveIsQuiet('after Delete… on the row');
        await js(file => window.notemind.project.newGroup(file, 'Doomed group', []), projectFile);
        const groupAddr = (await js(file => window.notemind.project.tree(file), projectFile)).rows.find(row => row.type === 'group' && row.name === 'Doomed group').addr;
        const groupNote = (await js((file, addr) => window.notemind.project.newNote(file, addr, 'In the group'), projectFile, groupAddr)).path;
        await openTyped(groupNote, 'Deleted with its group');
        const tabsBefore = await js(() => tabs.length);
        await rowMenuRun({group: 'Doomed group'}, 'Delete Group and Its Content…');
        await until('the grouped note\'s tab to close', () => js(file => !tabs.some(t => t.doc.path === file), groupNote));
        check(await js(() => tabs.length) === tabsBefore - 1, 'deleting the group closes exactly its note\'s tab');
        await saveIsQuiet('after deleting the group');
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, alerts: window.__alerts, history: window.__status.slice(-8), tabs: tabs.map(t => t.doc.path), labels: [...document.querySelectorAll('#documentTabs .tab .name')].map(n => n.textContent)})).catch(() => null);
        report.dialogsSeen = report.dialogs;
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-note-names-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
