const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const {NotesStore} = require('../src/main/notes-store.cjs');

require('./helpers/editor-cases.cjs')('kept-drafts-app', 'Drafts closed with Keep Draft stay in the sidebar');

const library = async t => { const root = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-kept-drafts-')); t.after(() => fs.rm(root, {recursive: true, force: true})); return {root, store: new NotesStore(path.join(root, 'library'), path.join(root, 'recovery'))}; };
const listed = async (store, id) => (await store.list({})).find(record => record.id === id);

test('the library says which drafts are blank: no words, name, tag, picture or pin', async t => {
  const {store} = await library(t), draft = extra => store.draft({path: null, text: '', assets: {}, meta: {}, ...extra});
  assert.equal((await listed(store, (await draft({})).id)).blank, true);
  assert.equal((await listed(store, (await draft({text: ' \n\n'})).id)).blank, true);
  for (const extra of [{text: 'word'}, {title: 'Named', manualTitle: true}, {meta: {tags: ['work']}}, {meta: {pinned: true}}, {assets: {'img/a.png': 'iVBORw0KGgo='}}])
    assert.equal((await listed(store, (await draft(extra)).id)).blank, undefined, JSON.stringify(extra));
  assert.ok((await store.list({})).every(record => !('text' in record)));
});

test('a draft saved over a listed file is marked until it is written again; a file and a deleted draft never are', async t => {
  const {root, store} = await library(t), file = path.join(root, 'Report.md'), draft = await store.draft({path: null, text: 'Report', assets: {}, meta: {}});
  await fs.writeFile(file, 'Report'); const saved = await store.register({text: 'Report', path: file, assets: {}, meta: {}});
  assert.equal(await store.draftSaved(draft.id, file), true); assert.equal((await listed(store, draft.id)).savedOver, file);
  await store.draft({...draft, text: 'Report, second part'}); assert.equal((await listed(store, draft.id)).savedOver, undefined);
  assert.equal(await store.draftSaved(saved.id, file), false); assert.equal((await listed(store, saved.id)).savedOver, undefined);
  await store.deleteDraft(draft.id); assert.equal(await store.draftSaved(draft.id, file), false); assert.equal(await store.draftSaved('../x', file), false); assert.equal(await store.draftSaved('nobody', file), false);
});

test('a password on the file takes the draft that was saved over it out of the library, also after a rename', async t => {
  const {root, store} = await library(t), file = path.join(root, 'Accounts.nm'), renamed = path.join(root, 'Bank.nm'), words = 'Bank codes\n\nthe vault number is 4711';
  const draft = await store.draft({path: null, text: words, assets: {}, meta: {}}), other = await store.draft({path: null, text: 'Another vault', assets: {}, meta: {}});
  await fs.writeFile(file, 'x'); await store.register({text: words, path: file, assets: {}, meta: {}}); await store.draftSaved(draft.id, file); await store.rename(file, renamed, {move: () => fs.rename(file, renamed)});
  assert.equal(path.basename((await listed(store, draft.id)).savedOver), 'Bank.nm'); assert.equal((await store.list({query: 'vault'})).length, 3);
  await store.seal(renamed); assert.deepEqual((await store.list({query: 'vault'})).map(record => record.id), [other.id]);
  await assert.rejects(store.loadDraft(draft.id)); assert.ok(!(await fs.readdir(store.recoveryRoot)).some(name => name.startsWith(draft.id)));
});

test('a draft open in another window is not a closed one, and opens with what was written last', async t => {
  const {root, store: here} = await library(t), there = new NotesStore(path.join(root, 'library'), path.join(root, 'recovery of a project window'));
  const first = await here.draft({path: null, text: 'Meeting', assets: {}, meta: {}}); assert.equal((await listed(here, first.id)).openElsewhere, undefined);
  await there.draft({...first, text: 'Meeting\n\nlong minutes'}); await there.session({tabs: [{id: first.id}]});
  assert.equal((await listed(here, first.id)).openElsewhere, true); assert.equal((await listed(there, first.id)).openElsewhere, undefined);
  assert.equal((await here.loadDraft(first.id)).text.trim(), 'Meeting\n\nlong minutes'); assert.equal((await here.recoveryState(first.id)).dirty, (await there.recoveryState(first.id)).dirty);
  await there.session({tabs: []}); assert.equal((await listed(here, first.id)).openElsewhere, undefined);
  await fs.rm(there.recoveryRoot, {recursive: true}); assert.equal((await here.loadDraft(first.id)).text.trim(), 'Meeting'); assert.equal((await listed(here, first.id)).openElsewhere, undefined);
});

test('a window that gets the focus before its first library list does not publish an empty library', () => {
  const vm = require('node:vm'), source = require('node:fs').readFileSync(require.resolve('../src/renderer/notes-library.js'), 'utf8').split('\n'), start = source.findIndex(line => line.includes('const N=window.NoteMindNotes')), end = source.findIndex(line => line.includes('const matchesNote='));
  const listeners = {}, published = [], pending = [], api = {list: () => new Promise(resolve => pending.push(resolve)), settings: async () => ({sort: 'manual', smartFolders: [], tagColors: {work: '#112233'}}), onChanged() {}};
  const context = {window: {NoteMindNotes: {api}, addEventListener: (name, run) => { listeners[name] = run; }, dispatchEvent: event => published.push(event.detail.records)}, CustomEvent: class { constructor(name, init) { this.detail = init.detail; } }, escapeHtml: text => text, setTimeout, clearTimeout, $: () => ({})};
  vm.runInNewContext(source.slice(start, end).join('\n'), context); const settle = () => new Promise(resolve => setImmediate(resolve));
  return (async () => {
    listeners['notes-ready'](); listeners.focus(); await settle(); assert.equal(published.length, 0);
    pending[0]([{id: 'a', path: null}]); await settle(); assert.equal(published.length, 1); assert.equal(published[0].length, 1);
  })();
});
