const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {defaultFolder, adoptable, visibleEntries, entries} = require('../src/main/project-folder.cjs');
const {configure} = require('../src/main/app-state.cjs');

const documents = path.join(path.sep, 'home-a', 'Documents'), home = path.join(path.sep, 'home-a', 'Library', 'NoteMind');

test('the Default Workspace folder follows the first process environment', () => {
  const folder = env => defaultFolder({env, documents, projectHome: home});
  assert.equal(folder({}), path.join(documents, 'NoteMind'));
  assert.equal(folder({NOTEMIND_DATA: '/d'}), path.join(home, 'NoteMind'));
  assert.equal(folder({NOTEMIND_HOME: '/h'}), home);
  assert.equal(folder({NOTEMIND_HOME: '/h', NOTEMIND_DATA: '/d'}), home);
  // A project window in production: the home is set for it, the origin is empty.
  assert.equal(folder({NOTEMIND_HOME: '/h', NOTEMIND_DATA: '/d', NOTEMIND_ORIGIN: '{}'}), path.join(documents, 'NoteMind'));
  assert.equal(folder({NOTEMIND_HOME: '/h', NOTEMIND_DATA: '/d', NOTEMIND_ORIGIN: JSON.stringify({data: '/x'})}), path.join(home, 'NoteMind'));
  assert.equal(folder({NOTEMIND_HOME: '/h', NOTEMIND_DATA: '/d', NOTEMIND_ORIGIN: JSON.stringify({home: '/x'})}), home);
  assert.equal(folder({NOTEMIND_ORIGIN: 'not json', NOTEMIND_DATA: '/d'}), path.join(home, 'NoteMind'));
});

test('nothing is adopted where NoteMind keeps its own state', () => {
  assert.equal(adoptable({folder: '/home-a/Documents/NoteMind', projectHome: '/home-a/Library/NoteMind', userData: '/home-a/Library/NoteMind'}), true);
  assert.equal(adoptable({folder: '/home-a/Library/NoteMind', projectHome: '/home-a/Library/NoteMind', userData: '/home-a/Library/Other'}), false);
  assert.equal(adoptable({folder: '/home-a/Library/Other', projectHome: '/home-a/Library/NoteMind', userData: '/home-a/Library/Other'}), false);
});

test('entries lists notes and folders, leaves out other projects, app state and unlisted files', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-project-folder-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const folder = path.join(dir, 'NoteMind');
  const put = (...parts) => { const file = path.join(folder, ...parts); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, 'x'); };
  put('A note.nm'); put('b.md'); put('Section', 'inner.nm'); put('Other', 'Other.nmpr'); put('Other', 'inner.nm'); put('Old', 'Old.wmpr');
  put('.hidden.nm'); put('half.tmp'); put('data.bin'); put('Backups', 'x.nm'); put('Devices', 'x.nm'); put('Work', 'Backups', 'mine.nm'); put('Tools.app', 'x');
  configure({roots: [folder]});
  const names = (await entries(folder)).map(entry => entry.name);
  assert.deepEqual(names, ['Section', 'Work', 'A note.nm', 'b.md']);
  assert.deepEqual((await entries(folder)).map(entry => entry.type), ['directory', 'directory', 'file', 'file']);
  assert.deepEqual(await entries(path.join(folder, 'missing')), []);
  assert.deepEqual(await entries(path.join(folder, 'b.md')), []);
});

test('list-folder and entries share one rule', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-project-folder-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  for (const name of ['z.nm', 'a.nm', 'a10.md', 'a2.md', '.x.nm', 'n.tmp', 'p.zip']) fs.writeFileSync(path.join(dir, name), 'x');
  fs.mkdirSync(path.join(dir, 'Dir'));
  configure({roots: [dir]});
  const dirents = fs.readdirSync(dir, {withFileTypes: true});
  assert.deepEqual(visibleEntries(dir, dirents).map(entry => entry.name), ['Dir', 'a.nm', 'a2.md', 'a10.md', 'z.nm']);
  assert.deepEqual(await entries(dir), visibleEntries(dir, dirents));
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.cjs'), 'utf8');
  assert.match(source.slice(source.indexOf("ipcMain.handle('list-folder'")), /visibleEntries\(folder, entries\)/);
});

test('listing resolves a folder reached through a link and builds the entries from the resolved spelling', async t => {
  const {listing} = require('../src/main/project-folder.cjs');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-project-folder-')));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.mkdirSync(path.join(dir, 'real', 'Section'), {recursive: true});
  fs.writeFileSync(path.join(dir, 'real', 'a.md'), 'x');
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  configure({roots: [path.join(dir, 'real')]});
  const found = await listing(path.join(dir, 'link'));
  assert.equal(found.folder, path.join(dir, 'real'));
  assert.deepEqual(found.entries.map(entry => entry.path), [path.join(dir, 'real', 'Section'), path.join(dir, 'real', 'a.md')]);
  const missing = await listing(path.join(dir, 'link', 'NotYet'));
  assert.deepEqual(missing, {folder: path.join(dir, 'real', 'NotYet'), entries: []});
});

test('linkFile appends the file and drops only its exact path from excluded, or says nothing changes', () => {
  const {linkFile} = require('../src/main/project-folder.cjs');
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  assert.deepEqual(linkFile({id: 'default', files: ['/a/x.nm']}, '/a/y.nm', same), {id: 'default', files: ['/a/x.nm', '/a/y.nm']});
  assert.equal(linkFile({files: ['/a/Y.nm']}, '/a/y.nm', same), null);
  assert.deepEqual(linkFile({files: [], excluded: ['/a', '/a/y.nm', '/a/z.nm']}, '/a/Y.nm', same), {files: ['/a/Y.nm'], excluded: ['/a', '/a/z.nm']});
  assert.deepEqual(linkFile({files: ['/a/y.nm'], excluded: ['/a/y.nm']}, '/a/y.nm', same), {files: ['/a/y.nm'], excluded: []});
});

test('listing decides visibility with the folder as configured and builds paths from the resolved folder', async t => {
  const {listing} = require('../src/main/project-folder.cjs');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-project-folder-')));
  t.after(() => { configure({roots: []}); fs.rmSync(dir, {recursive: true, force: true}); });
  fs.mkdirSync(path.join(dir, 'real', 'Backups'), {recursive: true});
  fs.mkdirSync(path.join(dir, 'real', 'Ordinary'));
  fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'));
  configure({roots: [path.join(dir, 'link')]});
  const found = await listing(path.join(dir, 'link'));
  assert.deepEqual(found.entries.map(entry => entry.path), [path.join(dir, 'real', 'Ordinary')]);
});

test('linkDefault retries once after the conflict of a save that landed in between, and only then', async () => {
  const {linkDefault} = require('../src/main/project-folder.cjs');
  const same = (a, b) => a === b, covered = () => false;
  const conflict = () => Error('The project changed outside this window. Reopen it before saving your project changes.');
  const fake = (puts, lists) => { const calls = {put: [], list: 0}; return {calls, registry: {list: async () => lists[Math.min(calls.list++, lists.length - 1)], put: async project => { calls.put.push(project); const next = puts.shift(); if (next) throw next; }}}; };
  const stale = [{id: 'default', files: ['/a/x.nm']}], fresh = [{id: 'default', files: ['/a/x.nm', '/a/adopted.nm']}];
  const retried = fake([conflict()], [stale, fresh]);
  await linkDefault({registry: retried.registry, file: '/a/w.nm', same, covered});
  assert.deepEqual(retried.calls.put.map(project => project.files), [['/a/x.nm', '/a/w.nm'], ['/a/x.nm', '/a/adopted.nm', '/a/w.nm']]);
  const twice = fake([conflict(), conflict()], [stale, fresh]);
  await assert.rejects(() => linkDefault({registry: twice.registry, file: '/a/w.nm', same, covered}), /changed outside this window/);
  assert.equal(twice.calls.put.length, 2);
  const other = fake([Error('disk full')], [stale]);
  await assert.rejects(() => linkDefault({registry: other.registry, file: '/a/w.nm', same, covered}), /disk full/);
  assert.equal(other.calls.put.length, 1);
  const linked = fake([], [[{id: 'default', files: ['/a/w.nm']}]]);
  await linkDefault({registry: linked.registry, file: '/a/w.nm', same, covered});
  assert.equal(linked.calls.put.length, 0);
});
