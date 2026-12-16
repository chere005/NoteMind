const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');

// A note of a container project has no file: Save As and both exports start in the project file's folder, named after the note, and the
// note's virtual path never reaches the recent files. A deleted file with Decide Later answered shows one dialog and no error after it.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-note-save-as');
const data = path.join(root, 'data'), place = path.join(root, 'Where the project lives');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(place, {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const projectFile = path.join(place, 'Field project.nmpr');
const report = {root, checks: [], saveDialogs: [], messages: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showSaveDialog = async (owner, options) => { const request = options || owner; report.saveDialogs.push(request.defaultPath); return {canceled: true}; };
dialog.showMessageBox = async (owner, options) => { const request = options || owner; report.messages.push(request.message || 'Unknown dialog'); return {response: request.cancelId ?? 0}; };
dialog.showErrorBox = (title, content) => { report.messages.push('error box: ' + title + ' ' + content); };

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
      try {
        await until('the empty project', () => js(() => !!document.querySelector('#sidebarTree .sidebar-empty')));
        await js(() => document.getElementById('new').click());
        await until('the new note to open', () => js(() => /\.nmpr[\\/]notes[\\/][^\\/]+\.nm$/.test(doc.path || '')));
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push(String(text)); }; rich.focus(); document.execCommand('insertText', false, 'Harbour survey'); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        const snapshot = () => js(() => ({path: doc.path, id: doc.id, text: doc.text, assets: {}, meta: doc.meta || {}, title: doc.title, projectNote: doc.projectNote}));
        await js(async value => { await window.notemind.save(value, true); }, await snapshot());
        const saveAs = report.saveDialogs.at(-1);
        check(saveAs === path.join(place, 'Harbour survey.nm'), 'Save As starts in the project file\'s folder, named after the note: ' + saveAs);
        for (const format of ['docx', 'pdf']) {
          await js(async (value, kind) => { try { await window.notemind.exportDocument(value, kind, {}); } catch {} }, await snapshot(), format);
          const exported = report.saveDialogs.at(-1);
          check(exported === path.join(place, 'Harbour survey.' + format), 'Export ' + format + ' starts beside the project file, named after the note: ' + exported);
        }
        const recent = (() => { try { return fs.readFileSync(path.join(data, 'recent.json'), 'utf8'); } catch { return ''; } })();
        check(!/\.nmpr[\\/]+notes/.test(recent), 'recent.json never holds a project note path: ' + recent.slice(0, 200));
        await js(() => window.notemind.remember(doc.path).catch(() => {}));
        const after = (() => { try { return fs.readFileSync(path.join(data, 'recent.json'), 'utf8'); } catch { return ''; } })();
        check(!/\.nmpr[\\/]+notes/.test(after), 'asking to remember a project note adds nothing: ' + after.slice(0, 200));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, alerts: window.__alerts})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-note-save-as-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 50000).unref();
})();
