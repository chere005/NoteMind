const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

const MARKS = ['Zyzzyva-marker', 'Quokka-marker'];
// Every file under `dir` whose name or content has one of the names, as UTF-8 or UTF-16LE.
function found(dir) {
  const hits = [];
  for (const entry of fs.readdirSync(dir, {recursive: true, withFileTypes: true})) {
    const file = path.join(entry.parentPath, entry.name);
    if (MARKS.some(mark => entry.name.includes(mark))) hits.push(file);
    if (!entry.isFile()) continue;
    const bytes = fs.readFileSync(file);
    if (MARKS.some(mark => bytes.includes(mark) || bytes.includes(Buffer.from(mark, 'utf16le')))) hits.push(file);
  }
  return hits;
}

test('a protected project\'s name is in no file or file name, and shows only where it is unlocked', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 300000,
}, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nm-name-')));
  const kept = {...process.env};
  t.after(() => { process.env = kept; fs.rmSync(root, {recursive: true, force: true}); });
  for (const folder of ['data', 'documents', 'tmp']) fs.mkdirSync(path.join(root, folder));
  Object.assign(process.env, {NOTEMIND_NAME_ROOT: root, TMPDIR: path.join(root, 'tmp')});
  const phase = (name, env = {}) => {
    Object.assign(process.env, {NOTEMIND_NAME_PHASE: name}, env);
    const {run, result} = hiddenCheck('project-name-app', 90000);
    assert.ok(result, name + ' wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
    assert.equal(result.ok, true, name + ': ' + result.error + '\n' + result.state);
    assert.equal(run.status, 0, name);
    return result.checks;
  };
  phase('create');
  assert.deepEqual(found(root), [], 'after creating');
  // Started after the first process quit: that Quit was for the windows open then.
  phase('window', {...JSON.parse(fs.readFileSync(path.join(root, 'next.json'), 'utf8')), NOTEMIND_WORKSPACE_STARTED: String(process.hrtime.bigint())});
  assert.deepEqual(found(root), [], 'after unlocking, renaming, locking and quitting');
  // The search reads what the app keeps: the neutral name is there.
  assert.ok(fs.readFileSync(path.join(root, 'data', 'recent.json'), 'utf8').includes('Protected Project'));

  // A second data folder: an ordinary project that gets a password and loses it again.
  for (const folder of ['data', 'documents']) { fs.rmSync(path.join(root, folder), {recursive: true}); fs.mkdirSync(path.join(root, folder)); }
  for (const key of ['NOTEMIND_ORIGIN', 'NOTEMIND_WORKSPACE_STARTED']) delete process.env[key];
  const data = path.join(root, 'data'), file = path.join(root, 'documents', 'Ordinary plans.nmpr');
  await require('../src/archive/nm-project.cjs').writeNew(file);
  const workspaces = require('../src/main/workspaces.cjs');
  fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(await workspaces.readProject(file, {id: workspaces.idFor(file)})));
  phase('ordinary', {NOTEMIND_DATA: data, NOTEMIND_HOME: data, NOTEMIND_WORKSPACES: path.join(data, 'workspaces')});
});
