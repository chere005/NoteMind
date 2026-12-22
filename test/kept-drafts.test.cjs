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
  assert.equal(await store.draftSaved(draft.id), true); assert.equal((await listed(store, draft.id)).savedOver, true);
  await store.draft({...draft, text: 'Report, second part'}); assert.equal((await listed(store, draft.id)).savedOver, undefined);
  assert.equal(await store.draftSaved(saved.id), false); assert.equal((await listed(store, saved.id)).savedOver, undefined);
  await store.deleteDraft(draft.id); assert.equal(await store.draftSaved(draft.id), false); assert.equal(await store.draftSaved('../x'), false); assert.equal(await store.draftSaved('nobody'), false);
});
