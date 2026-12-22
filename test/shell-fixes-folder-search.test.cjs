// Sidebar search in a folder: files are found by name, notes and text files by their words, and never by the code inside a PDF or picture.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vm = require('node:vm');
const nmdoc = require('../src/archive/nm-document.cjs');
const main = fs.readFileSync(require.resolve('../src/main/main.cjs'), 'utf8'), start = main.indexOf("ipcMain.handle('search-folder'"), end = main.indexOf('\nconst withSheetForeground', start);

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-search-')), inside = path.join(dir, 'Papers'), locked = new Set();
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  fs.mkdirSync(inside);
  fs.writeFileSync(path.join(inside, 'Lease.pdf'), '%PDF-1.7\n1 0 obj << /Type /Page /Parent 2 0 R /Font 3 0 R >> endobj\n');
  fs.writeFileSync(path.join(dir, 'Beach photo.png'), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('IHDR')]));
  fs.writeFileSync(path.join(dir, 'Plan.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');
  fs.writeFileSync(path.join(dir, 'Budget 2027.md'), 'Money for the year.\n');
  fs.writeFileSync(path.join(dir, 'Long.txt'), Buffer.alloc(10 * 1024 * 1024 + 1, 97));
  await nmdoc.write({id: 'z1', text: 'Elephants and giraffes.\n', meta: {}, assets: {}}, path.join(dir, 'Zanzibar.nm'), {workRoot: path.join(dir, '.seed')});
  await nmdoc.write({id: 'z2', text: 'A giraffe nobody may read.\n', meta: {}, assets: {}}, path.join(dir, 'Diary.nm'), {workRoot: path.join(dir, '.seed')});
  locked.add(path.join(dir, 'Diary.nm'));
  let handler;
  vm.runInNewContext(main.slice(start, end), {ipcMain: {handle: (_, run) => { handler = run; }}, virtualNote: () => false, fs: fs.promises, path, Set, require: name => require(path.join(__dirname, '../src/main', name)), protect: {isAway: file => locked.has(file)}});
  const hits = async query => Array.from(await handler(null, dir, query));
  return {hits, names: async query => (await hits(query)).map(hit => hit.name).sort()};
}

test('files are found by their name, whatever they are and however large', async t => {
  const {names, hits} = await setup(t);
  assert.deepEqual(await names('lease'), ['Lease.pdf']);
  assert.deepEqual(await names('budget'), ['Budget 2027.md']);
  assert.deepEqual(await names('ZANZIBAR'), ['Zanzibar.nm']);
  assert.deepEqual(await names('beach'), ['Beach photo.png']);
  assert.deepEqual(await names('long'), ['Long.txt']);
  assert.deepEqual(await names('lease.pdf'), ['Lease.pdf']);
  assert.deepEqual(await names('nm'), [], 'the ending of every note is not a match');
  assert.deepEqual(await names('diary'), ['Diary.nm'], 'a locked note has its name in the sidebar anyway');
  assert.equal((await hits('diary'))[0].excerpt, '');
});

test('the code inside PDFs and pictures is not text', async t => {
  const {names} = await setup(t);
  for (const query of ['rent', 'font', 'type', 'ihdr', 'xmlns']) assert.deepEqual(await names(query), [], query);
});

test('notes and text files are still found by their words, a locked note is not', async t => {
  const {names, hits} = await setup(t);
  assert.deepEqual(await names('money'), ['Budget 2027.md']);
  assert.deepEqual(await names('giraffe'), ['Zanzibar.nm']);
  assert.match((await hits('giraffe'))[0].excerpt, /Elephants and giraffes/);
  assert.match((await hits('year'))[0].excerpt, /Money for the year/);
});
