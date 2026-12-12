const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the Default Workspace watches its folder even when the folder is created after launch', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 75000,
}, () => {
  const {run, result} = hiddenCheck('default-folder-late-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.dialogsSeen));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 3);
});
