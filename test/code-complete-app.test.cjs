// Runs the hidden app check of code completion (test/code-complete-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('code blocks and code files complete names from their language engine', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 150000,
}, () => {
  const {run, result} = hiddenCheck('code-complete-app', 140000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(result.pictures.length, 4);
});
