const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the lock beside protected Notepads shows in the sidebar, tabs, Notepads list, Open Recent, Welcome and project name, and follows a password set or removed', {timeout: 125000}, () => {
  const {run, result} = hiddenCheck('lock-icon-app', 120000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 30);
  assert.deepEqual(result.dialogs, []);
});
