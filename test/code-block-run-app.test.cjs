// Runs the hidden app check of code blocks running inline (test/code-block-run-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Python and C code blocks run inline and their output is never saved', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 150000,
}, () => {
  const {run, result} = hiddenCheck('code-block-run-app', 140000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(result.pictures.length, 2);
});
