const {app, dialog} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const {dragDriver} = require('./helpers/drag-driver.cjs');

// Dragging in the sidebar of the Default Workspace (folders and files linked in): an attached file reorders among attached files and
// moves into a folder section, a folder's content reorders, and a search result moves into a folder shown in the strip.
const root = path.resolve('test-results', 'project-drag-linking-' + Date.now());
const data = path.join(root, 'data');
fs.mkdirSync(path.join(data, 'workspaces'), {recursive: true});
process.env.NOTEMIND_DATA = data;
process.env.NOTEMIND_HOME = data;
delete process.env.NOTEMIND_UPDATE_API;
delete process.env.NOTEMIND_PAD_OWNER;
app.setPath('documents', root);
app.disableHardwareAcceleration();

const work = path.join(root, 'Work'), elsewhere = path.join(root, 'Elsewhere');
const report = {root, checks: [], unexpectedDialogs: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
dialog.showMessageBox = async (owner, options) => {
  const request = options || owner;
  report.unexpectedDialogs.push(request.message || 'Unknown dialog');
  return {response: request.cancelId ?? 0};
};

(async () => {
  for (const dir of [work, path.join(work, 'Section'), path.join(work, 'Other'), elsewhere]) fs.mkdirSync(dir, {recursive: true});
  for (const file of [path.join(work, 'One.md'), path.join(work, 'Two.md'), path.join(work, 'Section', 'Inner.md'), path.join(elsewhere, 'Loose.md'), path.join(elsewhere, 'Stray.md')]) fs.writeFileSync(file, '# ' + path.basename(file, '.md') + '\n\nbody\n');

  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify({id: 'default', name: 'Default Workspace', folders: [work], files: [path.join(elsewhere, 'Loose.md'), path.join(elsewhere, 'Stray.md')]}));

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
      const {rowPoint, marks, dragRow, at} = dragDriver({dbg, js});
      const names = () => js(() => [...document.querySelectorAll('#sidebarTree .tree-row[data-path]')].map(row => (row.querySelector('.name,.title')?.textContent || '').replace(/^[▾▸] /, '')).join('|'));
      try {
        await dbg.attach('1.3');
        await dbg.sendCommand('Input.setInterceptDrags', {enabled: true});
        await until('the folder and files in the sidebar', async () => (await names()).startsWith('Loose.md|Stray.md|Work'));
        await until('the folder content', async () => (await names()).includes('Two.md'));
        report.start = await names();

        // An attached file reorders among attached files.
        let seen = await dragRow('Stray.md', at('Loose.md', .2));
        check(seen.marks.join() === 'drop-before', 'an attached file shows a before indicator over another attached file: ' + seen.marks.join());
        await until('attached reordered', async () => (await names()).startsWith('Stray.md|Loose.md|Work'));
        check(true, 'dragging an attached file reorders the attached files');

        // An attached file is not a place to drop into, and a folder's content is not its sibling.
        seen = await dragRow('Loose.md', at('Stray.md', .5), {release: false});
        check(seen.marks.length === 2 || seen.marks.length === 1, 'an attached file over another still shows only the ordering indicator');
        seen = await dragRow('Loose.md', at('Two.md', .8), {release: false});
        check(seen.marks.length === 0, 'an attached file over a folder\'s file shows nothing: ' + seen.marks.join());

        // An attached file moves into a folder section (the file itself moves, as for any entry).
        seen = await dragRow('Loose.md', at('Section', .5));
        check(seen.marks.join() === 'drop-target', 'a folder section shows the drop target for an attached file');
        await until('the file on disk in the section', async () => fs.existsSync(path.join(work, 'Section', 'Loose.md')) && !fs.existsSync(path.join(elsewhere, 'Loose.md')));
        check(true, 'the attached file moved into the section');
        await until('the attached list without it', async () => !(await names()).startsWith('Stray.md|Loose.md'));
        check((await names()).startsWith('Stray.md|Work'), 'it leaves the attached list');

        // A folder's content reorders.
        const before = await names();
        check(before.indexOf('One.md') < before.indexOf('Two.md'), 'One.md is first');
        seen = await dragRow('Two.md', at('One.md', .2));
        check(seen.marks.join() === 'drop-before', 'a file inside a folder shows a before indicator over its sibling');
        await until('content reordered', async () => { const now = await names(); return now.indexOf('Two.md') < now.indexOf('One.md'); });
        check(true, 'dragging a file inside a folder reorders it');

        // A folder section is not dropped into one of its own files, and a root folder is not moved.
        seen = await dragRow('Work', at('Section', .5), {release: false});
        check(seen.marks.length === 0, 'a root folder shows no indicator over its own subfolder');

        // Searching: a result moves into a folder in the strip.
        await js(() => { const box = document.getElementById('sidebarSearch'); box.value = 'stray'; box.dispatchEvent(new Event('input')); });
        await until('the search result', async () => (await names()).includes('Stray.md') && !(await names()).includes('Work'), 12000);
        let chips = [];
        seen = await dragRow('Stray.md', async () => {
          await until('the strip of folders', () => js(() => document.querySelectorAll('#sidebarTree .drag-strip .strip-chip').length >= 2));
          chips = await js(() => [...document.querySelectorAll('#sidebarTree .strip-chip')].map(node => node.textContent));
          return rowPoint('Other');
        });
        check(chips.includes('Work') && chips.includes('Other'), 'the strip lists the project folders: ' + chips.join('|'));
        check(seen.marks.join() === 'drop-target', 'a chip highlights under the drag');
        await until('the result moved', async () => fs.existsSync(path.join(work, 'Other', 'Stray.md')) && !fs.existsSync(path.join(elsewhere, 'Stray.md')));
        check(true, 'a search result dropped on a folder in the strip moves into it');
        check(await js(() => !document.querySelector('.drag-strip')), 'the strip is gone after the drop');

        check(report.unexpectedDialogs.length === 0, 'no unrelated dialogs: ' + report.unexpectedDialogs.join('; '));
        report.ok = true;
      } catch (error) {
        report.ok = false;
        report.error = error.stack;
        report.state = await js(() => ({status: document.getElementById('status').textContent, rows: [...document.querySelectorAll('#sidebarTree .tree-row, #sidebarTree .strip-chip, #sidebarTree .sidebar-empty')].map(row => row.className + ': ' + row.textContent)})).catch(() => null);
        const image = await win.webContents.capturePage().catch(() => null);
        if (image) fs.writeFileSync(path.join(root, 'failure.png'), image.toPNG());
      }
      fs.writeFileSync(path.resolve('test-results', 'project-drag-linking-app.json'), JSON.stringify(report, null, 2));
      console.log(JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
  setTimeout(() => app.exit(1), 80000).unref();
})();
