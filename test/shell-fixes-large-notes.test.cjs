// A note over 200 MB is listed in All Notepads and found by search without being opened: only its manifest, text and entry names are read.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), Module = require('node:module'), {EventEmitter} = require('node:events');
const nmdoc = require('../src/archive/nm-document.cjs'), zip = require('../src/archive/nm-zip.cjs'), graphics = require('../src/shared/graphics-pane.js'), {NotesStore} = require('../src/main/notes-store.cjs');
const b64 = value => Buffer.from(value).toString('base64');

async function setup(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-large-'))), folder = path.join(root, 'Notes'), handlers = new Map(), opened = [], large = new Set();
  await fs.mkdir(folder);
  const app = Object.assign(new EventEmitter(), {getPath: name => path.join(root, name)}), load = Module._load, lstat = fs.lstat;
  Module._load = function (request, ...rest) { return request === 'electron' ? {app, ipcMain: {handle: (name, run) => handlers.set(name, run), on() {}}, dialog: {}, BrowserWindow: {getAllWindows: () => []}} : load.call(this, request, ...rest); };
  // The size a folder scan sees, without writing hundreds of megabytes.
  fs.lstat = async (file, ...rest) => { const stat = await lstat(file, ...rest); if (large.has(file)) stat.size = 300 * 1024 * 1024; return stat; };
  const store = new NotesStore(path.join(root, 'library'), path.join(root, 'recovery'));
  let notes;
  try { delete require.cache[require.resolve('../src/main/notes-ipc.cjs')]; notes = require('../src/main/notes-ipc.cjs')({store, getWin: () => null, documentIO: {}, openPath: async file => { opened.push(path.basename(file)); const doc = await nmdoc.read(file); return store.register({path: file, id: doc.id, text: doc.text, meta: doc.meta, assets: {}}); }}); } finally { Module._load = load; }
  t.after(async () => { fs.lstat = lstat; await notes.dispose?.().catch(() => {}); await fs.rm(root, {recursive: true, force: true}); });
  const write = (name, id) => nmdoc.write({id, text: '# ' + name + '\n\nWords about narwhals.\n\n![P](assets/p.png)\n\n![D](assets/d.svg)\n', created: '2026-02-03T04:05:06.000Z', meta: {tags: ['sea'], graphicsPanes: {'assets/d.svg': {version: 1}}},
    assets: {'assets/p.png': b64('picture'), 'assets/d.svg': b64('<svg/>'), 'assets/d.svg.json': b64(graphics.encode({name: 'D', aspect: 1.5, paper: {kind: 'ruled', spacing: 'medium', colour: 'white'}, backdrop: null, strokes: [{colorHex: '#ff0000', width: 3, points: [{x: .1, y: .2}, {x: .3, y: .4}]}]}))}}, path.join(folder, name + '.nm'), {workRoot: path.join(root, 'seed')});
  return {store, folder, opened, large, write, scan: () => handlers.get('notes-scan')({}, [folder])};
}

test('a very large note is in the library with its title, words, tags and pictures, and was not opened', async t => {
  const h = await setup(t), file = path.join(h.folder, 'Huge.nm'), read = zip.readEntry, touched = [];
  await h.write('Huge', 'huge-1'); await h.write('Small', 'small-1'); h.large.add(file);
  zip.readEntry = (archive, entry) => { touched.push(entry.name); return read(archive, entry); };
  try { assert.equal((await h.scan()).length, 2); } finally { zip.readEntry = read; }
  assert.deepEqual(h.opened, ['Small.nm']);
  assert.ok(!touched.some(name => name.startsWith('strokes/')), touched.join());
  const records = await h.store.list({}), huge = records.find(record => record.path === file);
  assert.ok(huge);
  assert.equal(huge.title, 'Huge');
  assert.equal(huge.id, 'huge-1', 'its own identity, so links to it work and opening it changes nothing');
  assert.equal(huge.created, '2026-02-03T04:05:06.000Z');
  assert.deepEqual(huge.meta.tags, ['sea']);
  assert.deepEqual([...huge.attachments].sort(), ['assets/d.svg', 'assets/p.png']);
  assert.deepEqual((await h.store.list({query: 'narwhals'})).map(record => record.title).sort(), ['Huge', 'Small']);
  assert.deepEqual(await h.scan(), [], 'an unchanged file is not read again');
});

test('a text file over the limit, which cannot be opened, is still left out', async t => {
  const h = await setup(t), file = path.join(h.folder, 'Log.txt');
  await fs.writeFile(file, 'lines'); h.large.add(file);
  assert.deepEqual(await h.scan(), []);
});
