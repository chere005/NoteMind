const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const nmproject = require('../src/archive/nm-project.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const format = require('../src/archive/notepad-format.cjs');
const nmdoc = require('../src/archive/nm-document.cjs');
const cp = require('node:child_process');
const readArchive = (file, entry) => {
  const windows = process.platform === 'win32';
  const args = entry ? [windows ? '-xOf' : '-p', file, entry] : [windows ? '-tf' : '-Z1', file];
  return cp.execFileSync(windows ? 'C:\\Windows\\System32\\tar.exe' : 'unzip', args, {windowsHide: true, encoding: 'utf8'});
};
const body = (file, entry = 'document.md') => { try { return readArchive(file, entry); } catch { return 'UNREADABLE'; } };

// A linking (JSON) project is converted by its first save inside the app (docs/NM-FORMAT-v2.md section 8.2, Migration), and a .nm dropped
// on the sidebar of a container project is imported into it.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('project-convert');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const linked = path.join(root, 'Linked'), projectFile = path.join(root, 'Old project.nmpr'), dropFile = path.join(root, 'Dropped note.nm');
const report = {root, checks: [], notices: 0, unexpectedDialogs: []};
const pause = require('./helpers/app-pause.cjs');
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  if (request.title === 'Project Converted') { report.notices++; return {response: 0}; }
  report.unexpectedDialogs.push(request.title || request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};
const filesUnder = dir => { try { return fs.readdirSync(dir, {withFileTypes: true}).flatMap(item => item.isDirectory() ? filesUnder(path.join(dir, item.name)) : [path.join(dir, item.name)]); } catch { return []; } };

(async () => {
  fs.mkdirSync(linked, {recursive: true});
  fs.writeFileSync(path.join(linked, 'Alpha.md'), '# Alpha linked note\n\nbody\n');
  fs.writeFileSync(path.join(linked, 'data.bin'), 'binary');
  const gammaFile = path.join(linked, 'Gamma.nm');
  await nmdoc.write({id: '33333333-3333-4333-8333-333333333333', text: '# Gamma\n\nGAMMA-BEFORE\n', assets: {}, meta: {}}, gammaFile, {workRoot: path.join(root, 'w')});
  const gammaBytes = fs.readFileSync(gammaFile);
  const original = JSON.stringify({version: 2, folders: ['Linked', 'Later'], files: ['Later.md']});
  fs.writeFileSync(projectFile, original);
  fs.writeFileSync(dropFile, format.encode({id: 'dropped-note-1', text: '# Dropped note\n\nDropped body.', assets: {}}));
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
      try {
        await until('the linked folder in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].some(row => row.textContent.includes('Linked'))));
        check(await nmproject.sniff(projectFile) === 'json', 'the project opens as the linking file it is');
        await until('the initial scan', () => js(() => document.querySelector('.section-row .count')?.textContent === '2'));
        check(fs.readFileSync(projectFile, 'utf8') === original, 'a link project that arrives before its files does not auto-convert or lose links');
        fs.mkdirSync(path.join(root, 'Later'));
        fs.writeFileSync(path.join(root, 'Later', 'Arrived.md'), '# Arrived\n');
        fs.writeFileSync(path.join(root, 'Later.md'), '# Later\n');
        await js(() => document.getElementById('sidebarRefresh').click());
        await until('late files to appear in their original places', () => js(() => ['Later.md','Arrived.md'].every(name => [...document.querySelectorAll('#sidebarTree .note-row .title')].some(row => row.textContent === name))));
        check(fs.readFileSync(projectFile, 'utf8') === original, 'refresh restores the links without rewriting the project');
        // a linked .nm is open and edited when the project converts: its tab must follow it into the project
        await js(p => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: p})), gammaFile);
        await until('Gamma to open', () => js(() => typeof rich !== 'undefined' && rich.textContent.includes('GAMMA-BEFORE')));
        // Send one sidebar save. Repeating it while the first is converting races the archive write and
        // replaces the pending response that redirects the dirty tab into the project.
        await js(() => {
          rich.focus();
          document.execCommand('insertText', false, 'TYPED-BEFORE ');
          window.dispatchEvent(new CustomEvent('notemind-path-renamed', {detail: {from: '/nowhere/a', to: '/nowhere/b'}}));
          // Request an autosave during conversion even on a fast local disk.
          return window.NoteMindNotes.flush();
        });
        await until('the first save to convert the project', async () => await nmproject.sniff(projectFile) === 'container', 60000);
        check(true, 'the first save wrote the container');
        await until('the converted project in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.textContent.includes('Alpha'))));
        check(true, 'the linked note is a note of the project');
        const kept = filesUnder(path.join(data, 'originals')).some(file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).folders.includes('Linked'); } catch { return false; } });
        check(kept, 'the original JSON project is in version history');
        check(fs.existsSync(path.join(linked, 'Alpha.md')), 'the linked originals were not touched');
        await until('the notice in the status line', () => js(() => /Project converted|Autosaved|Saved/.test(document.getElementById('status').textContent)), 60000);   // an open tab's save may follow the notice at once
        await js(() => window.dispatchEvent(new CustomEvent('notemind-path-renamed', {detail: {from: '/nowhere/b', to: '/nowhere/c'}})));
        await pause(600);
        check(report.notices === 0 && report.unexpectedDialogs.length === 0, 'the conversion notice is a status line, not a dialog');

        // the open tab became the project's note: same text, saving changes the project and leaves the original byte-identical
        const tabPath = await until('the tab to follow the note into the project', async () => { const value = await js(() => tabs.map(tab => tab.doc.path).find(p => /\.nmpr[\\/]notes[\\/]/.test(p || '')) || null); return value; });
        check(tabPath.startsWith(projectFile), 'the open linked note is now a note of the project: ' + tabPath);
        check(await js(() => rich.textContent.includes('TYPED-BEFORE')), 'the tab kept its text');
        await js(() => { rich.focus(); document.execCommand('insertText', false, 'TYPED-AFTER '); });
        // Wait for the Save handler, avoiding repeated unzip processes while the archive is being written.
        await js(() => document.getElementById('save').onclick());
        const names = readArchive(projectFile).split(/\r?\n/).filter(n => /^notes\/.+\/document\.md$/.test(n));
        const entry = names.find(n => body(projectFile, n).includes('TYPED-AFTER'));
        check(!!entry, 'the container holds the edit after Save');
        check(body(projectFile, entry).includes('TYPED-BEFORE'), 'the project note holds the text typed before the conversion');
        check(Buffer.compare(fs.readFileSync(gammaFile), gammaBytes) === 0, 'the original file is byte-identical');

        // a .nm dropped on the sidebar of the container project is imported
        const point = await js(() => { const rect = document.getElementById('sidebarTree').getBoundingClientRect(); return {x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + Math.min(rect.height - 5, 200))}; });
        const dbg = win.webContents.debugger;
        dbg.attach('1.3');
        try {
          const data = {items: [], files: [dropFile], dragOperationsMask: 1};
          // A row redrawn under the pointer gets a dragenter, not the dragover that accepts files, and the drop is then lost. A real drag
          // keeps sending dragover, so send it until the page has had one.
          const send = type => dbg.sendCommand('Input.dispatchDragEvent', {type, ...point, data});
          await js(() => { for (const type of ['dragenter', 'dragover', 'dragleave', 'drop']) window.addEventListener(type, () => { window.lastDrag = type; }, true); });
          // The sidebar may redraw between the last dragover and the drop, too: then the browser gives the page no drop at all. The person would drag
          // again, and so does this, until the page has had one drop.
          await until('the page to get the drop', async () => {
            await send('dragEnter');
            await until('the sidebar to accept the drag', async () => { await send('dragOver'); return js(() => window.lastDrag === 'dragover'); });
            await send('drop'); await pause(100);
            return js(() => window.lastDrag === 'drop');
          });
        } finally { dbg.detach(); }
        await until('the dropped note in the sidebar', () => js(() => [...document.querySelectorAll('#sidebarTree .project-row')].some(row => row.textContent.includes('Dropped note'))));
        check(true, 'dropping a .nm on the sidebar imports it');
        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .sidebar-empty')].map(row => row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-convert-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 600000).unref();
})();
