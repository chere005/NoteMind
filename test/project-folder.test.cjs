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
