// Restoring the open tabs (notes-core.js) while something cannot be read: a momentary failure is asked again, the saved list of tabs is
// never shortened by a failure, and a tab without its file is never written anywhere. The whole app does this in shell-fixes-startup-app.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../src/renderer/notes-core.js'), 'utf8');
const element = () => ({style: {}, hidden: false, textContent: '', children: [], setAttribute() {}, append(...nodes) { this.children.push(...nodes); }, before() {}, get firstChild() { return this.children[0]; }, get lastChild() { return this.children.at(-1); }});
const until = async test => { for (const end = Date.now() + 5000; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 20))) if (test()) return true; return false; };

function fixture(t, {recover, openPath = async () => { throw Error('unexpected open'); }, openDraft}) {
  const timers = new Set(), saved = [], lists = [], elements = {status: element(), source: {value: ''}, toolbar: {}};
  const initial = {doc: {id: 'initial', path: null, text: '', assets: {}, meta: {}}, dirty: false, visual: true, placeholder: true}, no = () => {};
  let shownNotice = null;
  const c = {tabs: [initial], activeTab: initial, doc: initial.doc, dirty: false, visual: true, source: elements.source, rich: {parentElement: {before: node => { shownNotice = node; }}}, structuredClone, Date, console,
    Event: class { constructor(type) { this.type = type; } }, setTimeout: (run, ms) => { const timer = setTimeout(run, Math.min(ms, 60)); timers.add(timer); return timer; }, clearTimeout,
    $: id => elements[id] || {}, updateTitle: no, refreshEditor: no, currentText: () => c.source.value, rememberCurrent() { if (c.activeTab) { c.activeTab.doc.text = c.source.value; c.activeTab.dirty = c.dirty; } }, render: text => text, action: run => run(),
    NoteMindNames: {name: doc => doc.path || 'Untitled', pathName: file => file.split('/').pop()}, NoteMindDocument: {mime: () => ''}, document: {createElement: element, hasFocus: () => false}};
  c.activateTab = tab => { c.rememberCurrent(); c.activeTab = tab; c.doc = tab.doc; c.dirty = tab.dirty; c.source.value = tab.doc.text; c.window.NoteMindNotes?.tabShown?.(); };
  c.addTab = next => { const {unavailable, ...doc} = next, tab = {doc: {...doc, meta: doc.meta || {}}, dirty: !!next.dirty, visual: next.visual !== false, ...(unavailable ? {unavailable} : {})}; delete next.unavailable; if (c.tabs.length === 1 && c.activeTab.placeholder) { c.tabs = []; c.activeTab = null; } c.tabs.push(tab); if (!next.hiddenAtFirst) c.activateTab(tab); };
  c.window = {notemind: {notes: {recover, openDraft, onIndexProgress: no, draft: async doc => { saved.push(doc); return {...doc, created: 'now'}; }, session: async state => { lists.push(state.tabs.map(tab => tab.id)); }}, openPath, dirty: no}, addEventListener: no, dispatchEvent: no, NoteMindNoteTitle: require('../src/renderer/notes-title.js')};
  t.after(() => { for (const timer of timers) clearTimeout(timer); c.setTimeout = () => 0; });
  vm.runInNewContext(source, c);
  return {c, notes: c.window.NoteMindNotes, saved, lists, status: () => elements.status.textContent, notice: () => shownNotice};
}
const entry = (id, more = {}) => ({id, path: '/notes/' + id + '.nm', text: 'Kept ' + id, assets: {}, meta: {}, dirty: false, ...more});
const opened = id => ({id, path: '/notes/' + id + '.nm', text: 'File ' + id, assets: {'assets/p.png': 'cA=='}, meta: {}, revision: 'r1', dirty: false});

test('a file that is busy for a moment opens as usual', async t => {
  let calls = 0;
  const h = fixture(t, {recover: async () => ({tabs: [entry('a')], active: 'a'}), openPath: async () => { if (++calls < 3) throw Error('"a.nm" is in use by another app.'); return opened('a'); }});
  await h.notes.startup();
  assert.equal(calls, 3);
  assert.equal(h.c.tabs[0].doc.text, 'File a');
  assert.equal(h.c.tabs[0].unavailable, undefined);
  assert.equal(h.status(), 'Restored 1 Notepad');
});

test('a note without its file is kept, listed and not written, and becomes an ordinary tab when the file opens', async t => {
  let there = false;
  const h = fixture(t, {recover: async () => ({tabs: [entry('a', {unloadedAssets: ['assets/p.png']}), entry('b')], active: 'b'}), openPath: async file => { if (file.endsWith('/a.nm') && !there) throw Error('"a.nm" is no longer there.'); return opened(file.slice(7, -3)); }});
  await h.notes.startup();
  const [a] = h.c.tabs;
  assert.match(a.unavailable.message, /no longer there/);
  assert.match(h.status(), /could not be opened: "a\.nm" is no longer there/);
  a.dirty = true;   // even a tab something marked as changed
  await h.notes.flush();
  assert.deepEqual(h.saved.map(doc => doc.id), ['b']);
  assert.deepEqual(Array.from(h.lists.at(-1)), ['a', 'b']);
  await assert.rejects(h.notes.saveTab(a), /could not be opened yet/);
  assert.throws(() => h.notes.insertTextFor({tab: a, text: '', start: 0, end: 0}, 'x'), /could not be opened yet/);
  a.dirty = false; there = true;
  assert.ok(await until(() => !a.unavailable), 'it opens by itself');
  assert.equal(a.doc.text, 'File a');
  assert.deepEqual(Object.keys(a.doc.assets), ['assets/p.png']);
});

test('unsaved text whose file cannot be read stays editable, and only its own tab is marked as changed', async t => {
  const h = fixture(t, {recover: async () => ({tabs: [entry('a'), entry('b', {dirty: true, hiddenAtFirst: true})], active: 'a'}), openPath: async file => { if (file.endsWith('/b.nm')) throw Error('"b.nm" is no longer there.'); return opened('a'); }});
  await h.notes.startup();
  const [a, b] = h.c.tabs;
  assert.equal(b.doc.text, 'Kept b');
  assert.equal(b.unavailable, undefined);
  assert.equal(b.dirty, true);
  assert.equal(a.dirty, false, 'the tab that stayed active is not');
});

test('a recovery copy that is locked keeps its tab in the saved list', async t => {
  let locked = true;
  const h = fixture(t, {recover: async () => ({tabs: [{id: 'draft', path: null, visual: true, recoveryPending: true, recoveryError: '"draft.wm" is in use by another app.'}, entry('b')], active: 'b'}),
    openPath: async () => opened('b'), openDraft: async id => { if (locked) throw Error('"draft.wm" is in use by another app.'); return {id, path: null, text: 'Never saved', assets: {}, meta: {}, dirty: false}; }});
  await h.notes.startup();
  assert.match(h.status(), /recovery copy of an unsaved Notepad is in use/);
  await h.notes.flush();
  assert.deepEqual(Array.from(h.lists.at(-1)), ['draft', 'b']);
  assert.deepEqual(h.saved.map(doc => doc.id), ['b'], 'the copy that was not read is not written over');
  locked = false;
  assert.ok(await until(() => h.c.tabs[0].doc.text === 'Never saved'));
});

test('a saved list of tabs that cannot be read is not written over and is read again', async t => {
  let calls = 0;
  const h = fixture(t, {recover: async () => { if (++calls < 3) throw Error('"session.json" is in use by another app.'); return {tabs: [entry('a'), entry('b')], active: 'b'}; }, openPath: async file => opened(file.slice(7, -3))});
  await h.notes.startup();
  assert.match(h.status(), /Draft recovery failed/);
  await h.notes.flush();
  assert.deepEqual(h.lists, [], 'the list on disk stays');
  assert.ok(await until(() => h.c.tabs.length === 2));
  await h.notes.flush();
  assert.deepEqual(Array.from(h.lists.at(-1)), ['a', 'b']);
});

test('a protected note keeps its tab and is opened when it is shown', async t => {
  const asked = [];
  const h = fixture(t, {recover: async () => ({tabs: [{id: 'a', path: '/notes/a.nm', visual: true, sealed: true, recoveryPending: true, recoveryError: '"a" is password protected. Open its file.'}, entry('b')], active: 'b'}),
    openPath: async file => { if (file.endsWith('/a.nm')) { asked.push(file); if (asked.length === 1) throw Error('"a.nm" is locked.'); } return opened(file.slice(7, -3)); }});
  await h.notes.startup();
  await h.notes.flush();
  assert.deepEqual(Array.from(h.lists.at(-1)), ['a', 'b']);
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.deepEqual(asked, [], 'no password is asked by starting the app');
  const [a] = h.c.tabs;
  assert.match(a.unavailable.message, /password protected/);
  h.c.activateTab(a);
  assert.ok(await until(() => asked.length === 1));
  await new Promise(resolve => setTimeout(resolve, 300));
  assert.equal(asked.length, 1, 'a cancelled password is not asked again by itself');
  h.c.activateTab(h.c.tabs[1]); h.c.activateTab(a);
  assert.ok(await until(() => a.doc.text === 'File a'));
});

test('a protected note that was the shown one says so and waits', async t => {
  let asked = 0;
  const h = fixture(t, {recover: async () => ({tabs: [{id: 'a', path: '/notes/a.nm', visual: true, sealed: true}], active: 'a'}), openPath: async () => { asked++; return opened('a'); }});
  await h.notes.startup();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(asked, 0);
  assert.equal(h.notice().children[0].textContent, 'This Notepad is password protected.');
  assert.equal(h.notice().children[1].textContent, 'Open…');
  await h.notice().children[1].onclick();
  assert.equal(h.c.tabs[0].doc.text, 'File a');
  assert.equal(h.notice().style.display, 'none');
});

test('Save As over the note\'s own file, readable again by then, opens that file with its pictures', async t => {
  let there = false; const dispatched = [];
  const h = fixture(t, {recover: async () => ({tabs: [entry('a', {unloadedAssets: ['assets/p.png']})], active: 'a'}), openPath: async () => { if (!there) throw Error('"a.nm" is no longer there.'); return opened('a'); }});
  await h.notes.startup();
  const [a] = h.c.tabs;
  h.c.CustomEvent = class { constructor(type) { dispatched.push(type); } };
  h.c.window.notemind.save = async doc => { there = true; return {...doc, revision: 'r2', recoverySaved: true}; };   // the file stays as it is: main still names the pictures the window never got
  assert.equal(await h.notes.saveTab(a, true), true);
  assert.equal(a.unavailable, null);
  assert.equal(a.doc.text, 'File a');
  assert.deepEqual(Object.keys(a.doc.assets), ['assets/p.png']);
  assert.equal(a.doc.unloadedAssets, undefined, 'so a picture deleted from now on leaves the file');
  assert.equal(h.status(), 'Saved');
});

test('Save As to another file makes the tab an ordinary one, without the pictures that could not be read', async t => {
  const h = fixture(t, {recover: async () => ({tabs: [entry('a', {unloadedAssets: ['assets/p.png']})], active: 'a'}), openPath: async () => { throw Error('"a.nm" is no longer there.'); }});
  await h.notes.startup();
  const [a] = h.c.tabs;
  h.c.CustomEvent = class {};
  h.c.window.notemind.save = async ({unloadedAssets, ...doc}) => ({...doc, path: '/notes/b.nm', revision: 'r1', recoverySaved: true, saveWarnings: ['1 picture or attachment is only in "a.nm", which could not be read']});
  assert.equal(await h.notes.saveTab(a, true), true);
  assert.equal(a.unavailable, null);
  assert.equal(a.doc.path, '/notes/b.nm');
  assert.equal(a.doc.unloadedAssets, undefined);
  assert.match(h.status(), /^Saved · 1 picture/);
});

test('a note begun while the saved list of tabs cannot be read joins that list as soon as it can', async t => {
  let locked = true;
  const h = fixture(t, {recover: async () => { if (locked) throw Error('"session.json" is in use by another app.'); return {tabs: [entry('a'), entry('b')], active: 'b'}; }, openPath: async file => opened(file.slice(7, -3))});
  h.c.document.hasFocus = () => true;   // the person writes, so the tabs are not restored in the middle of it
  await h.notes.startup();
  const mine = h.c.activeTab; h.c.source.value = 'New words'; h.c.dirty = mine.dirty = true; mine.placeholder = false;
  await h.notes.flush();
  assert.deepEqual(h.lists, [], 'unreadable: the list on disk stays');
  locked = false;
  await h.notes.flush();
  assert.deepEqual(Array.from(h.lists.at(-1)), ['a', 'b', 'initial'], 'the next start has all of them');
  assert.equal(h.c.tabs.length, 1);
  h.c.tabs.length = 0; h.c.activeTab = null; h.c.addTab({id: 'other', path: null, text: 'Other words', assets: {}, dirty: true});
  await h.notes.flush();
  assert.deepEqual(Array.from(h.lists.at(-1)), ['a', 'b', 'other'], 'a note closed since then has left the list');
});

test('tabs restored late do not open a note twice that is open already', async t => {
  let locked = true;
  const h = fixture(t, {recover: async () => { if (locked) throw Error('"session.json" is in use by another app.'); return {tabs: [entry('a'), {id: 'initial', path: null, text: 'New words', assets: {}, meta: {}, dirty: true}], active: 'initial'}; }, openPath: async file => opened(file.slice(7, -3))});
  let focused = true; h.c.document.hasFocus = () => focused;
  await h.notes.startup();
  const mine = h.c.activeTab; h.c.source.value = 'New words, and more'; h.c.dirty = mine.dirty = true; mine.placeholder = false;
  locked = false; await h.notes.flush(); focused = false;
  assert.ok(await until(() => h.c.tabs.some(tab => tab.doc.id === 'a')));
  assert.deepEqual(h.c.tabs.map(tab => tab.doc.id).sort(), ['a', 'initial']);
  assert.equal(mine.doc.text, 'New words, and more');
});

test('tabs that cannot be shown at a start are named, and are said to come back at the next one', async t => {
  const space = 'There is not enough free disk space to copy this asset. Free some disk space and try again.';
  const h = fixture(t, {recover: async () => ({tabs: [{...entry('one'), dirty: true}, {id: 'draft', path: null, recoveryError: space}, {id: 'lost', path: null, recoveryError: 'gone'}, entry('good')], active: 'good'}),
    openPath: async file => opened(/(\w+)\.nm$/.exec(file)[1]), openDraft: async id => { throw Error(id === 'lost' ? '"lost.wm" is no longer there.' : space); }});
  const add = h.c.addTab; h.c.addTab = next => { if (next.id === 'one') throw Error(space); return add(next); };
  await h.notes.startup();
  assert.equal(h.status(), 'Not shown now: "one.nm", an unsaved Notepad. They are kept and come back at the next start. ' + space + ' · Some Notepads could not be restored: "lost.wm" is no longer there.');
  assert.deepEqual([...h.c.tabs].map(tab => tab.doc.id), ['good']);
});
test('a tab whose file cannot be read for want of space is named in the status line', async t => {
  const h = fixture(t, {recover: async () => ({tabs: [entry('a')], active: 'a'}), openPath: async () => { throw Error('There is not enough free disk space.'); }});
  await h.notes.startup();
  assert.equal(h.status(), 'Some Notepads could not be opened: "a.nm": There is not enough free disk space.');
});
