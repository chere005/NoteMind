const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hiddenCheck } = require('./helpers/hidden-check.cjs');

test('direct ink and Wacom Save both edit the original docked cell', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const { run, result } = hiddenCheck('docked-drawing-app', 80000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, [result.error, JSON.stringify(result.state)].filter(Boolean).join('\n'));
  assert.equal(run.status, 0);
  assert.equal(result.pictures.length, 4);
});
