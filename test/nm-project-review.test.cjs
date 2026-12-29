// Regression tests for the review of container projects (docs/NM-FORMAT-v2.md section 8.2): open files, failed imports, crash recovery of
// open files, ids from the renderer, long entry names, atomic export, Save As of a project note, recovery before open, conversion.
const {test} = require('node:test');
require('./helpers/plain-rename.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const zip = require('../src/archive/nm-zip.cjs');
const nmdoc = require('../src/archive/nm-document.cjs');
const nmproject = require('../src/archive/nm-project.cjs');
const working = require('../src/archive/nm-working.cjs');
const imports = require('../src/archive/nm-project-import.cjs');
const workspaces = require('../src/main/workspaces.cjs');
const {ProjectSessions} = require('../src/archive/nm-project-session.cjs');
const {exportWorkingCopy} = require('../src/archive/nm-session.cjs');
const installProjectIpc = require('../src/main/project-ipc.cjs');

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nm-project-review-'));
const cleanup = dir => fs.rmSync(dir, {recursive: true, force: true});
const sessionsIn = (dir, extra = {}) => new ProjectSessions({workRoot: path.join(dir, 'open'), tempDirectory: dir, ...extra});
async function newProject(dir, name = 'P.nmpr') { const file = path.join(dir, name); await nmproject.writeNew(file); return file; }
async function entryNames(file) { const archive = await zip.openArchive(file); try { return archive.entries.map(entry => entry.name); } finally { await archive.close(); } }
async function textOf(file, name) { const archive = await zip.openArchive(file); try { return (await zip.readEntry(archive, archive.byName.get(name))).toString('utf8'); } finally { await archive.close(); } }
async function writeNote(dir, name, text, assets = {}) {
  const file = path.join(dir, name);
  await nmdoc.write({id: randomUUID(), text, assets, meta: {}}, file, {workRoot: path.join(dir, '.work'), backupRoot: path.join(dir, '.originals')});
  return file;
}
async function withFile(dir, content = 'original') {
  const file = await newProject(dir), sessions = sessionsIn(dir), project = await sessions.open(file);
  const source = path.join(dir, 'data.bin'); fs.writeFileSync(source, content);
  const {files: [ref]} = await project.importPaths([source]);
  return {file, sessions, project, ref};
}
const fakeIpc = () => { const handlers = new Map(); return {handlers, ipcMain: {handle: (name, run) => handlers.set(name, run)}}; };

test('1. opening a file that is already open keeps the user edits and returns the same path', async () => {
  const dir = scratch();
  try {
    const {project, ref} = await withFile(dir);
    const shown = await project.openFile(ref);
    fs.writeFileSync(shown, 'edited elsewhere');
    assert.equal(await project.openFile(ref), shown);
    assert.equal(fs.readFileSync(shown, 'utf8'), 'edited elsewhere');
    await project.closeFile(ref);
    assert.equal(await textOf(project.file, 'files/' + ref), 'edited elsewhere', 'the edit was refreshed into the project before the second open');
    await project.close();
  } finally { cleanup(dir); }
});

test('2. a failed pack after an import leaves project.json as it was', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir);
    const failing = sessionsIn(dir, {packImpl: async () => { throw Error('disk full'); }});
    const project = await failing.open(file);
    await project.createNote({text: '# kept\n'});
    const before = fs.readFileSync(path.join(project.folder, 'project.json'), 'utf8').length, items = structuredClone(project.project.items);
    const source = path.join(dir, 'more.txt'); fs.writeFileSync(source, 'x');
    await assert.rejects(project.importPaths([source]), /disk full/);
    assert.deepEqual(project.project.items, items);
    const onDisk = JSON.parse(fs.readFileSync(path.join(project.folder, 'project.json'), 'utf8'));
    assert.deepEqual(onDisk.items, items, 'project.json in the working folder follows the restored tree');
    assert.ok(before > 0);
  } finally { cleanup(dir); }
});

test('3. edits to an open file survive a crash: recovery packs them, an export carries them', async () => {
  const dir = scratch();
  try {
    const {file, project, ref} = await withFile(dir);
    const shown = await project.openFile(ref);
    fs.writeFileSync(shown, 'edited before the crash');
    const exported = await exportWorkingCopy({folder: project.folder, state: project.state, target: path.join(dir, 'copy.nmpr')});
    assert.equal(await textOf(exported, 'files/' + ref), 'edited before the crash');
    fs.writeFileSync(shown, 'edited again after the export');
    // the process dies: the lock is left behind, nothing was packed
    working.releaseLock(project.folder, project.lock.record);
    const found = (await nmdoc.scan(path.join(dir, 'open'))).filter(entry => entry.state?.profile === 'project');
    assert.equal(found.length, 1);
    assert.notEqual(found[0].status, 'clean');
    await nmdoc.settle(found[0], 'pack');
    assert.equal(await textOf(file, 'files/' + ref), 'edited again after the export');
  } finally { cleanup(dir); }
});

test('4. project-open-file and project-adopt refuse a ref that is not a file of the project; closeFile cannot leave files/<id>', async () => {
  const dir = scratch();
  try {
    const {project, sessions, ref} = await withFile(dir);
    const {handlers, ipcMain} = fakeIpc();
    installProjectIpc({ipcMain, dialog: {}, getWin: () => null, nmFiles: {projectSessions: () => sessions, sessions: () => ({list: () => []})}, projectService: {}});
    for (const bad of ['../../etc/passwd', '..', randomUUID() + '/../x', randomUUID() + '/nope', 'x/y', '']) {
      await assert.rejects(handlers.get('project-open-file')({}, project.file, bad), /not a file of this project/, bad);
      await assert.rejects(handlers.get('project-adopt')({}, project.file, 'file', bad), /not an item of this project/, bad);
    }
    await assert.rejects(handlers.get('project-adopt')({}, project.file, 'note', 'not-a-uuid'), /not an item of this project/);
    assert.ok(await handlers.get('project-open-file')({}, project.file, ref));
    assert.equal(nmproject.isFileRef('a/..'), false);
    assert.equal(nmproject.isFileRef(randomUUID() + '/..'), false);
    const outside = path.join(dir, 'keep.txt'); fs.writeFileSync(outside, 'keep');
    project.openFiles.set('../..' + '/x', {shown: outside, file: outside, size: 0, mtimeMs: 0});
    await project.closeFile('../../x');
    assert.ok(fs.existsSync(outside));
    await project.close();
  } finally { cleanup(dir); }
});

test('5. conversion reads the project from disk, not from the renderer value; a container is never written as a link list', async () => {
  const dir = scratch();
  try {
    const file = path.join(dir, 'Old.nmpr'), real = path.join(dir, 'real.md'), evil = path.join(dir, 'evil.md');
    fs.writeFileSync(real, '# Real\n'); fs.writeFileSync(evil, '# Evil\n');
    fs.writeFileSync(file, JSON.stringify({version: 2, folders: [], files: ['real.md']}));
    const {handlers, ipcMain} = fakeIpc(), nmFiles = {projectSessions: () => sessionsIn(dir), sessions: () => ({list: () => [], get: () => null})};
    const ipc = installProjectIpc({ipcMain, dialog: {showMessageBox: async () => ({response: 0})}, getWin: () => null, nmFiles, projectService: {}});
    assert.equal(await ipc.convert({id: 'abc', file: path.join(dir, 'notes.txt'), folders: [], files: [evil]}), null, 'only .nmpr and .wmpr');
    const converted = await ipc.convert({id: workspaces.idFor(file), file, folders: [], files: [evil], excluded: []});
    assert.equal(converted.container, true);
    const names = await entryNames(file), texts = [];
    for (const name of names) if (name.endsWith('document.md')) texts.push(await textOf(file, name));
    assert.deepEqual(texts.map(text => text.trim()), ['# Real'], 'the link the renderer supplied was ignored');
    await assert.rejects(workspaces.save(file, {id: 'x', name: 'x', folders: [], files: [], excluded: [], file}, {expectedRevision: undefined}), /container/);
    assert.equal(await nmproject.sniff(file), 'container');
  } finally { cleanup(dir); }
});

test('6. long asset names are shortened and their references follow; a note that cannot fit is skipped in a conversion', async () => {
  const dir = scratch();
  try {
    const long = 'a'.repeat(210) + '.txt', name = 'assets/' + long;
    assert.ok(Buffer.byteLength(name) > 212);
    const fit = await writeNote(dir, 'Long.nm', '# Long\n\n[the file](' + name + ')\n', {[name]: Buffer.from('payload').toString('base64')});
    assert.equal(await imports.fits(fit), true);
    const file = await newProject(dir), project = await sessionsIn(dir).open(file);
    const result = await project.importPaths([fit]);
    await project.close();
    const names = await entryNames(file), id = result.notes[0];
    assert.ok(names.every(entry => Buffer.byteLength(entry) <= 255), 'every entry name fits');
    const text = await textOf(file, 'notes/' + id + '/document.md'), renamed = names.find(entry => entry.startsWith('notes/' + id + '/assets/'));
    assert.ok(renamed && text.includes(renamed.slice(('notes/' + id + '/').length)), 'document.md names the shortened asset');
    assert.equal(await textOf(file, renamed), 'payload');
    // a name that document.md does not mention cannot be renamed safely: the note does not fit
    const stuck = await writeNote(dir, 'Stuck.nm', '# Stuck\n', {['assets/' + 'b'.repeat(230) + '.txt']: Buffer.from('x').toString('base64')});
    assert.equal(await imports.fits(stuck), false);
    const old = path.join(dir, 'Old.nmpr'); fs.writeFileSync(old, JSON.stringify({version: 2, folders: [], files: ['Stuck.nm', 'Long.nm']}));
    const {convertProject} = require('../src/archive/nm-project-migrate.cjs'), linking = {file: old, folders: [], files: [stuck, fit], excluded: [], version: 2}, options = {backupRoot: path.join(dir, 'orig'), tempRoot: dir}, asked = [];
    // what does not come along is named before anything is written; unasked, the project is not converted
    const before = fs.readFileSync(old);
    await assert.rejects(convertProject(linking, options), error => error.code === 'MIGRATION_LEFT_OUT' && /Stuck\.nm/.test(error.message));
    await assert.rejects(convertProject(linking, {...options, confirm: async () => false}), {code: 'MIGRATION_CANCELLED'});
    assert.ok(fs.readFileSync(old).equals(before));
    const summary = await convertProject(linking, {...options, confirm: async left => { asked.push(...left.map(item => path.basename(item.path))); return true; }});
    assert.deepEqual(asked, ['Stuck.nm']);
    assert.equal(summary.notes, 1);
    assert.equal(summary.skipped.length, 1);
    assert.ok(summary.external.length >= 1, 'the skipped note is listed in external');
  } finally { cleanup(dir); }
});

test('7. exporting over an existing file replaces it atomically; a failure leaves the old file', async () => {
  const dir = scratch();
  try {
    const {project, ref} = await withFile(dir, 'inside the project');
    const target = path.join(dir, 'out.bin'); fs.writeFileSync(target, 'old');
    const rename = fs.promises.rename;
    fs.promises.rename = async () => { throw Error('rename failed'); };
    try { await assert.rejects(project.exportFile(ref, target), /rename failed/); } finally { fs.promises.rename = rename; }
    assert.equal(fs.readFileSync(target, 'utf8'), 'old', 'the old file is whole');
    assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.tmp')), [], 'no temporary file is left');
    await project.exportFile(ref, target);
    assert.equal(fs.readFileSync(target, 'utf8'), 'inside the project');
    await project.close();
  } finally { cleanup(dir); }
});

test('8. Save As over an existing note replaces only that note and keeps the others', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), project = await sessionsIn(dir).open(file);
    const a = await project.createNote({text: '# A\n'}), b = await project.createNote({text: '# B\n'});
    await project.pack();
    const note = await project.openNote(a), doc = await note.document();
    await note.applyDocument({...doc, text: '# A again\n'}, {replaceAll: true});
    await project.pack();
    const names = await entryNames(file);
    assert.ok(names.includes('notes/' + b + '/document.md'), 'the other note is untouched');
    assert.equal(await textOf(file, 'notes/' + a + '/document.md'), '# A again\n');
    await project.close();
  } finally { cleanup(dir); }
});

test('9. opening a project settles leftovers through beforeOpen first', async () => {
  const dir = scratch();
  try {
    const file = await newProject(dir), seen = [];
    const sessions = sessionsIn(dir, {beforeOpen: async target => { seen.push(target); }});
    const project = await sessions.open(file);
    assert.deepEqual(seen, [path.resolve(file)]);
    await sessions.open(file);
    assert.equal(seen.length, 1, 'a project that is already open is not settled again');
    await project.close();
    const failing = sessionsIn(dir, {beforeOpen: async () => { throw Error('another process owns it'); }});
    await (await failing.open(file)).close();   // a failing recovery never blocks the open
  } finally { cleanup(dir); }
});

test('10. conversion packs the open documents first', async () => {
  const dir = scratch();
  try {
    const file = path.join(dir, 'Old.nmpr');
    fs.writeFileSync(file, JSON.stringify({version: 2, folders: [], files: []}));
    const packed = [], session = {readOnly: false, pack: async options => { packed.push(options.reason); }};
    const {ipcMain} = fakeIpc();
    const ipc = installProjectIpc({ipcMain, dialog: {showMessageBox: async () => ({response: 0})}, getWin: () => null, nmFiles: {projectSessions: () => sessionsIn(dir), sessions: () => ({list: () => [session]})}, projectService: {}});
    await ipc.convert({id: workspaces.idFor(file), file});
    assert.deepEqual(packed, ['convert']);
  } finally { cleanup(dir); }
});
