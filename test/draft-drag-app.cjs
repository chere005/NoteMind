const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const {dragDriver} = require('./helpers/drag-driver.cjs');

// An unsaved Notepad (a draft) in the sidebar drags onto a folder section and is saved there as a .nm without a dialog; a second one
// with the same title gets a free name; a draft shows nothing over a file row. Drafts and attached files are one reorderable list
// (workspace.topOrder, workspace.files in the same relative order).
const root = require('./helpers/fixture-root.cjs').fixtureRoot('draft-drag');
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const work = path.join(root, 'Work'), section = path.join(work, 'Section');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};
dialog.showSaveDialog = async () => { report.unexpectedDialogs.push('save dialog'); return {canceled: true}; };

(async () => {
  for (const dir of [work, section]) fs.mkdirSync(dir, {recursive: true});
  const fileA = path.join(root, 'Attached.md'), fileB = path.join(root, 'Second.md');
  fs.writeFileSync(fileA, '# Attached\n'); fs.writeFileSync(fileB, '# Second\n');
  fs.writeFileSync(path.join(work, 'One.md'), '# One\n\nbody\n');
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [work], files: [fileA, fileB]}));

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
      const {dragRow, at} = dragDriver({dbg, js});
      const names = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => (row.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '')).join('|'));
      const drafts = () => js(() => [...document.querySelectorAll('#sidebarTree .note-row[data-note-id]')].map(row => row.querySelector('.title').textContent));
      const openRow = file => js(file => !!document.querySelector('#sidebarTree .tree-row.open[data-path="' + file.replace(/\\/g, '\\\\') + '"]'), file);
      const newDraft = async text => {
        await js(text => { document.getElementById('new').click(); const rich = document.getElementById('rich'); rich.focus(); document.execCommand('insertText', false, text); }, text);
        await until('the draft row for ' + text.split('\n')[0], async () => (await drafts()).includes(text.split('\n')[0]));
      };
      const documentText = file => cp.execFileSync(process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', ['-xOf', file, 'document.md'], {windowsHide:true,encoding: 'utf8'});
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('Input.setInterceptDrags', {enabled: true});
        await until('the folder in the sidebar', async () => (await names()).includes('Section'));
        await newDraft('Drag Draft\nfirst body line');

        // Over a file row a draft is refused; over a folder it shows the drop target.
        let seen = await dragRow('Drag Draft', at('One.md', .5), {release: false});
        check(seen.marks.length === 0, 'a draft over a file row shows nothing: ' + seen.marks.join());
        seen = await dragRow('Drag Draft', at('Work', .2), {release: false});
        check(seen.marks.join() === 'drop-target', 'a draft over a folder shows only the drop target, not before/after: ' + seen.marks.join());
        check((await drafts()).includes('Drag Draft') && !fs.readdirSync(section).length, 'a cancelled drag saves nothing');

        // An unsaved edit made last is part of the file.
        await js(() => { const rich = document.getElementById('rich'); rich.focus(); document.execCommand('insertText', false, ' EDITED-LAST'); });
        seen = await dragRow('Drag Draft', at('Section', .5));
        check(seen.marks.join() === 'drop-target', 'a folder section shows the drop target for a draft');
        const file = path.join(section, 'Drag Draft.nm');
        await until('the file in the section', async () => fs.existsSync(file));
        check(true, 'the draft was saved as a .nm named after its title inside the folder');
        await until('the draft row gone', async () => !(await drafts()).includes('Drag Draft'));
        check(true, 'the draft leaves the library list');
        await until('the open tab on the saved file', () => openRow(file));
        check(true, 'the open tab now shows the saved file');
        check(/EDITED-LAST/.test(documentText(file)), 'unsaved edits in the open tab are in the file');
        await until('the status', async () => /^Saved Drag Draft\.nm into Section\.$/.test(await js(() => document.getElementById('status').textContent)));
        check(true, 'the status reports the save');

        // Same title again: a free name.
        await newDraft('Drag Draft\nsecond body');
        await dragRow('Drag Draft', at('Section', .5));
        const second = path.join(section, 'Drag Draft (2).nm');
        await until('the second file', async () => fs.existsSync(second));
        check(/second body/.test(documentText(second)) && /EDITED-LAST/.test(documentText(file)), 'a second draft with the same title gets a new name and clobbers nothing');
        await until('the second draft row gone', async () => !(await drafts()).includes('Drag Draft'));
        // One list of drafts and attached files, reordered by dragging.
        const top = async () => (await names()).split('|').filter(Boolean).join('|').split('|Work')[0].split('|');
        const stored = () => js(() => { const w = JSON.parse(localStorage.getItem('notemind.workspaces')).items.find(item => item.id === 'default'); return {topOrder: w.topOrder, files: w.files}; });
        const moved = (list, src, target, after) => { const rest = list.filter(x => x !== src); rest.splice(rest.indexOf(target) + (after ? 1 : 0), 0, src); return rest; };
        await newDraft('Alpha\nbody'); await newDraft('Beta\nbody');
        let order = await top();
        check(order.length === 5 && order.slice(3).join() === 'Attached.md,Second.md' && order.includes('Alpha') && order.includes('Beta'), 'drafts come first, attached files follow: ' + order.join());
        const step = async (src, target, fraction, mark) => {
          await pause(700);
          const seen = await dragRow(src, at(target, fraction));
          check(seen.marks.join() === mark, src + ' over ' + target + ' shows ' + mark + ': ' + seen.marks.join());
          const want = moved(order, src, target, mark === 'drop-after'); await pause(300);
          await until('the list ' + want.join(), async () => (await top()).join() === want.join());
          order = want; check(true, src + ' moved ' + mark.slice(5) + ' ' + target);
        };
        await step('Alpha', 'Second.md', .8, 'drop-after');
        await step('Second.md', 'Beta', .2, 'drop-before');
        await step('Alpha', 'Attached.md', .2, 'drop-before');
        let keep = await stored();
        const draftTokens = keep.topOrder.filter(t => t.startsWith('draft:')).length;
        check(keep.topOrder.length === 5 && draftTokens === 3 && keep.topOrder.filter(t => !t.startsWith('draft:')).join() === [fileB, fileA].join(), 'topOrder holds both drafts and the files in their order: ' + keep.topOrder.join());
        check(keep.topOrder.indexOf(fileB) < keep.topOrder.indexOf(fileA) && keep.files.join() === [fileB, fileA].join(), 'workspace.files follows the same relative order: ' + keep.files.join());
        const listed = await js(async () => (await window.notemind.workspaceList()).find(w => w.id === 'default'));
        check(listed.topOrder.join() === keep.topOrder.join() && listed.files.join() === keep.files.join(), 'the saved registry holds the order');
        await js(() => window.dispatchEvent(new CustomEvent('sidebar-edit', {detail: false})));
        check((await top()).join() === order.join(), 'the order survives a redraw');

        // A draft saved into a folder leaves the order; the next save prunes its token and nothing breaks.
        await pause(700);
        await dragRow('Alpha', at('Section', .5));
        order = order.filter(x => x !== 'Alpha');
        await until('Alpha gone from the list', async () => (await top()).join() === order.join());
        await step('Beta', 'Attached.md', .8, 'drop-after');
        keep = await stored();
        check(keep.topOrder.length === 4 && keep.topOrder.filter(t => t.startsWith('draft:')).length === 2, 'the saved draft is pruned from topOrder: ' + keep.topOrder.join());

        // A redraw asked for while a row is pressed (a library refresh after a save) waits: the pressed row stays for the drag.
        await pause(700);
        let stayed = false;
        await dragRow('Beta', at('Attached.md', .2), {pressed: async () => {
          stayed = await js(() => {
            window.pressedRow = [...document.querySelectorAll('#sidebarTree .tree-row')].find(row => row.querySelector('.title')?.textContent === 'Beta');
            window.dispatchEvent(new CustomEvent('sidebar-edit', {detail: false}));
            return window.pressedRow.isConnected;
          });
        }});
        check(stayed, 'a redraw while a row is pressed does not replace it');
        order = moved(order, 'Beta', 'Attached.md', false);
        await until('Beta moved by the press that was redrawn under', async () => (await top()).join() === order.join());
        check(true, 'the pressed row is the one that moves');

        // Another sort order: no reorder indicators and the list is still there.
        await js(() => window.notemind.notes.settings({sort: 'title'}));
        await pause(600);
        seen = await dragRow('Beta', at('Attached.md', .8), {release: false});
        check(seen.marks.length === 0, 'no reorder indicators with a sorted list: ' + seen.marks.join());
        seen = await dragRow('Attached.md', at('Beta', .8), {release: false});
        check(seen.marks.length === 0, 'no reorder indicators for a file either: ' + seen.marks.join());
        check(report.unexpectedDialogs.length === 0, 'no dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'draft-drag-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
