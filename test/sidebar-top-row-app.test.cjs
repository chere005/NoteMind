const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

const skip = !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app';

test('the Default Workspace main section ends with a New Notepad row that makes an unfiled draft', {skip, timeout: 75000}, () => {
  const {run, result} = hiddenCheck('sidebar-top-row-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 18);
});

test('a container project root ends with a New Notepad row that makes a root note', {skip, timeout: 75000}, () => {
  const {run, result} = hiddenCheck('sidebar-top-row-project-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 10);
});
