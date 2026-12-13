const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {NotesStore} = require('../src/main/notes-store.cjs');

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-recently-deleted-'));
  const remove = fs.rm;
  t.after(() => remove(root, {recursive: true, force: true}));
  const library = path.join(root, 'library');
  return {root, store: new NotesStore(library), other: new NotesStore(library, path.join(root, 'other-recovery'))};
}

async function trash(store, source) {
  const item = await store.captureDeleted(source);
  await fs.rm(source, {recursive: true});
  await store.finishDeleted(item);
  return item;
}

const missing = file => assert.rejects(fs.access(file), {code: 'ENOENT'});

test('a drive rejecting hard links can trash and restore the exact Notepad', async t => {
  const {root, store} = await fixture(t);
  const file = path.join(root, 'Field notes.nm');
  const bytes = require('../src/archive/notepad-format.cjs').encode({text: '# Field notes', assets: {}});
  await fs.writeFile(file, bytes);
  const link = fs.link;
  t.mock.method(fs, 'link', async (from, to) => {
    if (to === file + '.notemind-lock') throw Object.assign(Error('link rejected'), {code: 'EISDIR'});
    return link(from, to);
  });
  const item = await trash(store, file);
  await missing(file);
  assert.deepEqual(await fs.readFile(item.saved), bytes);
  assert.equal(await store.restoreDeleted(item.id), file);
  assert.deepEqual(await fs.readFile(file), bytes);
  assert.deepEqual((await fs.readdir(root)).filter(name => name.includes('.notemind-lock')), []);
});

test('clearing one draft prevents stale recovery and autosave before removing its files', async t => {
  const {store, other} = await fixture(t);
  const draft = await store.draft({text: 'Discarded observations', assets: {}, dirty: true});
  const live = await store.draft({text: 'Current observations', assets: {}, dirty: true});
  const version = await store.version(draft, 'Original draft');
  await store.session({tabs: [{id: draft.id}, {id: live.id}], active: live.id});
  const removed = await store.deleteDraft(draft.id);
  const unused = await other.draft({text: 'Another discarded draft', assets: {}, dirty: true});
  const retained = await other.deleteDraft(unused.id);
  const backup = path.join(store.root, 'deleted', removed);
  const remove = fs.rm;
  let reach, release;
  const whileRemoving = new Promise(resolve => { reach = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  t.mock.method(fs, 'rm', async (file, options) => {
    if (file === backup) {
      reach();
      await gate;
    }
    return remove(file, options);
  });

  const clearing = other.clearDeleted(removed);
  try {
    await whileRemoving;
    assert.deepEqual((await store.deleted()).map(item => item.id), [retained]);
    assert.deepEqual((await store.recover()).tabs.map(tab => tab.id), [live.id]);
    await assert.rejects(store.restoreDeleted(removed), {code: 'NOTEMIND_DELETED_UNAVAILABLE'});
    await assert.rejects(store.draft(draft), /permanently deleted/);
    await assert.rejects(store.loadDraft(draft.id), /permanently deleted/);
    assert.deepEqual((await other.readIndex()).records[draft.id], {id: draft.id, path: null, deleted: 'permanently-deleted'});
  } finally {
    release();
    await clearing;
  }
  assert.deepEqual(await clearing, [removed]);
  for (const file of [backup, path.join(store.recoveryRoot, draft.id + '.wm'), path.join(store.recoveryRoot, draft.id + '.json'),
    path.join(store.root, 'versions', version + '.snapshot.json')]) await missing(file);
  assert.equal((await store.loadDraft(live.id)).text, live.text);
  assert.deepEqual(await other.deletedForSync(), []);
});

test('clearing all removes recovery copies and keeps only file and folder deletion markers for sync', async t => {
  const {root, store, other} = await fixture(t);
  const markdown = path.join(root, 'Observations.md');
  const folder = path.join(root, 'Section');
  const child = path.join(folder, 'Supporting.txt');
  await fs.mkdir(folder);
  await fs.writeFile(markdown, '# Original field observations');
  await fs.writeFile(child, 'Supporting observations');
  const note = await store.draft({path: markdown, text: 'Unsaved field observations', assets: {}, dirty: true});
  const nested = await store.register({path: child, text: 'Supporting observations', assets: {}});
  const fileItem = await trash(store, markdown);
  const folderItem = await trash(store, folder);
  assert.equal(await fs.readFile(fileItem.saved, 'utf8'), '# Original field observations');// a Markdown file is kept as its exact bytes; no archive copy is made
  await fs.writeFile(markdown, '# A new file at the original path');

  const synced = [fileItem, folderItem].map(({path, deletedAt}) => ({path, deletedAt}));
  assert.deepEqual(await store.deletedForSync(), synced);
  assert.deepEqual(await other.clearDeleted(), [fileItem.id, folderItem.id]);
  assert.deepEqual(await other.clearDeleted(), []);
  assert.deepEqual(await other.deleted(), []);
  assert.deepEqual(await new NotesStore(store.root).deletedForSync(), synced);
  assert.deepEqual(await other.deletedPaths(), [folder]);
  await assert.rejects(store.restoreDeleted(folderItem.id), /unavailable/);
  await assert.rejects(store.draft(note), /permanently deleted/);
  await assert.rejects(store.record(nested.id), /permanently deleted/);
  for (const file of [fileItem.saved, fileItem.saved + '.notemind', folderItem.saved,
    path.join(store.recoveryRoot, note.id + '.wm')]) await missing(file);
  assert.equal(await fs.readFile(markdown, 'utf8'), '# A new file at the original path');
  await assert.rejects(other.clearDeleted(null), /Invalid deleted item identity/);
});

test('an interrupted cleanup retries from its committed purge plan while the item stays unrestorable', async t => {
  const {root, store, other} = await fixture(t);
  const source = path.join(root, 'Observations.txt');
  await fs.writeFile(source, 'Earlier observations');
  const item = await trash(store, source);
  const remove = fs.rm;
  let attempts = 0, retired;
  t.mock.method(fs, 'rm', async (file, options) => {
    if (file === item.saved && ++attempts === 1) throw Error('Recovery storage temporarily unavailable');
    return remove(file, options);
  });

  await assert.rejects(store.clearDeleted(item.id, ids => { retired = ids; }), /temporarily unavailable/);
  assert.deepEqual(retired, [item.id]);
  assert.deepEqual(await other.deleted(), []);
  await assert.rejects(other.restoreDeleted(item.id), /unavailable/);
  await fs.access(item.saved);
  assert.deepEqual(await other.clearDeleted(item.id), []);
  await missing(item.saved);
  assert.deepEqual(await other.deletedForSync(), [{path: source, deletedAt: item.deletedAt}]);
});

test('a restore that acquires the library transaction first keeps its restored file', async t => {
  const {root, store, other} = await fixture(t);
  const source = path.join(root, 'Observations.txt');
  await fs.writeFile(source, 'Earlier observations');
  const item = await trash(store, source);
  const copy = fs.cp;
  let reach, release;
  const whileRestoring = new Promise(resolve => { reach = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  t.mock.method(fs, 'cp', async (from, to, options) => {
    if (from === item.saved && to === source) {
      reach();
      await gate;
    }
    return copy(from, to, options);
  });

  const restore = store.restoreDeleted(item.id);
  await whileRestoring;
  const clear = other.clearDeleted(item.id);
  release();
  assert.equal(await restore, source);
  assert.deepEqual(await clear, []);
  assert.equal(await fs.readFile(source, 'utf8'), 'Earlier observations');
  assert.deepEqual(await other.deletedForSync(), []);
});

test('failure to forget a file history entry still removes its retired recovery files', async t => {
  const {root, store} = await fixture(t);
  const source = path.join(root, 'Observations.txt');
  await fs.writeFile(source, 'Earlier observations');
  const item = await trash(store, source);
  await assert.rejects(store.clearDeleted(item.id, () => { throw Error('History storage unavailable'); }), /History storage unavailable/);
  await missing(item.saved);
  assert.deepEqual(await store.deleted(), []);
  assert.deepEqual(await store.deletedForSync(), [{path: source, deletedAt: item.deletedAt}]);
});

test('path replacement retires the exact file without losing an enclosing deleted folder', async t => {
  const {root, store, other} = await fixture(t);
  const folder = path.join(root, 'Section'), child = path.join(folder, 'Observations.txt');
  await fs.mkdir(folder);
  await fs.writeFile(child, 'Original observations');
  const original = await store.register({id: 'original-child', path: child, text: 'Original observations', assets: {}});
  const folderItem = await trash(store, folder);
  await fs.mkdir(folder);
  await fs.writeFile(child, 'First replacement');
  assert.deepEqual(await other.replaceDeletedAtPath(child), []);
  let indexed = await other.readIndex();
  assert.equal(indexed.records[original.id].deleted, folderItem.id);
  assert.equal(indexed.records[original.id].replaced, true);

  const replacement = await store.register({id: 'replacement-child', path: child, text: 'First replacement', assets: {}});
  const fileItem = await trash(store, child);
  indexed = await other.readIndex();
  assert.equal(indexed.records[original.id].deleted, folderItem.id);
  assert.equal(indexed.records[replacement.id].deleted, fileItem.id);
  assert.deepEqual(await store.clearDeleted(fileItem.id), [fileItem.id]);
  assert.equal((await other.deletedForSync()).some(item => item.path === child), true);
  await fs.writeFile(child, 'Second replacement');
  assert.deepEqual(await other.replaceDeletedAtPath(child), []);
  assert.deepEqual(await other.deletedForSync(), [{path: folder, deletedAt: folderItem.deletedAt}]);
  assert.deepEqual(await other.deletedPaths(), []);
  const restored = path.join(root, 'Restored section');
  assert.equal(await other.restoreDeleted(folderItem.id, restored), restored);
  assert.equal(await fs.readFile(path.join(restored, 'Observations.txt'), 'utf8'), 'Original observations');
  assert.equal((await other.record(original.id)).replaced, undefined);
  assert.equal(await fs.readFile(child, 'utf8'), 'Second replacement');
});
