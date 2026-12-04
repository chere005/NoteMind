const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hiddenCheck } = require('./helpers/hidden-check.cjs');

test('Notepad callouts stay legible in both themes without losing their Markdown type', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 60000,
}, () => {
  const { run, result } = hiddenCheck('callout-appearance', 50000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.pictures.length, 2);
});
