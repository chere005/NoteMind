const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const {dragDriver} = require('./helpers/drag-driver.cjs');

// Dragging in the sidebar of a container project (docs/NM-FORMAT-v2.md section 8.2) with real drag events: reorder, a note into a group,
// a group into a group (and the refusals), a search result into a group, and Move Up/Down in the item menu.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-drag');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const projectFile = path.join(root, 'Drag project.nmpr');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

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
      const until = async (label, read, ms = 9000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { const value = await read(); if (value) return value; await pause(60); }
        throw Error('Timed out waiting for ' + label);
      };
      const dbg = win.webContents.debugger;
      // the tree as the main process holds it: names in order, groups with their children
      const outline = () => js(file => window.notemind.project.tree(file).then(data => { const walk = rows => rows.map(row => row.type === 'group' ? row.name + '[' + walk(row.children).join(',') + ']' : row.name); return walk(data.rows).join(','); }), projectFile);
      const {rowPoint, marks, dragRow, at} = dragDriver({dbg, js});
      const becomes = async (label, expected, searching = false) => { await until(label, async () => await outline() === expected);
        if (searching) return;
        const names = expected.split(/[\[\],]/).filter(Boolean);
        await until(label + ' in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].map(row => (row.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '')).join('|')).then(rows => rows === names.join('|')));
      };
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('Input.setInterceptDrags', {enabled: true});
        await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
        // Alpha, Beta, Gamma, two groups
        await js(async file => {
          const api = window.notemind.project;
          for (const name of ['Alpha', 'Beta', 'Gamma']) await api.newNote(file, [], name);
          await api.newGroup(file, 'Folder A', []); await api.newGroup(file, 'Folder B', []);
        }, projectFile);
        await js(() => document.getElementById('sidebarSearch').dispatchEvent(new Event('input')));
        await until('five rows', async () => (await js(() => document.querySelectorAll('#sidebarTree .project-row').length)) === 5);
        check(await outline() === 'Alpha,Beta,Gamma,Folder A[],Folder B[]', 'the project starts in creation order');

        // Reorder: Gamma dropped on the top half of Alpha goes before it.
        let seen = await dragRow('Gamma', at('Alpha', .2));
        check(seen.marks.join() === 'drop-before', 'the row under the pointer shows a before indicator: ' + seen.marks.join());
        await becomes('reordered', 'Gamma,Alpha,Beta,Folder A[],Folder B[]');
        check(true, 'dragging a note onto the top of another reorders it');
        seen = await dragRow('Gamma', at('Beta', .8));
        check(seen.marks.join() === 'drop-after', 'an after indicator shows on the lower half: ' + seen.marks.join());
        await becomes('reordered again', 'Alpha,Beta,Gamma,Folder A[],Folder B[]');
        check(true, 'dragging a note onto the lower half of another puts it after');

        // A note onto a group.
        seen = await dragRow('Beta', at('Folder A', .5));
        check(seen.marks.join() === 'drop-target', 'a group shows the drop target for an inside drop');
        await becomes('beta in the group', 'Alpha,Gamma,Folder A[Beta],Folder B[]');
        check(true, 'dragging a note onto a group moves it inside');

        // A group onto a group (nesting), after the refusals.
        seen = await dragRow('Folder A', at('Folder A', .5));
        check(seen.marks.length === 0, 'a group shows no indicator over itself');
        check(await outline() === 'Alpha,Gamma,Folder A[Beta],Folder B[]', 'dropping a group on itself changes nothing');
        await dragRow('Folder B', at('Folder A', .5));
        await becomes('nested', 'Alpha,Gamma,Folder A[Beta,Folder B[]]');
        // Nesting leaves the flat row order unchanged. Wait for the new addresses before dragging again.
        await until('the sidebar to render Folder B inside Folder A', () => js(() =>
          window.NoteMindProjectTree.last?.rows.find(row => row.name === 'Folder A')?.children.some(row => row.name === 'Folder B')));
        check(true, 'dragging a group onto a group nests it');
        seen = await dragRow('Folder A', at('Folder B', .5));
        check(seen.marks.length === 0, 'a group shows no indicator over its own descendant: ' + seen.marks.join());
        await pause(400);
        check(await outline() === 'Alpha,Gamma,Folder A[Beta,Folder B[]]', 'a group cannot be dragged into its own descendant');

        // The empty area means the end of the project.
        const empty = async () => js(() => { const rect = document.getElementById('sidebarTree').getBoundingClientRect(); const last = [...document.querySelectorAll('#sidebarTree .tree-row')].pop().getBoundingClientRect(); return {x: Math.round(rect.left + rect.width / 2), y: Math.round(Math.min(rect.bottom - 4, last.bottom + 60))}; });
        seen = await dragRow('Beta', empty);
        check(seen.marks.join() === 'drop-root', 'the empty area shows the end-of-project indicator: ' + seen.marks.join());
        await becomes('beta at the root end', 'Alpha,Gamma,Folder A[Folder B[]],Beta');
        check(true, 'dragging to the empty area moves the note to the end of the project');

        // Move Up / Move Down in the item menu.
        const menu = async (label, item) => {
          await js(label => { const row = [...document.querySelectorAll('#sidebarTree .project-row')].find(node => (node.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '') === label); row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 60, clientY: 60})); }, label);
          await until('the menu', () => js(item => [...document.querySelectorAll('[role="menuitem"],.shell-menu button')].some(node => node.textContent.trim() === item), item));
          await js(item => [...document.querySelectorAll('[role="menuitem"],.shell-menu button')].find(node => node.textContent.trim() === item).click(), item);
        };
        await menu('Beta', 'Move Up');
        await becomes('moved up', 'Alpha,Gamma,Beta,Folder A[Folder B[]]');
        await menu('Alpha', 'Move Down');
        await becomes('moved down', 'Gamma,Alpha,Beta,Folder A[Folder B[]]');
        check(true, 'Move Up and Move Down in the item menu reorder');

        // Searching: a result can be dragged into a group shown in a strip above the results.
        await js(() => { const box = document.getElementById('sidebarSearch'); box.value = 'Gamma'; box.dispatchEvent(new Event('input')); });
        await until('the result', () => js(() => document.querySelectorAll('#sidebarTree .project-row').length === 1));
        let chips = [];
        seen = await dragRow('Gamma', async () => {
          await until('the strip of groups', () => js(() => document.querySelectorAll('#sidebarTree .drag-strip .strip-chip').length >= 3));
          chips = await js(() => [...document.querySelectorAll('#sidebarTree .strip-chip')].map(node => node.textContent));
          return rowPoint('Folder A / Folder B');
        });
        check(chips.join('|') === 'Project|Folder A|Folder A / Folder B', 'the strip lists the project and its groups: ' + chips.join('|'));
        check(seen.marks.join() === 'drop-target', 'a chip highlights under the drag');
        await becomes('gamma in the nested group', 'Alpha,Beta,Folder A[Folder B[Gamma]]', true);
        check(true, 'a search result dropped on a group in the strip moves into it');
        check(await js(() => !document.querySelector('.drag-strip')), 'the strip is gone after the drop');
        await js(() => { const box = document.getElementById('sidebarSearch'); box.value = ''; box.dispatchEvent(new Event('input')); });
        await until('the tree again', () => js(() => document.querySelectorAll('#sidebarTree .project-row').length >= 4));

        // A drag of files from Finder is not an internal row drag: no row indicator.
        const over = await rowPoint('Folder A', .5), files = {items: [], files: [path.join(root, 'nothing.md')], dragOperationsMask: 1};
        await dbg.sendCommand('Input.dispatchDragEvent', {type: 'dragEnter', ...over, data: files});
        await dbg.sendCommand('Input.dispatchDragEvent', {type: 'dragOver', ...over, data: files});
        check((await marks()).length === 0, 'a Finder file drag shows no row indicator');
        await dbg.sendCommand('Input.dispatchDragEvent', {type: 'dragCancel', ...over, data: files}).catch(() => {});

        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .strip-chip, #sidebarTree .sidebar-empty')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-drag-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
