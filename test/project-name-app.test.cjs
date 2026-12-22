const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');
const {found: find} = require('./helpers/name-scan.cjs');

const MARKS = ['Zyzzyva-marker', 'Quokka-marker'];
const found = dir => find(dir, MARKS);
test('a protected project\'s name is in no file or file name, and shows only where it is unlocked', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 600000,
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

  // A second data folder: an ordinary project that gets a password and loses it again, outside the watched documents folder and
  // inside it; then one whose window quits while the password is being set.
  const data = path.join(root, 'data');
  const workspaces = require('../src/main/workspaces.cjs');
  const ordinary = async (folder, origin) => {
    for (const name of ['data', 'documents', 'tmp']) { fs.rmSync(path.join(root, name), {recursive: true}); fs.mkdirSync(path.join(root, name)); }
    for (const key of ['NOTEMIND_ORIGIN', 'NOTEMIND_WORKSPACE_STARTED']) delete process.env[key];
    fs.mkdirSync(folder, {recursive: true});
    const file = path.join(folder, 'Ordinary plans.nmpr');
    await require('../src/archive/nm-project.cjs').writeNew(file);
    fs.writeFileSync(path.join(data, 'workspace.json'), JSON.stringify(await workspaces.readProject(file, {id: workspaces.idFor(file)})));
    Object.assign(process.env, {NOTEMIND_NAME_FOLDER: folder, NOTEMIND_DATA: data, NOTEMIND_HOME: data, NOTEMIND_WORKSPACES: path.join(data, 'workspaces')});
    if (origin) process.env.NOTEMIND_ORIGIN = origin;
  };
  const clean = after => assert.deepEqual(find(root, ['Ordinary plans'], ['Local Storage']), [], after);
  await ordinary(path.join(root, 'documents'));
  phase('ordinary');
  // The first process's environment says which documents folder a project window watches (project-folder.cjs).
  await ordinary(path.join(data, 'NoteMind'), JSON.stringify({data}));
  phase('ordinary');
  await ordinary(path.join(root, 'documents'));
  phase('lock');
  await ordinary(path.join(data, 'NoteMind'), JSON.stringify({data}));
  phase('quit');
  assert.ok(fs.existsSync(path.join(data, 'NoteMind', 'Protected Project.nmpr')), 'the change finished before the app ended');
  clean('after quitting while the password was set');
  phase('again', {NOTEMIND_WORKSPACE_STARTED: String(process.hrtime.bigint())});
  clean('after one more start');
});
