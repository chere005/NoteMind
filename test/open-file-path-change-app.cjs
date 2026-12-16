const {app, dialog, shell} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const nmdoc = require('../src/archive/nm-document.cjs');
const nmFiles = require('../src/archive/nm-open-files.cjs');

// An open note keeps everything typed when its file is renamed, moved, trashed or sits in a renamed folder: the file on disk holds the
// edits, the working copy follows the file, editing goes on in the new file, and 30 s later no "no longer at this location" dialog appears.
const root = require('./helpers/fixture-root.cjs').fixtureRoot('open-file-path-change');
const data = path.join(root, 'data'), documents = path.join(root, 'Documents'), notes = path.join(documents, 'NoteMind');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
fs.mkdirSync(notes, {recursive: true});
process.env.NOTEMIND_DATA = data;
delete process.env.NOTEMIND_HOME;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', documents);
app.disableHardwareAcceleration();

const report = {root, checks: [], dialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = name => (...args) => { const request = args.find(value => value && typeof value === 'object' && !value.webContents) || {}; report.dialogs.push(name + ': ' + (request.message || request.title || 'unknown')); return Promise.resolve({response: request.cancelId ?? 0, canceled: true}); };
dialog.showErrorBox = (title, content) => { report.dialogs.push('error box: ' + title + ' ' + content); };
dialog.showMessageBox = record('message box');
dialog.showSaveDialog = record('save dialog');
dialog.showOpenDialog = record('open dialog');
const trashed = [];
shell.trashItem = async file => { trashed.push(file); fs.renameSync(file, file + '.trashed'); };
const body = file => { try { return cp.execFileSync('unzip', ['-p', file, 'document.md'], {windowsHide: true, encoding: 'utf8'}).trim(); } catch { return 'UNREADABLE'; } };
const uuid = n => '0000000' + n + '-1111-4111-8111-111111111111';

(async () => {
  const work = path.join(root, 'w');
  const make = async (file, n, title) => { fs.mkdirSync(path.dirname(file), {recursive: true}); await nmdoc.write({id: uuid(n), text: '# ' + title + '\n\nbody\n', assets: {}, meta: {}}, file, {workRoot: work}); return file; };
  const alpha = await make(path.join(notes, 'Alpha.nm'), 1, 'Alpha');
  const gamma = await make(path.join(notes, 'Gamma.nm'), 2, 'Gamma');
  const delta = await make(path.join(notes, 'Delta.nm'), 3, 'Delta');
  const epsilon = await make(path.join(notes, 'Sub', 'Epsilon.nm'), 4, 'Epsilon');
  const zeta = await make(path.join(notes, 'Zeta.nm'), 5, 'Zeta');
  fs.mkdirSync(path.join(notes, 'Dest'));
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [notes], files: []}));

  app.once('browser-window-created', (_, win) => {
    win.setContentSize(1240, 860);
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      const js = (fn, ...args) => win.webContents.executeJavaScript('(' + fn.toString() + ')(' + args.map(value => JSON.stringify(value)).join(',') + ')');
      const check = (passed, label) => { if (!passed) throw Error(label); report.checks.push(label); };
      const alerts = () => js(() => window.__alerts || []);
      const live = () => nmFiles.sessions().list().map(session => session.file);
      const openAndType = async (file, text) => {
        await js(p => window.dispatchEvent(new CustomEvent('notemind-open-path', {detail: p})), file);
        for (let i = 0; i < 60 && !live().includes(file); i++) await pause(100);
        check(live().includes(file), 'opened ' + path.basename(file));
        await pause(500);
        await js(t => { rich.focus(); document.execCommand('insertText', false, t); }, text);
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await pause(300);
      };
      const rename = (file, type, name) => js(async (p, kind, next) => { window.notemindPrompt = async () => next; const items = window.NoteMindSidebar.entryActions({path: p, name: p.split('/').pop(), type: kind}, false); await items.find(i => i.label === 'Rename…').run(); }, file, type, name);
      const closeTab = async () => { await js(() => requestCloseTab(activeTab)); await pause(1200); };
      try {
        await pause(1800);
        await js(() => { window.__alerts = []; window.alert = text => { window.__alerts.push('ALERT ' + text); }; window.confirm = () => true; });

        // (a) rename: the new file holds the typed text, no working copy stays at the old path, editing goes on in the new file.
        const beta = path.join(notes, 'Beta.nm');
        await openAndType(alpha, 'EDITONE ');
        await rename(alpha, 'file', 'Beta');
        await pause(1200);
        check(fs.existsSync(beta) && !fs.existsSync(alpha), 'rename moved the file');
        check(body(beta).includes('EDITONE'), 'the renamed file holds the text typed before the rename: ' + body(beta));
        check(!live().includes(alpha), 'no working copy stays at the old path');
        check(live().includes(beta), 'the working copy follows the file to the new path');
        await js(() => { rich.focus(); document.execCommand('insertText', false, 'EDITTWO '); });
        await js(() => NoteMindNotes.flush({requireDurable: true}));
        await closeTab();
        check(body(beta).includes('EDITONE') && body(beta).includes('EDITTWO'), 'editing after the rename saved into the new file: ' + body(beta));
        check(!fs.existsSync(alpha), 'the old file did not come back');

        // (b) drag-move into a folder
        await openAndType(gamma, 'EDITGAMMA ');
        const moved = await js(async (p, folder) => window.notemind.moveEntry(p, folder), gamma, path.join(notes, 'Dest'));
        const gammaNew = path.join(notes, 'Dest', 'Gamma.nm');
        check(moved === gammaNew && fs.existsSync(gammaNew), 'move-entry moved the file');
        check(body(gammaNew).includes('EDITGAMMA'), 'the moved file holds the text: ' + body(gammaNew));
        check(!live().includes(gamma), 'no working copy stays at the moved file\'s old path');
        await closeTab();

        // (c) Move to Trash
        await openAndType(delta, 'EDITDELTA ');
        await js(p => window.NoteMindNotes.trash({path: p, name: 'Delta.nm', type: 'file'}, false), delta);
        await pause(1200);
        check(trashed.includes(delta), 'the file was sent to the trash');
        check(body(delta + '.trashed').includes('EDITDELTA'), 'the trashed file holds the text: ' + body(delta + '.trashed'));
        check(!live().includes(delta), 'no working copy stays for the trashed file');

        // (d) a folder holding an open edited note is renamed
        await openAndType(epsilon, 'EDITEPS ');
        await rename(path.join(notes, 'Sub'), 'directory', 'Sub2');
        await pause(1200);
        const epsilonNew = path.join(notes, 'Sub2', 'Epsilon.nm');
        check(fs.existsSync(epsilonNew), 'the folder was renamed');
        check(body(epsilonNew).includes('EDITEPS'), 'the note in the renamed folder holds the text: ' + body(epsilonNew));
        check(!live().includes(epsilon), 'no working copy stays under the old folder');
        await closeTab();

        // (e) a case-only rename succeeds
        await rename(zeta, 'file', 'ZETA');
        await pause(800);
        check(fs.readdirSync(notes).includes('ZETA.nm') && !fs.readdirSync(notes).includes('Zeta.nm'), 'a case-only rename succeeds: ' + fs.readdirSync(notes).join(','));
        check((await alerts()).length === 0, 'no alert so far: ' + (await alerts()).join('; '));

        // Nothing is left behind and nothing asks later: past the 30 s timer there is no dialog.
        check(live().every(file => fs.existsSync(file)), 'every working copy belongs to a file that exists: ' + live().join(', '));
        await pause(32000);
        check(report.dialogs.length === 0, 'no dialog 32 s after the changes: ' + report.dialogs.join('; '));
        check((await alerts()).length === 0, 'no alert 32 s after the changes: ' + (await alerts()).join('; '));
        check(live().every(file => fs.existsSync(file)), 'still only existing files after the timer: ' + live().join(', '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, alerts: window.__alerts})).catch(() => null);
        report.live = live();
        report.dialogsSeen = report.dialogs;
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.mkdirSync('test-results', {recursive: true});
      fs.writeFileSync(path.resolve('test-results', 'open-file-path-change-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 90000).unref();
})();
