// Opening a note from the library (notes-resolve): a clean recovery copy, which has no pictures, never stands in for the note's file.
const {test} = require('node:test'), assert = require('node:assert/strict'), Module = require('node:module'), {EventEmitter} = require('node:events'), os = require('node:os');
function resolver(t, {state, draft, file = '/notes/a.nm'}) {
  const handlers = new Map(), load = Module._load;
  Module._load = function (request, ...rest) { return request === 'electron' ? {app: Object.assign(new EventEmitter(), {getPath: () => os.tmpdir()}), ipcMain: {handle: (name, run) => handlers.set(name, run), on() {}}, dialog: {}, BrowserWindow: {getAllWindows: () => []}} : load.call(this, request, ...rest); };
  let notes;
  try {
    delete require.cache[require.resolve('../src/main/notes-ipc.cjs')];
    notes = require('../src/main/notes-ipc.cjs')({getWin: () => null, documentIO: {}, openPath: async path => ({from: 'file', path}),
      store: {record: async id => ({id, path: file}), recoveryState: async () => state, loadDraft: async () => ({from: 'copy', ...draft})}});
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
