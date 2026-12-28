// Hidden app check: notes inside a container project (.nmpr) show their tag dots in the sidebar and offer the Tags menu;
// tagging one from that menu is saved and shown. Writes light and dark pictures.
const {app, dialog, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');

const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-tags');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
app.setPath('documents', root);
app.disableHardwareAcceleration();
const projectFile = path.join(root, 'Blog.nmpr');
const report = {root, checks: [], pictures: [], unexpectedDialogs: []};
const pause = require('./helpers/app-pause.cjs');
dialog.showMessageBox = async (owner, options) => { const r = options || owner; report.unexpectedDialogs.push(r.message || '?'); return {response: r.cancelId ?? 0}; };

(async () => {
  await nmproject.writeNew(projectFile);
  const seed = await workspaces.readProject(projectFile, {id: workspaces.idFor(projectFile)});
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(seed));
  fs.writeFileSync(path.join(data, 'workspaces', 'index.json'), JSON.stringify([seed]));
  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1200, 800);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(v => JSON.stringify(v)).join(',') + ')');
      const check = (ok, label) => { if (!ok) throw Error(label); report.checks.push(label); };
      const until = async (label, read, ms = 60000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await read(); if (v) return v; await pause(80); } throw Error('Timed out waiting for ' + label); };
      try {
        await pause(1000);
        const made = await js(file => window.notemind.project.newNote(file, []), projectFile);
        report.made = made;
        await js(() => window.dispatchEvent(new Event('notemind-protection')));   // what the sidebar reads the project again for
        await until('the project note row', () => js(() => !!document.querySelector('#sidebarTree .project-row.note-row')));
        const label = await js(async () => { const row = document.querySelector('#sidebarTree .project-row.note-row'); row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 60, clientY: 120})); await new Promise(r => setTimeout(r, 150)); const items = [...document.querySelectorAll('.shell-menu [role=menuitem], .shell-menu button, .float-menu button')].map(b => b.textContent.trim()); document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); return items; });
        report.menu = label;
        check(label.some(t => /^Tags/.test(t)), 'a project note offers the Tags menu');
        await js(async (made) => { const items = window.NoteMindLibrary.tagItems({id: made.id, path: made.path}); const priority = items.find(i => i.label === 'Priority'); await priority.run(); }, made);
        await until('the tag to be saved', async () => ((await js(file => window.notemind.project.tree(file), projectFile)).rows || []).some(r => (r.tags || []).includes('Priority')));
        check(true, 'tagging a project note from its menu saves the tag');
        await js(() => window.dispatchEvent(new Event('notemind-protection')));
        await until('the tag dot on the project row', () => js(() => !!document.querySelector('#sidebarTree .project-row.note-row .note-tag-dots')));
        check(true, 'the project row shows the tag dot');
        for (const theme of ['light', 'dark']) { nativeTheme.themeSource = theme; await pause(500); const f = path.join(root, 'project-tags-' + theme + '.png'); fs.writeFileSync(f, (await win.webContents.capturePage()).toPNG()); report.pictures.push(f); }
        nativeTheme.themeSource = 'system';
        check(report.unexpectedDialogs.length === 0, 'no dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false; report.error = error.stack;
        report.rows = await js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(r => r.className + ' ' + r.textContent)).catch(() => null);
      }
      fs.writeFileSync(path.resolve('test-results', 'project-tags-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 600000).unref();
})();
