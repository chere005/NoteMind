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
