// A note whose file could not be opened comes from its recovery copy, which has no pictures: saving it must never take out of the file
// what the window never loaded. What the person removed still goes, and a drawing keeps its strokes and its backdrop.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const format = require('../src/archive/notepad-format.cjs'), graphics = require('../src/shared/graphics-pane.js'), nmdoc = require('../src/archive/nm-document.cjs'), zip = require('../src/archive/nm-zip.cjs');
const lazyAssets = require('../src/archive/lazy-assets.cjs');
const {NmSessions} = require('../src/archive/nm-session.cjs'), {NotesStore} = require('../src/main/notes-store.cjs');

// As the app opens a note: pictures and attachments are listed and read from the file when something needs them.
const LISTED = {adopt: async ({bytes, describe}) => bytes > 0 ? describe() : ''};
const b64 = value => Buffer.from(value).toString('base64');
const picture = fill => b64(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40, fill)]));
const drawing = backdrop => ({name: 'Drawing', aspect: 1.5, paper: {kind: 'ruled', spacing: 'medium', colour: 'white'}, backdrop: backdrop ? 'data:image/png;base64,' + picture(9) : null,
  strokes: [{colorHex: '#FfAa00', width: 3, points: [{x: .1, y: .2}, {x: .3, y: .4}]}]});
const entries = async file => { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name).sort(); } finally { await archive.close(); } };

// A note with two pictures, an attachment and a drawing; the session, the library and the recovery copies in one temporary folder.
async function setup(t, {backdrop = false} = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'notemind-unloaded-')), file = path.join(dir, 'Trip.nm'), managers = [];
  t.after(async () => { for (const sessions of managers) await sessions.closeAll().catch(() => {}); await fsp.rm(dir, {recursive: true, force: true}); });
  const assets = {'assets/p.png': picture(3), 'assets/q.png': picture(4), 'assets/s.txt': b64('spec'), 'assets/d.svg': b64('<svg/>'), 'assets/d.svg.json': b64(graphics.encode(drawing(backdrop)))};
  await nmdoc.write({id: 'trip-1', text: '# Trip\n\n![P](assets/p.png)\n\n![Q](assets/q.png)\n\n[Spec](assets/s.txt)\n\n![D](assets/d.svg)\n', meta: {graphicsPanes: {'assets/d.svg': {version: 1}}}, assets}, file, {workRoot: path.join(dir, 'seed')});
  const store = new NotesStore(path.join(dir, 'library'), path.join(dir, 'recovery'));
  const window = () => { const sessions = new NmSessions({workRoot: path.join(dir, 'open-' + managers.length)}); managers.push(sessions); return sessions; };
  // What a window keeps of the note when it closes unchanged.
  const keep = async () => {
    const sessions = window(), {doc, revision} = await sessions.openDocument(file, LISTED);
    for (const [name, value] of Object.entries(doc.assets)) assert.equal(lazyAssets.isLazy(value), !name.endsWith('.json'), name);
    const registered = await store.register({...doc, path: file, revision});
    await store.draft({...registered, path: file, revision, dirty: false, visual: true});
    await sessions.closeAll();
    return registered.id;
  };
  return {dir, file, store, window, keep};
}

test('text typed into a recovery copy leaves every picture, attachment and drawing in the file', async t => {
  const {file, store, window, keep} = await setup(t), before = await entries(file), draft = await store.loadDraft(await keep());
  assert.deepEqual(Object.keys(draft.assets), ['assets/d.svg.json'], 'the recovery copy has only the ink');
  assert.deepEqual([...draft.unloadedAssets].sort(), ['assets/d.svg', 'assets/p.png', 'assets/q.png', 'assets/s.txt'], 'and says what it leaves out');
  const sessions = window();
  // The person also took one picture out of the text: it stays in the file, because nobody saw it go.
  await sessions.save({...draft, text: draft.text.replace('![Q](assets/q.png)\n\n', '') + '\nMore words.\n'}, file, {pack: true});
  await sessions.closeAll();
  const after = await nmdoc.read(file, {assets: 'inline'});
  assert.match(after.text, /More words/);
  assert.equal(after.assets['assets/p.png'], picture(3));
  assert.equal(after.assets['assets/q.png'], picture(4));
  assert.equal(after.assets['assets/s.txt'], b64('spec'));
  assert.equal(graphics.decode(Buffer.from(after.assets['assets/d.svg.json'], 'base64')).strokes.length, 1);
  assert.equal((await entries(file)).length, before.length);
});

test('a recovery copy written by an earlier version, which does not say what it leaves out, is just as safe', async t => {
  const {dir, file, store, window, keep} = await setup(t), before = await entries(file), id = await keep(), draft = await store.loadDraft(id);
  const older = {...draft}; delete older.unloadedAssets;
  const sessions = window();
  await sessions.save({...older, text: older.text + '\nMore words.\n'}, file, {pack: true});
  await sessions.closeAll();
  assert.deepEqual(await entries(file), before, 'what the text still shows stays');
  // The library lists the note's pictures, so such a copy is known to be incomplete when it is read.
  const copy = path.join(dir, 'recovery', id), state = JSON.parse(fs.readFileSync(copy + '.json', 'utf8')); delete state.unloadedAssets;
  fs.writeFileSync(copy + '.wm', format.encode(older, {extra: {'recovery.json': state}})); fs.writeFileSync(copy + '.json', JSON.stringify(state));
  assert.deepEqual([...(await store.loadDraft(id)).unloadedAssets].sort(), ['assets/d.svg', 'assets/p.png', 'assets/q.png', 'assets/s.txt']);
});

test('a picture and an attachment the person removed go from the file', async t => {
  const {file, window} = await setup(t), sessions = window(), {doc} = await sessions.openDocument(file);
  const assets = {...doc.assets}, meta = structuredClone(doc.meta); delete assets['assets/p.png']; delete assets['assets/s.txt']; delete meta.attachments?.['assets/s.txt'];
  await sessions.save({...doc, meta, text: doc.text.replace('![P](assets/p.png)\n\n', '').replace('[Spec](assets/s.txt)\n\n', ''), assets}, file, {pack: true});
  await sessions.closeAll();
  const names = await entries(file);
  assert.ok(!names.includes('img/p.png') && !names.includes('assets/s.txt'), names.join());
  assert.ok(names.includes('img/q.png') && names.includes('img/d.svg'), names.join());
});

test('an opened note is never marked as incomplete', async t => {
  const {file, store, keep, window} = await setup(t); await keep();
  const {doc} = await window().openDocument(file), draft = await store.draft({...doc, path: file, dirty: true});
  assert.equal(Object.hasOwn(draft, 'unloadedAssets'), false);
  assert.equal(Object.hasOwn(await store.loadDraft(draft.id), 'unloadedAssets'), false);
});

test('Save As over the note itself keeps the strokes of its drawing; over another file it replaces that file', async t => {
  const {dir, file, window} = await setup(t), before = await entries(file), sessions = window(), {doc} = await sessions.openDocument(file);
  await sessions.save({...doc, text: doc.text + '\nSaved as itself.\n'}, file, {pack: true, replaceAll: true});
  assert.deepEqual(await entries(file), before);
  assert.equal(graphics.decode(Buffer.from((await nmdoc.read(file, {assets: 'inline'})).assets['assets/d.svg.json'], 'base64')).strokes.length, 1);
  const other = path.join(dir, 'Other.nm');
  await nmdoc.write({id: 'other', text: '# Other\n\n![P](assets/p.png)\n\n![Old](assets/old.png)\n', meta: {}, assets: {'assets/p.png': picture(7), 'assets/old.png': picture(8)}}, other, {workRoot: path.join(dir, 'seed')});
  await sessions.save({id: 'new', text: '# New\n\n![P](assets/p.png)\n', meta: {}, assets: {}}, other, {pack: true, replaceAll: true});
  await sessions.closeAll();
  assert.deepEqual(await entries(other), ['document.md', 'manifest.json'], 'nothing of the replaced file is mixed into the new note');
});

test('the picture under a drawing stays under it when only the text changes', async t => {
  const {file, window} = await setup(t, {backdrop: true}), before = await entries(file), sessions = window(), {doc} = await sessions.openDocument(file);
  await sessions.save({...doc, text: doc.text + '\nMore words.\n'}, file, {pack: true});
  await sessions.closeAll();
  assert.deepEqual(await entries(file), before);
  const sheet = graphics.decode(Buffer.from((await nmdoc.read(file, {assets: 'inline'})).assets['assets/d.svg.json'], 'base64'));
  assert.equal(sheet.backdrop, 'data:image/png;base64,' + picture(9));
});

test('a drawing whose picture an earlier version moved to assets/ shows it again', async t => {
  const {file} = await setup(t, {backdrop: true}), archive = await zip.openArchive(file), parts = [], directory = [];
  let at = 0, moved = 0;
  try {
    for (const {name} of archive.entries) {
      const next = name.replace(/^img\/backdrop-/, 'assets/backdrop-'), entry = zip.encodeEntry(next, await zip.readEntry(archive, archive.byName.get(name)));
      if (next !== name) moved++;
      parts.push(...entry.parts); directory.push({name: next, method: entry.method, crc: entry.crc, csize: entry.csize, size: entry.size, offset: at}); at += entry.length;
    }
  } finally { await archive.close(); }
  const end = zip.encodeDirectory(directory);
  fs.writeFileSync(file, Buffer.concat([...parts, ...end.parts, zip.encodeEocd(directory.length, end.size, at)]));
  assert.equal(moved, 1);
  const read = await nmdoc.read(file, {assets: 'inline'});
  assert.deepEqual(read.problems, []);
  assert.equal(graphics.decode(Buffer.from(read.assets['assets/d.svg.json'], 'base64')).backdrop, 'data:image/png;base64,' + picture(9));
});

test('the recovery copy of a Markdown file holds its pictures, so nothing is said to be missing from it', async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'notemind-unloaded-md-')), file = path.join(dir, 'M.md'), text = '# M\n\nWords.\n\n![A](a.png)\n\n![B](b.png)\n';
  t.after(() => fsp.rm(dir, {recursive: true, force: true}));
  await fsp.writeFile(path.join(dir, 'a.png'), Buffer.from(picture(3), 'base64')); await fsp.writeFile(path.join(dir, 'b.png'), Buffer.from(picture(4), 'base64')); await fsp.writeFile(file, text);
  const store = new NotesStore(path.join(dir, 'library'), path.join(dir, 'recovery')), opened = await store.register(await require('../src/archive/markdown-files.cjs').readMode(file, text));
  await store.draft({...opened, dirty: false, visual: true});
  const kept = await store.loadDraft(opened.id);
  assert.deepEqual(Object.values(kept.assets).sort(), [picture(3), picture(4)].sort());
  assert.equal(kept.unloadedAssets, undefined);
});
