// Runs the hidden app check of inserting writing from the drawing pane (test/writing-insert-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Insert brings only the writing, with no paper or box, and keeps it that way', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const {run, result} = hiddenCheck('writing-insert-app', 80000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.pictures.length, 2);
});
