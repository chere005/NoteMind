const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const format = require('../src/archive/notepad-format.cjs');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const zip = require('../src/archive/nm-zip.cjs');

// A container project whose New Section (before 1.53) made a linked folder beside the .nmpr: the window brings it in as a group.
const root = path.resolve('test-results', 'project-stranded-section-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const projectFile = path.join(root, 'Field project.nmpr');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

(async () => {
  await nmproject.writeNew(projectFile);
  const topics = path.join(root, 'Topics');
  fs.mkdirSync(topics);
  fs.writeFileSync(path.join(topics, 'Kept note.nm'), format.encode({id: 'kept-note-1', text: '# Kept note\n\nKept body.', assets: {}}));
  fs.writeFileSync(path.join(topics, 'Other.wm'), format.encode({id: 'other-note-1', text: '# Other\n\nOld format body.', assets: {}}));
  const seed = await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)});
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(seed));
  // The registry kept the folder that New Section linked (as on a real machine after 1.52).
  fs.writeFileSync(path.join(data, 'workspaces', 'index.json'), JSON.stringify([{...seed, folders: [topics]}]));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 12000) => {
        const end = Date.now() + ms;
        while (Date.now() < end) { const value = await read(); if (value) return value; await pause(60); }
        throw Error('Timed out waiting for ' + label);
      };
      try {
        await until('the Topics section in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.textContent.includes('Topics'))));
        check(true, 'the stranded folder shows as a section of the project');
        const tree = await until('the group with its note', async () => { const t = await js(file => window.notemind.project.tree(file), projectFile); return (t.rows || []).some(row => row.type === 'group' && (row.children || []).filter(child => child.type === 'note').length === 2) ? t : null; });
        check((tree.rows || []).some(row => row.type === 'group' && row.name === 'Topics'), 'Topics is a group inside the project');
        check(await until('the folder to be unlinked', async () => !(await js(() => window.notemind.workspaceList())).some(w => (w.folders || []).length)), 'the folder is no longer linked');
        check(await until('the imported folder to go to the Trash', () => !fs.existsSync(topics)), 'the imported folder beside the .nmpr is moved to the Trash');
        await pause(400);
        const rows = await js(() => [...document.querySelectorAll('#sidebarTree .project-row')].filter(row => row.textContent.includes('Topics')).length);
        check(rows === 1, 'one Topics section, not two');
        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(async (file) => ({tree: await window.notemind.project.tree(file), status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .sidebar-empty')].map(row => row.textContent)}), projectFile).catch(e => String(e));
      }
      fs.writeFileSync(path.resolve('test-results', 'project-stranded-section-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 40000).unref();
})();
