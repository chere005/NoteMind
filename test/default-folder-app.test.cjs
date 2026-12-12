const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the Default Workspace shows everything in its own folder, picks up new files, and keeps removed items out', {
  skip: !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app',
  timeout: 75000,
}, () => {
  const {run, result} = hiddenCheck('default-folder-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state) + '\n' + JSON.stringify(result.dialogsSeen));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 25);
});
