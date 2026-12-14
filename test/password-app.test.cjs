const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a password protects a Notepad and a project, locks after eight hours and leaves no plain text', {timeout: 125000}, () => {
  const {run, result} = hiddenCheck('password-app', 120000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 30);
});
