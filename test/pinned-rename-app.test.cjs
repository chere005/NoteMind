const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Rename… on a pinned row keeps the file extension and the open tab still saves', {
  skip: !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app',
  timeout: 80000,
}, () => {
  const {run, result} = hiddenCheck('pinned-rename-app', 75000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state) + '\n' + JSON.stringify(result.files));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 8);
});
