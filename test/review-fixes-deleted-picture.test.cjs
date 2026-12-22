// A picture deleted from a note leaves the note's file at the next save, also when an autosave had just written it into the working folder.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), {randomBytes} = require('node:crypto');
const nmdoc = require('../src/archive/nm-document.cjs'), zip = require('../src/archive/nm-zip.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
const P = randomBytes(5000).toString('base64'), Q = randomBytes(6000).toString('base64'), N = randomBytes(4000).toString('base64');
const text = (...names) => '# Trip\n\nWords.\n' + names.map(name => '\n![' + name + '](assets/' + name + '.png)\n').join('');
const pictures = async file => { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name).filter(name => /^(img|assets)\//.test(name)).sort(); } finally { await archive.close(); } };

async function setup(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-deleted-')), file = path.join(dir, 'Trip.nm'), sessions = new NmSessions({workRoot: path.join(dir, 'open')});
  t.after(async () => { await sessions.closeAll().catch(() => {}); await fs.rm(dir, {recursive: true, force: true}); });
  await nmdoc.write({id: 'trip', text: text('p', 'q'), meta: {}, assets: {'assets/p.png': P, 'assets/q.png': Q}}, file, {workRoot: path.join(dir, 'seed')});
  const {doc} = await sessions.openDocument(file, {adopt: async ({bytes, describe}) => bytes > 0 ? describe() : ''});
  return {file, sessions, doc};
}

test('typing, an autosave, deleting a picture and Save takes it out of the file', async t => {
  const {file, sessions, doc} = await setup(t);
  // An autosave hands over the pictures' bytes, not the list the note was opened with.
  await sessions.save({...doc, text: text('p', 'q') + '\nTyped.\n', assets: {'assets/p.png': P, 'assets/q.png': Q}}, file, {pack: false});
  await sessions.save({...doc, text: text('q') + '\nTyped.\n', assets: {'assets/q.png': Q}}, file, {pack: true});
  assert.deepEqual(await pictures(file), ['img/q.png']);
  // Undo: the window still has the picture.
  await sessions.save({...doc, text: text('p', 'q') + '\nTyped.\n', assets: {'assets/p.png': P, 'assets/q.png': Q}}, file, {pack: true});
  assert.deepEqual(await pictures(file), ['img/p.png', 'img/q.png']);
  await sessions.closeAll();
  assert.deepEqual((await nmdoc.read(file, {assets: 'inline'})).assets, {'assets/p.png': P, 'assets/q.png': Q});
});

test('a picture added and deleted again before the file is written never gets into it', async t => {
  const {file, sessions, doc} = await setup(t);
  await sessions.save({...doc, text: text('p', 'q', 'n'), assets: {...doc.assets, 'assets/n.png': N}}, file, {pack: false});
  await sessions.save(doc, file, {pack: false});
  await sessions.closeAll();
  assert.deepEqual(await pictures(file), ['img/p.png', 'img/q.png']);
});
