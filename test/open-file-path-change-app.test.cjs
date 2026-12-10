const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('renaming, moving or trashing an open note keeps its edits in the file and leaves no working copy or dialog behind', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 110000,
}, () => {
  const {run, result} = hiddenCheck('open-file-path-change-app', 100000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state) + '\n' + JSON.stringify(result.dialogsSeen) + '\n' + JSON.stringify(result.live));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 20);
});
