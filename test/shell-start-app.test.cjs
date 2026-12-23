// Runs the hidden app check test/shell-start-app.cjs once per case.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

const skip = !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app';
function run(scenario, look = () => {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-shell-start-'));
  process.env.SHELL_START_SCENARIO = scenario; process.env.SHELL_START_ROOT = root;
  try {
    const {run: child, result} = hiddenCheck('shell-start-app', 70000);
    assert.ok(result, 'the check wrote no report: ' + (child.stderr || child.error || '').toString().slice(0, 600));
    assert.equal(result.scenario, scenario);
    assert.equal(result.ok, true, result.error);
    assert.equal(child.status, 0);
    look(root);
    return result;
  } finally { delete process.env.SHELL_START_SCENARIO; delete process.env.SHELL_START_ROOT; try { fs.rmSync(root, {recursive: true, force: true, maxRetries: 10}); } catch {} }
}

test('files opened together all open, menu shortcuts on Welcome act where they can be seen, and a file asked for during Quit opens after it', {skip, timeout: 90000}, () => {
  let late;
  const result = run('files', root => { late = path.join(root, 'Late.md'); assert.deepEqual(fs.readdirSync(path.join(root, 'home', 'open-windows')), [], 'an ended NoteMind is no longer counted'); });
  assert.ok(result.checks.includes('Close Tab on Welcome closes Welcome'), result.checks.join('; '));
  assert.deepEqual(result.relaunched?.map(options => options.args), [['the app', late]], 'started once');
});

test('a recent file whose drive is away is said to be on a drive that is not connected, and the automatic check shows what another window set', {skip, timeout: 90000}, () => {
  assert.equal(run('recent').code, 0);
});
test('a project opened again while its closed window still saves opens after it', {skip, timeout: 90000}, () => {
  const result = run('project');
  assert.deepEqual(result.checks, ['the page is ready', 'its window is gone']);
  assert.deepEqual(result.relaunched?.map(options => options.args), [['the app']], 'started once');
});

test('Restart and Install on a Mac ends NoteMind instead of going back to Welcome', {skip, timeout: 90000}, () => {
  const result = run('squirrel');
  assert.equal(result.code, 0);
});

test('Restart and Install on Windows starts the installer only when everything is saved', {skip: process.platform !== 'win32' && 'the installer is the Windows one', timeout: 90000}, () => {
  const result = run('restart');
  assert.match(result.asked.at(-1), /99\.0\.0 is ready to install/);
  assert.deepEqual(result.steps, ['saving', 'saved', 'installer true true']);
});
