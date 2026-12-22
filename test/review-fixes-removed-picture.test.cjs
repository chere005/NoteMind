// A picture that was deleted (or cut) and saved can come back by Undo or Paste: its bytes are kept until the note is closed. And when a
// picture really cannot be read any more, the words typed since still reach the recovery copy.
const {test} = require('node:test'), assert = require('node:assert/strict'), native = require('node:fs'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), vm = require('node:vm'), {randomUUID, randomBytes} = require('node:crypto'), {EventEmitter} = require('node:events');
const nmdoc = require('../src/archive/nm-document.cjs'), nmproject = require('../src/archive/nm-project.cjs'), zip = require('../src/archive/nm-zip.cjs'), seal = require('../src/archive/nm-seal.cjs'), lazyAssets = require('../src/archive/lazy-assets.cjs');
const {NmSessions} = require('../src/archive/nm-session.cjs'), {ProjectSessions} = require('../src/archive/nm-project-session.cjs'), {NotesStore} = require('../src/main/notes-store.cjs');
const LISTED = {adopt: async ({bytes, describe}) => bytes > 0 ? describe() : ''};
const P = randomBytes(5000), Q = randomBytes(6000);
const NOTE = {id: 'trip', text: '# Trip\n\nFirst words.\n\n![P](assets/p.png)\n\n![Q](assets/q.png)\n', meta: {}, assets: {'assets/p.png': P.toString('base64'), 'assets/q.png': Q.toString('base64')}};
const without = (doc, name) => { const assets = {...doc.assets}; delete assets[name]; return {...doc, assets, text: doc.text.replace(new RegExp('\\n!\\[\\w\\]\\(' + name + '\\)\\n'), '')}; };
const entries = async file => { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name).filter(name => !/(manifest|project)\.json$|document\.md$/.test(name)).sort(); } finally { await archive.close(); } };
const walk = async dir => (await fs.readdir(dir, {recursive: true, withFileTypes: true})).filter(item => item.isFile()).map(item => path.join(item.parentPath ?? item.path, item.name));

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-removed-')), file = path.join(dir, 'Trip.nm'), open = path.join(dir, 'open'), sessions = new NmSessions({workRoot: open});
  t.after(async () => { await sessions.closeAll().catch(() => {}); seal.forgetAll(); await fs.rm(dir, {recursive: true, force: true}); });
  return {dir, file, open, sessions, write: () => nmdoc.write(NOTE, file, {workRoot: path.join(dir, 'seed')})};
}

test('Undo after a deleted picture was saved brings the picture back, and the note goes on being saved', async t => {
  const {file, open, sessions, write} = await setup(t); await write();
  const {session, doc} = await sessions.openDocument(file, LISTED);
  await session.applyDocument(without(doc, 'assets/p.png'));
  await session.pack({reason: 'debounce'});   // the timer's pack, 30 s after the last change
  assert.deepEqual(await entries(file), ['img/q.png']);
  assert.ok((await lazyAssets.readAll(doc.assets['assets/p.png'])).equals(P), 'the window can show it again');
  const part = []; for await (const piece of lazyAssets.stream(doc.assets['assets/p.png'], {offset: 100, length: 50})) part.push(piece);
  assert.ok(Buffer.concat(part).equals(P.subarray(100, 150)));
  await sessions.save({...doc, text: doc.text + '\nTyped after Undo.\n'}, file, {pack: true});
  assert.deepEqual(await entries(file), ['img/p.png', 'img/q.png']);
  await sessions.closeAll();
  const read = await nmdoc.read(file, {assets: 'inline'});
  assert.match(read.text, /Typed after Undo/);
  assert.equal(read.assets['assets/p.png'], NOTE.assets['assets/p.png']);
  assert.deepEqual(await walk(open), [], 'nothing is left of the working copy');
});

test('a picture pasted twice still loads and saves when the first one is deleted', async t => {
  const {file, sessions, write} = await setup(t); await write();
  const {doc} = await sessions.openDocument(file, LISTED), p = doc.assets['assets/p.png'];
  const twice = {...doc, text: doc.text + '\n![A](assets/a.png)\n\n![B](assets/b.png)\n', assets: {...doc.assets, 'assets/a.png': p, 'assets/b.png': p}};
  await sessions.save(twice, file, {pack: true});
  const next = without(twice, 'assets/p.png');
  await sessions.save(next, file, {pack: true});
  assert.ok((await lazyAssets.readAll(next.assets['assets/a.png'])).equals(P));
});

test('the copy of a picture taken out of a protected note is encrypted too', async t => {
  const {file, open, sessions, write} = await setup(t);
  seal.cover(file, await seal.create('a password', {kdf: {logN: 10, r: 8, p: 1}})); await write();
  assert.ok(native.readFileSync(file).subarray(0, 8).equals(seal.MAGIC));
  const {doc} = await sessions.openDocument(file, LISTED);
  await sessions.save(without(doc, 'assets/p.png'), file, {pack: true});
  const kept = (await walk(open)).filter(name => name.includes('.kept'));
  assert.equal(kept.length, 1);
  assert.ok(native.readFileSync(kept[0]).subarray(0, 8).equals(seal.MAGIC));
  assert.equal(native.readFileSync(kept[0]).includes(P.subarray(0, 64)), false);
  assert.ok((await lazyAssets.readAll(doc.assets['assets/p.png'])).equals(P));
});

test('Undo works the same in a note of a project', async t => {
  const {dir, file, write} = await setup(t); await write();
  const container = path.join(dir, 'P.nmpr'); await nmproject.writeNew(container);
  const projects = new ProjectSessions({workRoot: path.join(dir, 'open-project'), tempDirectory: dir}), project = await projects.open(container);
  t.after(() => projects.closeAll().catch(() => {}));
  const {notes: [id]} = await project.importEntries([{path: file, groups: [], note: true}]), note = await project.openNote(id), doc = await note.document(LISTED);
  await note.applyDocument(without(doc, 'assets/p.png')); await note.pack();
  assert.deepEqual(await entries(container), ['notes/' + id + '/img/q.png']);
  await note.applyDocument({...doc, text: doc.text + '\nMore.\n'}); await note.pack();
  assert.deepEqual(await entries(container), ['notes/' + id + '/img/p.png', 'notes/' + id + '/img/q.png']);
  await projects.closeAll();
});

// The real path from a window to the library: document bridge, preload, asset sessions and references.
async function window(t, dir) {
  const codec = require('../src/archive/archive-codec.cjs'), {DocumentAssetSessions} = require('../src/document/document-asset-sessions.cjs'), bridge = require('../src/document/document-bridge.js'), uploads = require('../src/document/document-asset-upload.js');
  const files = require('../src/document/document-asset-source-files.cjs').createAssetSourceFiles({tempRoot: path.join(dir, 'sources'), availableBytes: async () => 8 * 1024 ** 3}), owner = Object.assign(new EventEmitter(), {isDestroyed: () => false, getOSProcessId: () => process.pid}), server = new DocumentAssetSessions({raw: codec, referenceFiles: files}), handlers = new Map(), calls = {}, exposed = {};
  require('../src/document/document-asset-ipc.cjs')({handle: (name, run) => handlers.set(name, run)}, server);
  handlers.set('document-call', ({sender}, packet) => server.run(sender, packet, async doc => calls[packet.operation](doc)));
  const invoke = async (channel, ...args) => structuredClone(await handlers.get(channel)({sender: owner}, ...args));
  vm.runInNewContext(native.readFileSync(require.resolve('../src/preload/preload.cjs'), 'utf8'), {require: () => ({contextBridge: {exposeInMainWorld: (name, value) => { exposed[name] = value; }}, ipcRenderer: {invoke}, webFrame: {}, webUtils: {}}), process: {platform: 'linux'}, setTimeout, clearTimeout, addEventListener() {}});
  const {documentCall, documentAssets} = exposed.notemind, client = bridge.create({uuid: randomUUID, references: require('../src/document/document-asset-reference.js'), lazyAssets: true, transfer: uploads.create(documentAssets, {uuid: randomUUID}), retain: ids => server.retain(owner, ids), invoke: async packet => structuredClone(await documentCall(structuredClone(packet)))});
  t.after(async () => { await server.dispose(); await files.dispose(); });
  return {client, calls, show: async doc => client.hydrate(await server.load(owner, () => doc))};
}

for (const [how, spoil] of [['is nowhere any more', async file => { const gone = new NmSessions({workRoot: file + '.other'}), {doc} = await gone.openDocument(file, LISTED); await gone.save(without(doc, 'assets/p.png'), file, {pack: true}); await gone.closeAll(); }], ['is in a file that is gone', file => fs.rm(file)]]) {
  test('words typed into a note reach its recovery copy although a picture ' + how, async t => {
    const {dir, file, sessions, write} = await setup(t); await write();
    const {doc} = await sessions.openDocument(file, LISTED), w = await window(t, dir), store = new NotesStore(path.join(dir, 'library'), path.join(dir, 'recovery')), shown = await w.show({...doc, path: file});
    await spoil(file);
    w.calls.draft = async value => { const kept = await store.draft(value); return {id: kept.id, recoveryId: kept.recoveryId}; };
    const {id} = await w.client.call('draft', {...shown, text: shown.text + '\nTyped later.\n', dirty: true, visual: true});
    const draft = await store.loadDraft(id);
    assert.match(draft.text, /Typed later/);
    assert.equal(draft.dirty, true);
    assert.ok(draft.unloadedAssets.includes('assets/p.png'), 'and it says what it leaves out');
    if (native.existsSync(file)) assert.deepEqual(draft.unloadedAssets, ['assets/p.png']);
    // Anything else still needs every picture, and says which one is missing.
    w.calls.save = async () => assert.fail('a file is never written without it');
    await assert.rejects(w.client.call('save', {...shown, dirty: true}), native.existsSync(file) ? /"p\.png" could not be read from "Trip\.nm"/ : /Trip\.nm/);
  });
}

// The clipboard of the window: what was copied or cut can be pasted into another Notepad after its own tab is closed.
function clipboard() {
  const {createWindow} = require('@mixmark-io/domino'), page = createWindow('<div id=r><p>Intro <img data-asset="assets/p.png" alt="P"></p></div>').document, holder = page.getElementById('r'), listeners = {}, ref = {ref: 'p'}, reads = [];
  const doc = {assets: {'assets/p.png': ref}, meta: {}}, sync = {copyAssets: (assets, names) => Object.fromEntries(names.map(name => [name, assets[name]])), isRef: value => typeof value === 'object', withAssetBytes: async (assets, name, options, run) => { reads.push(name); return run(P); }};
  const context = vm.createContext({console, crypto: {randomUUID}, setTimeout, clearTimeout, Node: {}, document: page, visual: true, doc, source: {addEventListener() {}}, rich: {contentEditable: 'true', contains: () => true, addEventListener: (type, run) => { listeners[type] = run; }}, $: () => ({}), NoteMindDocument: {toMarkdown: () => '![P](assets/p.png)', md: {normalizeLink: name => name}}, NoteMindGraphics: {bytesBase64: bytes => Buffer.from(bytes).toString('base64')},
    getSelection: () => ({rangeCount: 1, isCollapsed: false, getRangeAt: () => ({commonAncestorContainer: holder, cloneContents: () => { const part = page.createDocumentFragment(); for (const node of holder.childNodes) part.appendChild(node.cloneNode(true)); return part; }})})});
  context.window = Object.assign(context, {addEventListener() {}, notemind: {}, NoteMindDocumentSync: sync});
  vm.runInContext(native.readFileSync(require.resolve('../src/renderer/notes-clipboard.js'), 'utf8'), context);
  const fire = type => listeners[type]({defaultPrevented: false, preventDefault() {}, clipboardData: {setData() {}}});
  return {fire, ref, reads, held: () => context.NoteMindClipboard.held()};
}

test('a copied picture is held for a paste after its note is closed', () => {
  const c = clipboard(); c.fire('copy');
  assert.equal(c.held().length, 1);
  assert.equal(c.held()[0]['assets/p.png'], c.ref);
  assert.deepEqual(c.reads, []);
  const renderer = native.readFileSync(require.resolve('../src/renderer/renderer.js'), 'utf8'), seen = [], notes = {'assets/n.png': 'x'};
  vm.runInNewContext(renderer.match(/^window\.NoteMindDocumentSync\?\.setCurrentAssetProvider.*$/m)[0], {tabs: [{doc: {assets: notes}}], window: {NoteMindDocumentSync: {setCurrentAssetProvider: provider => seen.push(...provider())}, NoteMindClipboard: {held: c.held}}});
  assert.equal(seen.length, 2); assert.equal(seen[0], notes); assert.equal(seen[1], c.held()[0]);
});

test('a cut picture takes its bytes along, since saving its note removes them from the file', async () => {
  const c = clipboard(); c.fire('cut');
  await new Promise(setImmediate);
  assert.deepEqual(c.reads, ['assets/p.png']);
  assert.equal(c.held()[0]['assets/p.png'], P.toString('base64'));
});
