// Reading a folder for the library never touches a note that is open: words that are only in its working copy stay there, and no
// working copy is made for the notes that are only listed. The real openPath, library and working copies, with Electron stubbed.
const {test} = require('node:test'), assert = require('node:assert/strict'), native = require('node:fs'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), Module = require('node:module'), {EventEmitter} = require('node:events'), {createRequire} = require('node:module');
const nmdoc = require('../src/archive/nm-document.cjs'), nmFiles = require('../src/archive/nm-open-files.cjs'), {NotesStore} = require('../src/main/notes-store.cjs'), {keyPath} = require('../src/main/path-key.cjs');
const main = require.resolve('../src/main/main.cjs');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function setup(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-library-read-'))), folder = path.join(root, 'Notes'), open = path.join(root, 'open'), handlers = new Map(), load = Module._load;
  await fs.mkdir(folder);
  const sessions = nmFiles.configure({sessions: {workRoot: open}}), store = new NotesStore(path.join(root, 'library'), path.join(root, 'recovery'));
  const source = native.readFileSync(main, 'utf8'), at = source.indexOf('async function openPath('), context = vm.createContext({fs, path, process, keyPath, notesStore: store, require: createRequire(main)});
  const openPath = vm.runInContext('(' + source.slice(at, source.indexOf("ipcMain.handle('open',", at)).trim() + ')', context);
  Module._load = function (request, ...rest) { return request === 'electron' ? {app: Object.assign(new EventEmitter(), {getPath: name => path.join(root, name)}), ipcMain: {handle: (name, run) => handlers.set(name, run), on() {}}, dialog: {}, BrowserWindow: {getAllWindows: () => []}} : load.call(this, request, ...rest); };
  let notes;
  try { delete require.cache[require.resolve('../src/main/notes-ipc.cjs')]; notes = require('../src/main/notes-ipc.cjs')({store, getWin: () => null, documentIO: {}, openPath, isOpenFile: file => !!sessions.get(file)}); } finally { Module._load = load; }
  t.after(async () => { await notes.dispose?.().catch(() => {}); await sessions.closeAll(); nmFiles.configure(); await fs.rm(root, {recursive: true, force: true}); });
  const write = async (name, words) => { const file = path.join(folder, name + '.nm'); await nmdoc.write({id: 'note-' + name, text: '# ' + name + '\n\n' + words + '\n\n![P](assets/p.png)\n', meta: {}, assets: {'assets/p.png': PNG}}, file, {workRoot: path.join(root, 'seed')}); return file; };
  const words = async query => (await store.list({query})).map(record => record.title).sort();
  return {root, open, folder, sessions, store, openPath, write, words, scan: () => handlers.get('notes-scan')({}, [folder])};
}
const textOf = async file => (await nmdoc.read(file)).text;

test('words autosaved in an open note are still there after its folder was read, and closing the tab puts them in the file', async t => {
  const h = await setup(t), file = await h.write('Trip', 'First words.'), doc = await h.openPath(file);
  const typed = {...doc, text: doc.text.replace('First words.', 'First words. Typed words.')};
  await h.sessions.save(typed, file); await h.store.register(typed);   // what an autosave does; the file is written later
  assert.doesNotMatch(await textOf(file), /Typed/);
  await h.scan();
  const session = h.sessions.get(file);
  assert.ok(session?.hasUnpacked, 'the working copy of the tab is untouched');
  assert.deepEqual(await h.words('typed words'), ['Trip'], 'and search still finds the new words');
  await session.close();
  assert.match(await textOf(file), /First words\. Typed words\./);
  assert.equal((await nmdoc.read(file, {assets: 'inline'})).assets['assets/p.png'], PNG);
});

test('an open note that something else wrote is listed with the new text, and its tab still finds out before it saves', async t => {
  const h = await setup(t), file = await h.write('Trip', 'First words.'), doc = await h.openPath(file), session = h.sessions.get(file);
  await fs.rm(file); await h.write('Trip', 'Words from another computer.');
  await h.scan();
  assert.deepEqual(await h.words('another computer'), ['Trip']);
  assert.equal(h.sessions.get(file), session);
  await session.applyDocument({...doc, text: doc.text + '\nMine.\n'});
  await assert.rejects(session.pack(), {code: 'TARGET_CHANGED'});
  assert.match(await textOf(file), /another computer/);
  await session.close({discard: true});
});

test('listing a folder opens none of its notes', async t => {
  const h = await setup(t);
  for (const name of ['A', 'B', 'C']) await h.write(name, 'Words of ' + name + '.');
  assert.equal((await h.scan()).length, 3);
  assert.deepEqual(await h.words('words of'), ['A', 'B', 'C']);
  assert.deepEqual((await h.store.list({})).map(record => record.attachments.join()), Array(3).fill('assets/p.png'));
  assert.deepEqual(h.sessions.list(), []);
  assert.deepEqual(await fs.readdir(h.open).catch(() => []), []);
  assert.deepEqual(await h.scan(), [], 'and a note that did not change is not read again');
});
