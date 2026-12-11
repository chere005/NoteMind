// Runs the hidden app check of editing keys in code blocks (test/code-block-keys-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('code blocks pair brackets, take Cmd+D occurrences and run on Shift+Enter', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 150000,
}, () => {
  const {run, result} = hiddenCheck('code-block-keys-app', 140000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(result.pictures.length, 2);
});
