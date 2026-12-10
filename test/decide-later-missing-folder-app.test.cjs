const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Decide Later shows one dialog and a status line; a missing project folder is a dimmed row, not an error', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 65000,
}, () => {
  const {run, result} = hiddenCheck('decide-later-missing-folder-app', 60000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state) + '\n' + JSON.stringify(result.dialogsSeen));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 7);
});
