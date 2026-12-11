// Runs the hidden app check of preview tabs (test/preview-tab-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a sidebar click opens a preview tab that stays only once kept', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 100000,
}, () => {
  const {run, result} = hiddenCheck('preview-tab-app', 90000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.pictures.length, 2);
});
