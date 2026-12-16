const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const {dragDriver} = require('./helpers/drag-driver.cjs');

// A drag that rests on a collapsed group about 700 ms opens it, so the item can be dropped inside; leaving sooner opens nothing; a
// group opened this way stays open only when the drop lands inside it. NOTEMIND_DRAG_OPEN=project: a container project's groups;
// otherwise the Default Workspace's folders. NOTEMIND_SHOTS: the opened group in light and dark.
const mode = process.env.NOTEMIND_DRAG_OPEN === 'project' ? 'project' : 'folders';
const root = require('./helpers/fixture-root.cjs').fixtureRoot('sidebar-drag-open-' + mode);
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const LONG = 'Quarterly planning notes and meeting minutes for the whole team';
const projectFile = path.join(root, 'Hover project.nmpr');
const work = path.join(root, 'Work'), long = path.join(work, LONG);
const report = {root, mode, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

(async () => {
  if (mode === 'project') {
    await nmproject.writeNew(projectFile);
    fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)})));
  } else {
    fs.mkdirSync(long, {recursive: true});
    fs.writeFileSync(path.join(work, 'One.md'), '# One\n');
    fs.writeFileSync(path.join(work, 'Two.md'), '# Two\n');
    fs.writeFileSync(path.join(long, 'Inside.md'), '# Inside\n');
    fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [work], files: []}));
  }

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
      const {dragRow, at, rowPoint} = dragDriver({dbg, js});
      const names = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => (row.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '')));
      const shown = async name => (await names()).includes(name);
      const groupOpen = () => js(() => [...document.querySelectorAll('#sidebarTree .section-row')].find(row => row.textContent.includes('Quarterly'))?.getAttribute('aria-expanded') === 'true');
      const shots = async label => {
        if (!process.env.NOTEMIND_SHOTS) return;
        fs.mkdirSync(process.env.NOTEMIND_SHOTS, {recursive: true});
        for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(700); await win.webContents.capturePage(); await pause(300); fs.writeFileSync(path.join(process.env.NOTEMIND_SHOTS, 'drag-open-' + mode + '-' + label + '-' + theme + '.png'), (await win.webContents.capturePage()).toPNG()); }
        nativeTheme.themeSource = 'system';
      };
      const inside = mode === 'project' ? 'Inside note' : 'Inside.md', moving = mode === 'project' ? 'Alpha' : 'One.md', other = mode === 'project' ? 'Beta' : 'Two.md';
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('Input.setInterceptDrags', {enabled: true});
        if (mode === 'project') {
          await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
          await js(async (file, name) => {
            const api = window.notemind.project;
            for (const note of ['Alpha', 'Beta']) await api.newNote(file, [], note);
            await api.newGroup(file, name, []); await api.newNote(file, [2], 'Inside note'); await api.collapse(file, [2], true);
          }, projectFile, LONG);
          await js(() => document.getElementById('sidebarSearch').dispatchEvent(new Event('input')));
        }
        await until('the collapsed group', async () => (await shown(LONG)) && (await shown(moving)) && !(await shown(inside)));
        check(!(await groupOpen()), 'the group starts collapsed');

        // Leaving before the delay opens nothing.
        await dragRow(moving, at(LONG, .5), {release: false, hold: async move => { await pause(300); await move(await rowPoint(other, .5)); await pause(900); }});
        await pause(300);
        check(!(await shown(inside)) && !(await groupOpen()), 'a drag that leaves the group within 700 ms does not open it');

        // Resting opens it; a drop elsewhere closes it again.
        await dragRow(moving, at(LONG, .5), {release: false, hold: async () => {
          await until('the group opened by the hover', () => shown(inside), 3000);
          check(await groupOpen(), 'resting a drag on a collapsed group opens it, rows and disclosure');
          await shots('hover');
        }});
        await until('the group closed again', async () => !(await shown(inside)) && !(await groupOpen()), 3000);
        check(true, 'a group opened by a drag closes again when the drag ends outside it');

        // Resting opens it; a drop inside keeps it open.
        await dragRow(moving, at(LONG, .5), {hold: async move => {
          await until('the group opened again', () => shown(inside), 3000);
          if (mode === 'project') await move(await rowPoint(inside, .8));
        }});
        if (mode === 'project') {
          const outline = () => js(file => window.notemind.project.tree(file).then(data => { const walk = rows => rows.map(row => row.type === 'group' ? row.name + (row.collapsed ? '-' : '+') + '[' + walk(row.children).join(',') + ']' : row.name); return walk(data.rows).join(','); }), projectFile);
          await until('the note after the group\'s note', async () => await outline() === 'Beta,' + LONG + '+[Inside note,Alpha]');
          check(true, 'a drop on a row inside the opened group moves the note there and saves the group open');
        } else {
          await until('the file in the folder', async () => fs.existsSync(path.join(long, 'One.md')));
          check(true, 'a drop on the opened folder moves the file into it');
        }
        await pause(400);
        await until('the group still open', async () => (await shown(inside)) && (await shown(moving)) && (await groupOpen()), 3000);
        check(true, 'the group stays open after a drop inside it');

        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'sidebar-drag-open-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
