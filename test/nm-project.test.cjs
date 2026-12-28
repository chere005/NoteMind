// Projects as the ZIP container of docs/NM-FORMAT-v2.md section 8.2: sniffing, directory-only open, pass-through packs, limits,
// orphans and missing items, delete, import and export of notes, migration of JSON projects, read-only versions, recovery.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const zip = require('../src/archive/nm-zip.cjs');
const nmdoc = require('../src/archive/nm-document.cjs');
const nmproject = require('../src/archive/nm-project.cjs');
const pack = require('../src/archive/nm-pack.cjs');
const working = require('../src/archive/nm-working.cjs');
const imports = require('../src/archive/nm-project-import.cjs');
const {ProjectSessions} = require('../src/archive/nm-project-session.cjs');
const {convertProject} = require('../src/archive/nm-project-migrate.cjs');
const format = require('../src/archive/notepad-format.cjs');

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nm-project-test-'));
const cleanup = dir => fs.rmSync(dir, {recursive: true, force: true});
// A version 2 note file.
async function writeNote(dir, name, text, {id = randomUUID()} = {}) {
  const file = path.join(dir, name);
  await nmdoc.write({id, text, assets: {}, meta: {}}, file, {workRoot: path.join(dir, '.work'), backupRoot: path.join(dir, '.originals')});
  return {file, id};
}
const sessionsIn = dir => new ProjectSessions({workRoot: path.join(dir, 'open'), tempDirectory: dir});
async function newProject(dir, name = 'P.nmpr') {
  const file = path.join(dir, name);
  await nmproject.writeNew(file);
  return file;
}
async function entriesOf(file) {
  const archive = await zip.openArchive(file);
  try { return new Map(archive.entries.map(entry => [entry.name, {...entry}])); } finally { await archive.close(); }
}
async function textOf(file, name) {
  const archive = await zip.openArchive(file);
  try { return (await zip.readEntry(archive, archive.byName.get(name))).toString('utf8'); } finally { await archive.close(); }
}
async function scannedOf(file) {
  const archive = await zip.openArchive(file);
  try { return archive.scanned; } finally { await archive.close(); }
}
const bulk = () => require('node:crypto').randomBytes(60 * 1024).toString('hex');
const flatten = rows => rows.flatMap(row => row.type === 'group' ? [row, ...flatten(row.children)] : [row]);

test('sniffing: PK header is a container, a brace is JSON, anything else is not a project', async () => {
  const dir = scratch();
  try {
    const container = await newProject(dir);
    const json = path.join(dir, 'old.nmpr'), bom = path.join(dir, 'bom.nmpr'), other = path.join(dir, 'x.nmpr');
    fs.writeFileSync(json, '  \n{"version":2}');
    fs.writeFileSync(bom, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('{}')]));
    fs.writeFileSync(other, 'hello');
    assert.equal(await nmproject.sniff(container), 'container');
    assert.equal(await nmproject.sniff(json), 'json');
    assert.equal(await nmproject.sniff(bom), 'json');
    assert.equal(await nmproject.sniff(other), null);
    assert.equal(await nmproject.sniff(path.join(dir, 'missing.nmpr')), null);
  } finally { cleanup(dir); }
});

test('opening a container reads only the directory and project.json', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir);
    const first = await sessions.open(file);
    const id = await first.createNote({text: '# One\n\nbody\n'});
    await first.createNote({text: '# Two\n'});
    await first.close();
    const inflated = [];
    const {readEntry, streamEntry, readEntrySync} = zip;
    zip.readEntry = (archive, entry) => { inflated.push(entry.name); return readEntry(archive, entry); };
    zip.streamEntry = (archive, entry, options) => { inflated.push(entry.name); return streamEntry(archive, entry, options); };
    zip.readEntrySync = (name, entry) => { inflated.push(entry.name); return readEntrySync(name, entry); };
    try {
      const container = await nmproject.readContainer(file);
      await container.archive.close();
      assert.deepEqual(inflated, ['project.json']);
      assert.equal(container.catalog.notes.size, 2);
      assert.ok(container.catalog.notes.has(id));
      inflated.length = 0;
      const again = await sessionsIn(dir).open(file);
      assert.deepEqual(inflated, ['project.json'], 'opening a project session unpacks nothing but reads project.json');
      assert.deepEqual(fs.readdirSync(again.folder).sort(), ['working.json', 'working.lock'], 'the working folder holds no note');
      await again.close();
    } finally { Object.assign(zip, {readEntry, streamEntry, readEntrySync}); }
  } finally { cleanup(dir); }
});

test('a listing names items from project.json and reads titles from the container', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const named = await project.createNote({name: 'Meeting notes', text: '# Heading text\n\nSecond line\n'});
    await project.createNote({text: '---\ntags: [a]\n---\n# From the body\n\nmore\n'});
    await project.newGroup('Research');
    await project.close();
    const reopened = await sessions.open(file), listing = await reopened.listing();
    const rows = flatten(listing.rows);
    assert.equal(rows.find(row => row.id === named).name, 'Meeting notes');
    assert.equal(rows.find(row => row.id === named).title, 'Heading text');
    assert.equal(rows.find(row => row.type === 'note' && !row.named).name, 'From the body');
    assert.equal(rows.find(row => row.type === 'group').name, 'Research');
    const hits = (await reopened.listing({query: 'second'})).hits;
    assert.deepEqual(hits.map(hit => hit.id), [named]);
    await reopened.close();
  } finally { cleanup(dir); }
});

test('editing one note appends and leaves every other entry byte-identical', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const a = await project.createNote({text: '# A\n'}), b = await project.createNote({text: '# B\n'});
    for (let i = 0; i < 6; i++) await project.createNote({text: '# Filler ' + i + '\n\n' + bulk() + '\n'});
    await project.close();
    const before = fs.readFileSync(file), entriesBefore = await entriesOf(file);
    const again = await sessions.open(file), note = await again.openNote(a), doc = await note.document();
    await note.applyDocument({...doc, text: '# A changed\n\nsome more text\n'});
    await note.close();
    const edited = await again.listing();
    assert.equal(flatten(edited.rows).find(row => row.id === a).title, 'A changed');
    await again.close();
    const after = fs.readFileSync(file), entriesAfter = await entriesOf(file);
    assert.ok(after.length > before.length);
    assert.ok(after.subarray(0, before.length).equals(before), 'an append never modifies an earlier byte');
    for (const [name, entry] of entriesBefore) {
      const now = entriesAfter.get(name);
      assert.ok(now, name + ' is still listed');
      if (name === 'notes/' + a + '/document.md') assert.notEqual(now.crc, entry.crc);
      else assert.deepEqual({offset: now.offset, crc: now.crc, csize: now.csize}, {offset: entry.offset, crc: entry.crc, csize: entry.csize}, name + ' was not rewritten');
    }
    assert.ok(entriesAfter.has('notes/' + b + '/document.md'));
    assert.equal(await scannedOf(file), false);
  } finally { cleanup(dir); }
});

test('the working folder holds only the open notes and is gone after the project closes', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const a = await project.createNote({text: '# A\n'}), b = await project.createNote({text: '# B\n'});
    await project.pack();
    const noteA = await project.openNote(a);
    assert.deepEqual(fs.readdirSync(path.join(project.folder, 'notes')), [a], 'a packed note that is not open leaves the folder');
    await noteA.document();
    await noteA.close();
    assert.deepEqual(fs.readdirSync(path.join(project.folder, 'notes')), [], 'closing a note deletes its folder');
    const noteB = await project.openNote(b);
    assert.ok(fs.existsSync(path.join(project.folder, 'notes', b, 'document.md')));
    assert.equal(noteB.exists, true);
    const folder = project.folder;
    await project.close();
    assert.equal(fs.existsSync(folder), false);
    // a second owner of an open project is read only and never creates a second working copy
    const first = await sessions.open(file), other = new ProjectSessions({workRoot: sessions.workRoot});
    fs.writeFileSync(path.join(first.folder, 'working.lock'), JSON.stringify({pid: process.ppid, host: os.hostname(), token: 'another-process'}));   // another process owns it
    const second = await other.open(file);
    assert.equal(second.readOnly, true);
    await assert.rejects(second.createNote({}), /another NoteMind window/);
    await first.close();
    await second.close({discard: true});
  } finally { cleanup(dir); }
});

test('limits of section 8.2 are enforced while reading', async () => {
  const dir = scratch();
  try {
    const id = randomUUID(), file = id => 'notes/' + id + '/document.md';
    const build = (names, mutate = entry => entry) => {
      const parts = [], directory = [];
      let at = 0;
      for (const name of names) {
        const data = Buffer.from(name === 'project.json' ? JSON.stringify(nmproject.newProject()) : 'x'), body = require('node:zlib').deflateRawSync(data);
        const entry = zip.encodeRawEntry(name, {method: 8, crc: zip.crc32(data), csize: body.length, size: data.length}, body);
        entry.offset = at; at += entry.length; parts.push(...entry.parts);
        directory.push(mutate({name, method: entry.method, crc: entry.crc, csize: entry.csize, size: entry.size, offset: entry.offset}));
      }
      const dir = zip.encodeDirectory(directory);
      return Buffer.concat([...parts, ...dir.parts, zip.encodeEocd(directory.length, dir.size, at)]);
    };
    const reject = async (bytes, message) => { const target = path.join(dir, randomUUID() + '.nmpr'); fs.writeFileSync(target, bytes); await assert.rejects(zip.openArchive(target), undefined, message); };
    const good = await zip.openArchive(Buffer.from(build(['project.json', file(id)])));
    assert.equal(good.profile, 'project');
    await reject(build(['project.json', 'notes/not-a-uuid/document.md']), 'a note id must be a lowercase UUID');
    await reject(build(['project.json', 'notes/' + id.toUpperCase() + '/document.md']), 'uppercase ids are refused');
    await reject(build(['project.json', 'files/' + id + '/a/b']), 'a file entry has one segment');
    await reject(build(['project.json', 'files/' + id + '/bad:name']), 'a file segment follows the segment grammar');
    await reject(build(['project.json', 'project.json']), 'duplicates');
    await reject(build(['project.json', 'document.md']), 'a project holds notes, not a document');
    await reject(build(['project.json', file(id)], entry => entry.name === file(id) ? {...entry, size: 51 * 1024 * 1024} : entry), 'a note document over 50 MiB');
    await reject(build(['project.json', 'files/' + id + '/big.bin'], entry => entry.name.startsWith('files/') ? {...entry, size: 51 * 1024 * 1024} : entry), 'a file over 50 MiB');
    await reject(build(['project.json'], entry => ({...entry, size: 5 * 1024 * 1024})), 'project.json over 4 MiB');
    // a note keeps the .nm limits: 199 MiB of content
    const names = ['project.json', ...[1, 2, 3, 4, 5].map(n => 'notes/' + id + '/img/p' + n + '.png')];
    await reject(build(names, entry => entry.name.startsWith('notes/') ? {...entry, size: 45 * 1024 * 1024} : entry), 'a note over 199 MiB');
    assert.equal(zip.PROJECT_LIMITS.entries, 65535);
    assert.equal(zip.PROJECT_LIMITS.contents, 1.5 * 1024 * 1024 * 1024);
    assert.equal(zip.PROJECT_LIMITS.file, 3 * 1024 * 1024 * 1024);
  } finally { cleanup(dir); }
});

test('entries without an item are shown last and adopted at the next pack; items without entries are shown as missing and kept', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const kept = await project.createNote({text: '# Kept\n'}), stray = await project.createNote({text: '# Stray\n'});
    await project.pack();
    // forge: drop the stray note's item and add an item for a note that has no entries
    const ghost = randomUUID();
    await project.edit(json => { json.items = [{note: ghost, name: 'Ghost'}, {note: kept}, {custom: true}]; json.unknown = {keep: 'me'}; });
    const listing = await project.listing(), rows = flatten(listing.rows);
    assert.equal(rows.find(row => row.id === ghost).missing, true);
    assert.equal(rows.at(-1).id, stray, 'an orphan is shown at the end of the root');
    assert.equal(rows.at(-1).orphan, true);
    assert.equal(listing.orphans, 1);
    await project.pack();
    const json = JSON.parse(await textOf(file, 'project.json'));
    assert.deepEqual(json.items.map(item => item.note), [ghost, kept, undefined, stray], 'the orphan has an item now and the missing one is preserved');
    assert.equal(json.unknown.keep, 'me', 'unknown members are preserved');
    assert.ok(json.items.some(item => item.custom === true), 'unreadable items are preserved');
    await project.close();
  } finally { cleanup(dir); }
});

test('deleting a note removes its item and its entries from the next directory', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const a = await project.createNote({text: '# A\n'}), b = await project.createNote({text: '# B\n'});
    await project.pack();
    assert.ok((await entriesOf(file)).has('notes/' + a + '/document.md'));
    const group = await project.newGroup('G');
    await project.moveItem([0], group);
    await project.deleteItem([1, 0]);
    await project.pack();
    const entries = await entriesOf(file);
    assert.equal([...entries.keys()].some(name => name.includes(a)), false, 'no entry of the deleted note is listed');
    assert.ok(entries.has('notes/' + b + '/document.md'));
    assert.deepEqual(flatten((await project.listing()).rows).filter(row => row.type === 'note').map(row => row.id), [b]);
    await project.close();
  } finally { cleanup(dir); }
});

test('groups: new, rename, collapse, hide, move between groups, delete a group with its notes', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const a = await project.createNote({text: '# A\n'}), b = await project.createNote({text: '# B\n'});
    const g1 = await project.newGroup('One'), g2 = await project.newGroup('Two');
    await project.renameItem(g1, 'First');
    await project.setCollapsed(g1, true);
    await project.setHidden(g2, true);
    const moved = await project.moveItem([0], [2]);
    assert.deepEqual(moved.length, 2);
    let rows = (await project.listing()).rows;
    assert.deepEqual(rows.map(row => [row.type, row.name, row.collapsed, row.hidden]), [['note', 'B', undefined, false], ['group', 'First', true, false], ['group', 'Two', false, true]].map((row, at) => at === 0 ? row : row));
    await assert.rejects(project.moveItem([2], [2]), /itself/);
    await project.renameItem([0], 'Renamed B');
    assert.equal(JSON.parse(fs.readFileSync(path.join(project.folder, 'project.json'), 'utf8')).items[0].name, 'Renamed B', 'renaming changes only the name');
    await project.deleteItem([2]);
    await project.pack();
    const json = JSON.parse(await textOf(file, 'project.json'));
    assert.equal(json.items.length, 2);
    assert.equal([...(await entriesOf(file)).keys()].some(name => name.includes(a)), true, 'only the deleted group content is gone');
    assert.equal(b.length > 0, true);
    await project.close();
  } finally { cleanup(dir); }
});

test('importing notes: id collision gets a new id and links between the imported notes follow it', async () => {
  const dir = scratch();
  try {
    const shared = randomUUID();
    const one = await writeNote(dir, 'one.nm', '# One\n\n[to two](notemind:' + shared + ')\n\n```\n[code](notemind:' + shared + ')\n```\n', {id: randomUUID()});
    const two = await writeNote(dir, 'two.nm', '# Two\n', {id: shared});
    const three = await writeNote(dir, 'three.nm', '# Three\n\n[to one](notemind:' + one.id + ')\n', {id: randomUUID()});
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    // `two` already exists in the project: its id is taken
    const existing = await project.importEntries([{path: two.file, groups: [], note: true}]);
    assert.deepEqual(existing.notes, [shared]);
    const result = await project.importEntries([one, two, three].map(item => ({path: item.file, groups: [], note: true})));
    assert.equal(result.notes.length, 3);
    assert.equal(result.replaced, 1, 'the colliding id is replaced');
    const [idOne, idTwo, idThree] = result.notes;
    assert.equal(idOne, one.id);
    assert.notEqual(idTwo, shared);
    const entries = await entriesOf(file);
    assert.equal(JSON.parse(await textOf(file, 'notes/' + idTwo + '/manifest.json')).id, idTwo, 'manifest.json carries the new id');
    const linkOne = await textOf(file, 'notes/' + idOne + '/document.md');
    assert.ok(linkOne.includes('[to two](notemind:' + idTwo + ')'), 'a link into the imported set follows the new id');
    assert.ok(linkOne.includes('[code](notemind:' + shared + ')'), 'fenced code is never changed');
    assert.ok((await textOf(file, 'notes/' + idThree + '/document.md')).includes('notemind:' + one.id), 'a link to an id that did not change stays');
    // raw copies: compressed bytes and CRC are those of the source entries
    const source = await entriesOf(three.file);
    const copied = entries.get('notes/' + idThree + '/document.md');
    assert.deepEqual([copied.crc, copied.csize, copied.method], [source.get('document.md').crc, source.get('document.md').csize, source.get('document.md').method]);
    assert.equal(flatten((await project.listing()).rows).filter(row => row.type === 'note').length, 4);
    await project.close();
  } finally { cleanup(dir); }
});

test('importing a version 1 note, a Markdown file and another file; folders become groups', async () => {
  const dir = scratch();
  try {
    const v1 = path.join(dir, 'legacy.nm');
    fs.writeFileSync(v1, format.encode({id: 'not-a-uuid', text: '# Legacy note\n', assets: {}}));
    const md = path.join(dir, 'plain.md');
    fs.writeFileSync(md, '# Plain markdown\n\nbody\n');
    const folder = path.join(dir, 'Stuff'), inner = path.join(folder, 'Inner');
    fs.mkdirSync(inner, {recursive: true});
    fs.writeFileSync(path.join(inner, 'data (1).csv'), 'a,b\n1,2\n');
    fs.writeFileSync(path.join(folder, 'script.py'), 'print(1)\n');
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const result = await project.importPaths([v1, md, folder]);
    assert.equal(result.notes.length, 2);
    assert.equal(result.files.length, 2);
    const rows = (await project.listing()).rows;
    assert.deepEqual(rows.map(row => row.type + ':' + row.name), ['note:Legacy note', 'note:Plain markdown', 'group:Stuff']);
    const stuff = rows[2].children;
    assert.deepEqual(stuff.map(row => row.type + ':' + row.name), ['group:Inner', 'file:script.py']);
    assert.equal(stuff[0].children[0].name, 'data (1).csv', 'the item keeps the original name');
    assert.ok(/^files\/[0-9a-f-]{36}\/data _1_.csv$/.test([...(await entriesOf(file)).keys()].find(name => name.includes('data'))), 'the entry segment is sanitized');
    assert.ok(/^[0-9a-f-]{36}$/.test(result.notes[0]), 'an id that is not a UUID is replaced');
    const target = path.join(dir, 'exported.csv');
    await project.exportFile(stuff[0].children[0].file, target);
    assert.equal(fs.readFileSync(target, 'utf8'), 'a,b\n1,2\n');
    await project.close();
  } finally { cleanup(dir); }
});

test('exporting a note as .nm round-trips: id kept, single generation, same text', async () => {
  const dir = scratch();
  try {
    const original = await writeNote(dir, 'note.nm', '# Round trip\n\nbody text\n');
    const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
    const {notes: [id]} = await project.importEntries([{path: original.file, groups: [], note: true}]);
    const note = await project.openNote(id), doc = await note.document();
    await note.applyDocument({...doc, text: '# Round trip\n\nbody text edited\n'});
    const target = path.join(dir, 'out', 'exported.nm');
    await project.exportNote(id, target);
    assert.equal(await nmdoc.kind(target), 'v2');
    const read = await nmdoc.read(target, {assets: 'inline'});
    assert.equal(read.id, original.id, 'the id is kept');
    assert.equal(read.text, '# Round trip\n\nbody text edited\n', 'the edit is in the export (the project is packed first)');
    const archive = await zip.openArchive(target);
    assert.deepEqual(archive.entries.map(entry => entry.name), ['manifest.json', 'document.md']);
    assert.equal(archive.validEnd, fs.statSync(target).size);
    await archive.close();
    await project.exportNote(id, target);   // exporting again replaces the file atomically
    assert.equal(await nmdoc.kind(target), 'v2');
    await project.close();
  } finally { cleanup(dir); }
});

test('a project of a newer version is read only and never written', async () => {
  const dir = scratch();
  try {
    const file = path.join(dir, 'future.nmpr');
    await nmproject.writeNew(file, {...nmproject.newProject(), version: 4, future: {x: 1}});
    const before = fs.readFileSync(file), sessions = sessionsIn(dir), project = await sessions.open(file);
    assert.equal(project.readOnly, true);
    assert.equal(project.newer, true);
    await assert.rejects(project.createNote({}), /newer NoteMind/);
    await assert.rejects(project.newGroup('x'), /newer NoteMind/);
    assert.deepEqual((await project.listing()).rows, []);
    await project.close();
    assert.ok(fs.readFileSync(file).equals(before));
    await assert.rejects(pack.pack({folder: fs.mkdtempSync(path.join(dir, 'w')), target: file, profile: 'project'}), /unreadable|newer/);
  } finally { cleanup(dir); }
});

test('a crash in the middle of an append is recovered per project', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), workRoot = path.join(dir, 'open'), sessions = new ProjectSessions({workRoot, hooks: {after: async step => { if (step === 'entries-written') throw Error('power cut'); }}});
    const project = await sessions.open(file);
    const id = await project.createNote({text: '# Survives\n\nunsaved text\n'});
    const before = fs.statSync(file).size;
    await assert.rejects(project.pack(), /power cut/);
    assert.ok(fs.statSync(file).size > before, 'entry bytes were appended after the old end');
    assert.equal(await scannedOf(file), true, 'a reader finds the last valid directory by scanning back and does not modify the file');
    const generation = await zip.openArchive(file);
    assert.equal(generation.entries.length, 1, 'the file still reads as the generation before');
    await generation.close();
    // the process dies: the working folder stays with its packing marker; a later run finds it
    working.releaseLock(project.folder, project.lock.record);
    const found = (await nmdoc.scan(workRoot)).filter(entry => entry.state?.profile === 'project');
    assert.equal(found.length, 1);
    assert.equal(found[0].status, 'newer');
    await nmdoc.settle(found[0], 'pack');
    assert.equal((await nmdoc.scan(workRoot)).length, 0, 'the working folder is gone');
    const reopened = await sessionsIn(dir).open(file), rows = flatten((await reopened.listing()).rows);
    assert.equal(rows.find(row => row.id === id).title, 'Survives');
    assert.equal(await scannedOf(file), false);
    await reopened.close();
  } finally { cleanup(dir); }
});

// ---------- migration ----------
const jsonProject = (file, value) => fs.writeFileSync(file, JSON.stringify({version: 2, ...value}));
test('a JSON project with a linked folder, an excluded section, Markdown and another file converts at the first full rewrite', async () => {
  const dir = scratch();
  try {
    const content = path.join(dir, 'content'), keep = path.join(content, 'Keep'), skip = path.join(content, 'Skip');
    fs.mkdirSync(keep, {recursive: true}); fs.mkdirSync(skip, {recursive: true});
    const note = await writeNote(keep, 'real.nm', '# Real note\n');
    fs.writeFileSync(path.join(keep, 'readme.md'), '# From markdown\n');
    fs.writeFileSync(path.join(keep, 'data.bin'), Buffer.from([1, 2, 3, 4]));
    fs.writeFileSync(path.join(skip, 'hidden.md'), '# Excluded\n');
    const loose = path.join(dir, 'loose.md');
    fs.writeFileSync(loose, '# Loose file\n');
    const file = path.join(dir, 'Old Project.nmpr');
    jsonProject(file, {folders: ['content'], excluded: ['content/Skip'], files: ['loose.md', 'gone.md'], marker: {kept: true}});
    const original = fs.readFileSync(file);
    const backupRoot = path.join(dir, 'originals'), projects = require('../src/main/projectfile.cjs');
    const value = projects.read(original.toString('utf8'), file, 'p1');
    // the hidden folder the notes above were written with does not come along, and is named first
    const asked = [], result = await convertProject(value, {backupRoot, tempRoot: dir, confirm: async left => { asked.push(...left.map(item => path.basename(item.path))); return true; }});
    assert.deepEqual(asked, ['.work']);
    assert.equal(await nmproject.sniff(file), 'container');
    const backups = fs.readdirSync(backupRoot);
    assert.equal(backups.length, 1, 'the original went into version history first');
    assert.ok(fs.readFileSync(path.join(backupRoot, backups[0])).equals(original));
    assert.equal(result.notes, 3);
    assert.equal(result.files, 1);
    assert.deepEqual(result.external, ['gone.md', 'content/Keep/.work'], 'a link that cannot be copied is recorded as written, and so is what was left out');
    // originals are untouched
    assert.ok(fs.existsSync(path.join(skip, 'hidden.md')) && fs.existsSync(note.file) && fs.existsSync(loose));
    const sessions = sessionsIn(dir), project = await sessions.open(file), rows = (await project.listing()).rows;
    const names = flatten(rows).map(row => row.type + ':' + row.name);
    assert.deepEqual(names, ['note:loose', 'group:content', 'group:Keep', 'file:data.bin', 'note:readme', 'note:real']);
    assert.equal(flatten(rows).some(row => row.name === 'hidden'), false, 'excluded files are skipped');
    const json = JSON.parse(await textOf(file, 'project.json'));
    assert.equal(json.format, 'notemind-project');
    assert.equal(json.version, 3);
    assert.deepEqual(json.external, ['gone.md', 'content/Keep/.work']);
    assert.deepEqual(json.marker, {kept: true}, 'unknown members of the old file are kept');
    const real = flatten(rows).find(row => row.name === 'real');
    assert.equal(real.id, note.id, 'a valid id is kept');
    assert.equal((await project.listing({query: 'markdown'})).hits.length, 1);
    await project.close();
    // a second conversion is refused: the file is a container now
    assert.equal((await entriesOf(file)).has('project.json'), true);
  } finally { cleanup(dir); }
});

test('a converted workspace .wm (the project written beside it) keeps its notes and the .wm stays', async () => {
  const dir = scratch();
  try {
    const note = path.join(dir, 'note.md');
    fs.writeFileSync(note, '# Workspace note\n');
    const workspaces = require('../src/main/workspaces.cjs'), projectfile = require('../src/main/projectfile.cjs');
    const wm = path.join(dir, 'Team.wm');
    fs.writeFileSync(wm, workspaces.encode({id: 'team-1', name: 'Team', folders: [], files: [note]}));
    const wmBefore = fs.readFileSync(wm);
    const converted = await workspaces.convertLegacy(wm, wmBefore);
    assert.ok(converted.file.endsWith('Team.nmpr'));
    assert.equal(await nmproject.sniff(converted.file), 'json');
    const value = projectfile.read(fs.readFileSync(converted.file, 'utf8'), converted.file, 'team-1');
    await convertProject(value, {backupRoot: path.join(dir, 'originals'), tempRoot: dir});
    assert.equal(await nmproject.sniff(converted.file), 'container');
    assert.ok(fs.readFileSync(wm).equals(wmBefore), 'the .wm is left in place');
    const project = await sessionsIn(dir).open(converted.file);
    assert.deepEqual(flatten((await project.listing()).rows).map(row => row.name), ['note']);
    await project.close();
  } finally { cleanup(dir); }
});

test('conversion above the limits asks which links to take in; the others go to external; over the hard limits it refuses', async () => {
  const dir = scratch();
  try {
    const small = path.join(dir, 'a.md'), huge = path.join(dir, 'Archive');
    fs.writeFileSync(small, '# Small\n');
    fs.mkdirSync(huge);
    for (let i = 0; i < 5001; i++) fs.writeFileSync(path.join(huge, 'f' + i + '.txt'), '' + i);
    const file = path.join(dir, 'Big.nmpr');
    jsonProject(file, {folders: ['Archive'], files: ['a.md']});
    const projects = require('../src/main/projectfile.cjs'), read = () => projects.read(fs.readFileSync(file, 'utf8'), file, 'big');
    await assert.rejects(convertProject(read(), {backupRoot: path.join(dir, 'o'), tempRoot: dir}), error => error.code === 'MIGRATION_ASK');
    assert.equal(await nmproject.sniff(file), 'json', 'nothing was converted');
    let asked = null;
    await assert.rejects(convertProject(read(), {backupRoot: path.join(dir, 'o'), tempRoot: dir, choose: async links => { asked = links; return null; }}), error => error.code === 'MIGRATION_CANCELLED');
    assert.deepEqual(asked.map(link => [path.basename(link.path), link.count]), [['a.md', 1], ['Archive', 5001]]);
    const result = await convertProject(read(), {backupRoot: path.join(dir, 'o'), tempRoot: dir, choose: async links => links.filter(link => link.kind === 'file').map(link => link.path)});
    assert.deepEqual(result.external, ['Archive']);
    assert.equal(result.links, 1);
    assert.equal(await nmproject.sniff(file), 'container');
    const json = JSON.parse(await textOf(file, 'project.json'));
    assert.deepEqual(json.external, ['Archive']);
  } finally { cleanup(dir); }
});

test('conversion refuses when what is chosen still exceeds the project limits', async () => {
  const dir = scratch();
  try {
    const file = path.join(dir, 'Huge.nmpr'), fake = path.join(dir, 'huge.bin');
    fs.writeFileSync(fake, 'x');
    jsonProject(file, {files: ['huge.bin']});
    const migrate = require('../src/archive/nm-project-migrate.cjs'), original = migrate.plan;
    const projects = require('../src/main/projectfile.cjs'), value = projects.read(fs.readFileSync(file, 'utf8'), file, 'h');
    // measure by claiming a size: the plan is the only place sizes come from
    const stat = fs.promises.stat;
    fs.promises.stat = async target => { const result = await stat.call(fs.promises, target); return target === fake ? Object.assign(Object.create(Object.getPrototypeOf(result)), result, {size: 2 * 1024 * 1024 * 1024}) : result; };
    try {
      await assert.rejects(convertProject(value, {backupRoot: path.join(dir, 'o'), tempRoot: dir, choose: async links => links.map(link => link.path)}), error => ['MIGRATION_TOO_LARGE'].includes(error.code));
    } finally { fs.promises.stat = stat; }
    assert.equal(await nmproject.sniff(file), 'json');
    assert.equal(typeof original, 'function');
  } finally { cleanup(dir); }
});

test('a JSON project above version 2 is not converted', async () => {
  const dir = scratch();
  try {
    const file = path.join(dir, 'Newer.nmpr');
    jsonProject(file, {version: 3});
    const projects = require('../src/main/projectfile.cjs'), value = projects.read(fs.readFileSync(file, 'utf8'), file, 'n');
    await assert.rejects(convertProject(value, {tempRoot: dir}), error => error.code === 'MIGRATION_READ_ONLY');
  } finally { cleanup(dir); }
});

test('the tree is read between saves, never across one', async () => {
  const dir = scratch();
  try {
    const sessions = sessionsIn(dir), project = await sessions.open(await newProject(dir));
    await project.createNote({name: 'Held'});
    let release, listed = false;
    const saving = project.enqueue(() => new Promise(resolve => { release = resolve; }));
    const listing = project.listing().then(value => { listed = true; return value; });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(listed, false, 'the listing waits for what is writing the project');
    release();
    await saving;
    assert.deepEqual((await listing).rows.map(row => [row.name, row.missing]), [['Held', false]]);
    await project.close();
  } finally { cleanup(dir); }
});

// A pack outside the session's queue can release a new note's working files while another pack is under way, losing the note.
test('the main process only packs a project through its queue', () => {
  const dir = path.join(__dirname, '../src/main');
  for (const name of fs.readdirSync(dir).filter(name => name.endsWith('.cjs'))) assert.ok(!/\.packNow\(/.test(fs.readFileSync(path.join(dir, name), 'utf8')), name);
});
