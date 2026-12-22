// The picture under a drawing (the photo it was drawn on) stays in the note as long as the drawing does: Save As over the note's own
// file and Clean Up Unused Images took it out. It still goes with its drawing.
const {test} = require('node:test'), assert = require('node:assert/strict'), native = require('node:fs'), fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const graphics = require('../src/shared/graphics-pane.js'), nmdoc = require('../src/archive/nm-document.cjs'), zip = require('../src/archive/nm-zip.cjs'), Document = require('../src/document/document-renderer.cjs'), {NmSessions} = require('../src/archive/nm-session.cjs');
const LISTED = {adopt: async ({bytes, describe}) => bytes > 0 ? describe() : ''};
const b64 = value => Buffer.from(value).toString('base64');
const picture = fill => b64(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(40, fill)]));
const sheet = fill => b64(graphics.encode({name: 'Drawing', aspect: 1.5, paper: {kind: 'ruled', spacing: 'medium', colour: 'white'}, backdrop: 'data:image/png;base64,' + picture(fill), strokes: [{colorHex: '#FfAa00', width: 3, points: [{x: .1, y: .2}, {x: .3, y: .4}]}]}));
const drawn = (doc, name, fill) => ({...doc, text: doc.text + '\n![D](' + name + ')\n', meta: {...doc.meta, graphicsPanes: {...doc.meta?.graphicsPanes, [name]: {version: 1}}}, assets: {...doc.assets, [name]: b64('<svg/>'), [name + '.json']: sheet(fill)}});
const PLAIN = {id: 'trip', text: '# Trip\n\n![P](assets/p.png)\n', meta: {}, assets: {'assets/p.png': picture(3)}};
const photos = async file => { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name).filter(name => name.includes('backdrop-')); } finally { await archive.close(); } };
const under = async (file, name) => { const read = await nmdoc.read(file, {assets: 'inline'}), kept = read.assets[name + '.json']; return kept ? graphics.decode(Buffer.from(kept, 'base64')).backdrop : 'no drawing'; };
const photo = fill => 'data:image/png;base64,' + picture(fill);

async function setup(t, doc) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-backdrop-')), file = path.join(dir, 'Trip.nm'), sessions = new NmSessions({workRoot: path.join(dir, 'open')});
  t.after(async () => { await sessions.closeAll().catch(() => {}); await fs.rm(dir, {recursive: true, force: true}); });
  const write = (target, value) => nmdoc.write(value, target, {workRoot: path.join(dir, 'seed')});
  await write(file, doc);
  return {dir, file, sessions, write};
}
// The window's own handler of Clean Up Unused Images; `answer` says how many files it asked about.
function clean(doc) {
  const source = native.readFileSync('src/renderer/renderer.js', 'utf8'), start = source.indexOf("window.addEventListener('notemind-command',e=>{if(e.detail==='moveTabLeft')"); let listener, asked = 0;
  vm.runInNewContext(source.slice(start, source.indexOf('\n', start)), {doc, activeTab: {}, currentText: () => doc.text, confirm: text => { asked = Number(/\d+/.exec(text)[0]); return true; }, markDirty() {}, moveTab() {}, NoteMindDocument: Document, window: {addEventListener: (_, run) => { listener = run; }, NoteMindPruneReplacedAssets: require('../src/shared/prune-replaced-assets.js')}, $: () => ({})});
  listener({detail: 'cleanAssets'});
  return asked;
}

test('Save As over the note itself keeps the photo under a drawing made since the note was opened', async t => {
  const {file, sessions} = await setup(t, PLAIN), {doc} = await sessions.openDocument(file, LISTED), next = drawn(doc, 'assets/d.svg', 9);
  await sessions.save(next, file, {pack: true});
  assert.equal(await under(file, 'assets/d.svg'), photo(9));
  await sessions.save({...next, text: next.text + '\nMore.\n'}, file, {pack: true, replaceAll: true});
  await sessions.closeAll();
  assert.equal(await under(file, 'assets/d.svg'), photo(9));
  assert.match((await nmdoc.read(file)).text, /More/);
});

test('Clean Up Unused Images leaves the photo under a drawing alone', async t => {
  const {file, sessions} = await setup(t, drawn(PLAIN, 'assets/d.svg', 9)), {doc} = await sessions.openDocument(file, LISTED), next = {...doc, assets: {...doc.assets, 'assets/old.png': picture(5)}};
  assert.ok(Object.keys(next.assets).some(name => name.startsWith('assets/backdrop-')), 'the window lists it like any picture');
  assert.equal(clean(next), 1);
  assert.equal(Object.hasOwn(next.assets, 'assets/old.png'), false);
  await sessions.save(next, file, {pack: true});
  await sessions.closeAll();
  assert.equal(await under(file, 'assets/d.svg'), photo(9));
});

test('whatever a window leaves out, a drawing that stays keeps its photo and a drawing that goes takes it along', async t => {
  const {file, sessions} = await setup(t, drawn(drawn(PLAIN, 'assets/d.svg', 9), 'assets/e.svg', 8)), {doc} = await sessions.openDocument(file, LISTED);
  const without = names => Object.fromEntries(Object.entries(doc.assets).filter(([name]) => !names.some(part => name.includes(part))));
  await sessions.save({...doc, assets: without(['backdrop-'])}, file, {pack: true});
  assert.equal((await photos(file)).length, 2);
  await sessions.save({...doc, text: doc.text.replace('\n![D](assets/e.svg)\n', ''), meta: {graphicsPanes: {'assets/d.svg': doc.meta.graphicsPanes['assets/d.svg']}}, assets: without(['backdrop-', 'e.svg'])}, file, {pack: true, replaceAll: true});
  await sessions.closeAll();
  assert.equal(await under(file, 'assets/d.svg'), photo(9));
  assert.equal((await photos(file)).length, 1);
});

test('with its last drawing gone, the photo is an unused image', async t => {
  const {file, sessions} = await setup(t, drawn(PLAIN, 'assets/d.svg', 9)), {doc} = await sessions.openDocument(file, LISTED), next = {...doc, text: PLAIN.text, assets: {...doc.assets}};
  assert.equal(clean(next), 3, 'the drawing, its ink and its photo');
  await sessions.save(next, file, {pack: true});
  await sessions.closeAll();
  assert.deepEqual(await photos(file), []);
  assert.equal((await nmdoc.read(file, {assets: 'inline'})).assets['assets/p.png'], picture(3));
});

test('Save As into new files, one after the other, keeps one copy of the photo under a drawing', async t => {
  const {dir, file, sessions} = await setup(t, drawn(PLAIN, 'assets/d.svg', 9));
  let from = file;
  for (const name of ['Two.nm', 'Three.nm', 'Four.nm']) {
    const {doc} = await sessions.openDocument(from, LISTED), to = path.join(dir, name);
    assert.ok(Object.keys(doc.assets).some(asset => asset.startsWith('assets/backdrop-')));
    await sessions.save({...doc, text: doc.text + '\nMore.\n'}, to, {pack: true});
    await sessions.save({...doc, text: doc.text + '\nAnd more.\n'}, to, {pack: true});
    await sessions.closeAll();
    assert.equal((await photos(to)).length, 1, name);
    assert.equal(await under(to, 'assets/d.svg'), photo(9));
    from = to;
  }
});

test('the photo stays a picture of its own where the text shows it too', async t => {
  const {dir, file, sessions} = await setup(t, drawn(PLAIN, 'assets/d.svg', 9)), {doc} = await sessions.openDocument(file, LISTED), to = path.join(dir, 'Two.nm');
  const name = Object.keys(doc.assets).find(asset => asset.startsWith('assets/backdrop-'));
  await sessions.save({...doc, text: doc.text + '\n![Photo](' + name + ')\n'}, to, {pack: true});
  await sessions.closeAll();
  const read = await nmdoc.read(to, {assets: 'inline'}), shown = /!\[Photo\]\(([^)]+)\)/.exec(read.text)[1];
  assert.equal(read.assets[shown], picture(9));
  assert.equal(await under(to, 'assets/d.svg'), photo(9));
});
