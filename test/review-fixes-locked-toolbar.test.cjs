// The cover over a locked Notepad (protect.js): when it goes, the toolbar comes back only for a Notepad that can be changed.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');

function lockCover() {
  const node = () => ({style: {}, hidden: false, classList: {toggle() {}}, setAttribute() {}, append() {}, addEventListener() {}, focus() {}, getBoundingClientRect: () => ({left: 0, top: 0, width: 0, height: 0})});
  const elements = {toolbar: node(), pane: node(), output: node(), status: node()}, editor = node();
  const c = {tabs: [], activeTab: null, visual: true, rich: {...node(), parentElement: editor}, source: node(), $: id => elements[id] || node(), setTimeout: () => 0, ResizeObserver: class { observe() {} }, NoteMindNames: {name: doc => doc.path}, document: {createElement: node, body: node(), hasFocus: () => false, addEventListener() {}}, addEventListener() {},
    notemind: {platform: 'win32', protection: {onLock(fn) { c.lock = fn; }, onLocked() {}, locked: async () => {}, onBlur() {}, leave: async () => {}, verify: async () => false}}};
  c.window = c;
  vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/protect.js'), 'utf8'), c);
  return {c, elements, editor, show: tab => { c.activeTab = tab; if (!c.tabs.includes(tab)) c.tabs.push(tab); c.NoteMindProtect.activated(); }};
}

test('going from a locked Notepad to one that could not be opened leaves the toolbar off', () => {
  const {elements, editor, show} = lockCover(), secret = {doc: {path: '/n/Secret.nm', sealed: true}}, plain = {doc: {path: '/n/Plain.nm'}}, away = {doc: {path: '/n/Away.nm'}, unavailable: {message: 'in use'}};
  show(secret); show(plain); show(secret);
  assert.deepEqual([elements.toolbar.inert, editor.inert], [true, true], 'covered');
  show(away);
  assert.equal(elements.toolbar.inert, true);
  assert.deepEqual([editor.inert, elements.pane.inert, elements.output.inert], [false, false, false], 'its text can be read');
  show(secret); show(plain);
  assert.deepEqual([elements.toolbar.inert, editor.inert], [false, false]);
});

test('a locked tab whose file lost its password outside NoteMind is shown again by Unlock, and only when that says so', async () => {
  const {c, editor, show} = lockCover(), secret = {doc: {path: '/n/Secret.nm', sealed: true}}, asked = [];
  let answer = false; c.notemind.protection.verify = async file => { asked.push(file); return answer; };
  show(secret); show({doc: {path: '/n/Plain.nm'}}); show(secret); assert.equal(editor.inert, true, 'covered');
  secret.doc.sealed = false; // the library saw the file without a password (notes-core.js adoptDraft)
  assert.equal(await c.NoteMindProtect.unlock(), false); assert.equal(editor.inert, true, 'the password window was closed');
  answer = true; assert.equal(await c.NoteMindProtect.unlock(), true);
  assert.deepEqual([editor.inert, c.NoteMindProtect.isLocked(secret), asked], [false, false, ['/n/Secret.nm', '/n/Secret.nm']]);
});

test('at the end of the eight hours a tab that could not be saved stays, covered, and the others close', async () => {
  const {c, editor, show} = lockCover(), saved = {id: 1, dirty: true, doc: {path: '/n/Saved.nm', sealed: true}}, kept = {id: 2, dirty: true, doc: {path: '/n/Kept.nm', sealed: true}};
  c.NoteMindNames.setProject = () => {}; c.document.querySelectorAll = () => []; c.dispatchEvent = () => {}; c.CustomEvent = c.Event = class {}; c.updateTitle = () => {};
  c.removeTrashedTabs = gone => { c.tabs = c.tabs.filter(tab => !gone.includes(tab)); };
  c.NoteMindNotes = {session: async () => {}, saveSealed: async tab => { if (tab === kept) throw Error('locked'); tab.dirty = false; return true; }};
  show(saved); show(kept); await c.lock({id: 1, files: ['/n/Saved.nm', '/n/Kept.nm']});
  assert.deepEqual(c.tabs.map(tab => tab.id), [2]);
  assert.equal(c.NoteMindProtect.isLocked(kept), true); assert.equal(editor.inert, true);
});

test('at the end of the eight hours the text leaves the screen before anything is saved, and no save that may ask is used', async () => {
  const {c, editor, show} = lockCover(), first = {id: 1, dirty: true, doc: {path: '/n/First.nm', sealed: true}}, second = {id: 2, dirty: true, doc: {path: '/n/Second.nm', sealed: true}}, seen = [], asked = [];
  c.NoteMindNames.setProject = () => {}; c.document.querySelectorAll = () => []; c.dispatchEvent = () => {}; c.CustomEvent = c.Event = class {}; c.updateTitle = () => {};
  c.removeTrashedTabs = gone => { c.tabs = c.tabs.filter(tab => !gone.includes(tab)); };
  let answer; const waiting = new Promise(resolve => { answer = resolve; });
  // The file of the first got another password elsewhere: its save never ends while nobody is there.
  c.NoteMindNotes = {session: async () => {}, saveTab: async tab => { asked.push(tab.id); await waiting; },
    saveSealed: async tab => { seen.push([tab.id, editor.inert, c.NoteMindProtect.isLocked(first), c.NoteMindProtect.isLocked(second)]); if (tab === first) return false; tab.dirty = false; return true; }};
  show(second); show(first); assert.ok(!editor.inert, 'shown');
  const locked = c.lock({id: 1, files: ['/n/First.nm', '/n/Second.nm']});
  await new Promise(setImmediate);
  assert.equal(editor.inert, true, 'covered while the saves run'); assert.deepEqual(asked, [], 'nothing is asked at the lock');
  await locked; answer();
  assert.deepEqual(seen, [[2, true, true, true], [1, true, true, true]], 'every tab of the lock is covered before the first save');
  assert.deepEqual(c.tabs.map(tab => tab.id), [1]); assert.equal(c.NoteMindProtect.isLocked(first), true);
});
