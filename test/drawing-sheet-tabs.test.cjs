const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hiddenCheck } = require('./helpers/hidden-check.cjs');

test('Drawing tabs match Notepad tabs in both appearances and retain tab interactions', {
  skip: !['darwin', 'win32'].includes(process.platform) && 'the hidden app check needs a desktop',
  timeout: 60000,
}, () => {
  const { run, result } = hiddenCheck('drawing-sheet-tabs', 50000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.shots.length, 2);
});
