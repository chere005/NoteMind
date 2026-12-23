// Opening a note from the library (notes-resolve): a clean recovery copy, which has no pictures, never stands in for the note's file.
const {test} = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), {EventEmitter} = require('node:events'), os = require('node:os');
function resolver(t, {state, draft, file = '/notes/a.nm', held}) {
  const handlers = new Map(), load = Module._load;
  Module._load = function (request, ...rest) { return request === 'electron' ? {app: Object.assign(new EventEmitter(), {getPath: () => os.tmpdir()}), ipcMain: {handle: (name, run) => handlers.set(name, run), on() {}}, dialog: {}, BrowserWindow: {getAllWindows: () => []}} : load.call(this, request, ...rest); };
  let notes;
  try {
    delete require.cache[require.resolve('../src/main/notes-ipc.cjs')];
    notes = require('../src/main/notes-ipc.cjs')({getWin: () => null, documentIO: {}, openPath: async path => ({from: 'file', path}),
      store: {record: async id => ({id, path: file}), recoveryState: async () => state, loadDraft: async () => ({from: 'copy', ...draft}), ...(held === undefined ? {} : {openInRunningWindow: async () => held})}});
  } finally { Module._load = load; }
  t.after(() => notes.dispose?.().catch(() => {}));
  return () => handlers.get('notes-resolve')({}, 'a');
}

test('a clean copy whose state could not be read for a moment gives way to the file', async t => {
  assert.deepEqual(await resolver(t, {state: {dirty: true, unknown: true}, draft: {dirty: false, unloadedAssets: ['assets/p.png']}})(), {from: 'file', path: '/notes/a.nm'});
});
test('unsaved text still comes from the copy, a clean note from its file, a draft from the copy', async t => {
  assert.equal((await resolver(t, {state: {dirty: true, unknown: true}, draft: {dirty: true}})()).from, 'copy');
  assert.equal((await resolver(t, {state: {dirty: true}, draft: {dirty: true}})()).from, 'copy');
  assert.equal((await resolver(t, {state: {dirty: false}, draft: {}})()).from, 'file');
  assert.equal((await resolver(t, {state: {dirty: false}, draft: {dirty: false}, file: null})()).from, 'copy');
});

// Every window is a process of its own, with its own recovery copy of a draft under the one library record.
test('a draft that a running window has in a tab is not opened a second time from the library', async t => {
  const path = require('node:path'), fs = require('node:fs/promises'), {spawnSync} = require('node:child_process'), {NotesStore} = require('../src/main/notes-store.cjs');
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nm-held-')); t.after(() => fs.rm(root, {recursive: true, force: true}));
  const here = new NotesStore(path.join(root, 'library'), path.join(root, 'recovery')), there = new NotesStore(path.join(root, 'library'), path.join(root, 'recovery of a project window'));
  const draft = await there.draft({path: null, text: 'Plan A', assets: {}, meta: {}, dirty: true}), session = path.join(there.recoveryRoot, 'session.json');
  const {processOf} = require('../src/archive/lock-owner.cjs'), owner = (pid, born = processOf(pid)?.id) => ({pid, host: os.hostname(), ...(born ? {born} : {})});
  const window = (owner, tabs = [{id: draft.id}]) => fs.writeFile(session, JSON.stringify({tabs, ...(owner ? {owner} : {})}));
  await there.session({tabs: [{id: draft.id}]}); assert.equal(JSON.parse(await fs.readFile(session, 'utf8')).owner.pid, process.pid, 'a window says which process it is');
  await window(owner(process.ppid)); assert.equal(await here.openInRunningWindow(draft.id), true, 'open in a window that runs'); assert.equal(await there.openInRunningWindow(draft.id), false, 'that window itself');
  assert.equal((await here.loadDraft(draft.id)).text.trim(), 'Plan A', 'reading it stays possible');
  await window(owner(process.ppid), []); assert.equal(await here.openInRunningWindow(draft.id), false, 'its tab was closed there');
  await window(owner(spawnSync(process.execPath, ['-e', ''], {windowsHide: true}).pid)); assert.equal(await here.openInRunningWindow(draft.id), false, 'that window is gone: the draft opens as before');
  await window(owner(process.ppid, 'another start')); assert.equal(await here.openInRunningWindow(draft.id), false, 'its process number belongs to another program by now');
  await window(null); assert.equal(await here.openInRunningWindow(draft.id), false, 'a session written by an earlier version');
  const saved = await here.draft({path: null, text: 'Mine', assets: {}, meta: {}, dirty: true}); assert.equal(await here.openInRunningWindow(saved.id), false);
  // The library's Open (search, All Notepads, a link) says so and opens nothing.
  await assert.rejects(resolver(t, {state: {dirty: true}, draft: {dirty: true}, file: null, held: true})(), /^Error: This Notepad is open in another NoteMind window\. Close it there first\.$/);
  assert.equal((await resolver(t, {state: {dirty: true}, draft: {dirty: true}, file: null, held: false})()).from, 'copy');
});

test('a tag given to a note whose tab could not be opened goes to its file, never to the tab', async () => {
  const vm = require('node:vm'), fs = require('node:fs'), noop = () => {}, saved = [], status = {};
  const tab = {unavailable: {message: 'busy'}, dirty: false, doc: {id: 'a', path: '/notes/a.nm', text: 'Last text', assets: {}, meta: {}}};
  const api = {onChanged: noop, list: async () => [], settings: async () => ({tagCatalog: ['Priority']}), autosave: async doc => { saved.push(doc); return doc; }};
  let open = async () => { throw Error('"a.nm" is in use by another app.'); };
  const c = vm.createContext({tabs: [tab], activeTab: tab, $: () => status, notePathKey: file => file, escapeHtml: String, setTimeout, clearTimeout, CustomEvent: class {}, console,
    markDirty: () => { tab.dirty = true; }, rich: {addEventListener: noop}, window: {addEventListener: noop, dispatchEvent: noop, notemind: {openPath: () => open()}, NoteMindNotes: {api, flush: noop, changed: noop, flushTarget: noop}}});
  vm.runInContext(fs.readFileSync('src/renderer/notes-library.js', 'utf8'), c);
  await c.window.NoteMindLibrary.refresh();
  const give = () => c.window.NoteMindLibrary.tagItems({id: 'a', path: '/notes/a.nm'})[0].run();
  await assert.rejects(give(), /in use by another app/);
  assert.equal(tab.dirty, false); assert.equal(tab.doc.meta.tags, undefined); assert.equal(saved.length, 0);
  open = async () => ({id: 'a', path: '/notes/a.nm', text: 'Whole text', assets: {'assets/p.png': 'x'}, meta: {}});
  await give();
  assert.equal(tab.dirty, false);
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), [{id: 'a', path: '/notes/a.nm', text: 'Whole text', assets: {'assets/p.png': 'x'}, meta: {tags: ['Priority']}}]);
});
