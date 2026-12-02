// Runs the hidden app check of timeline blocks in the editor (test/timeline-editor-app.cjs): the Insert menu entry,
// the editor popup, insertion at the caret, the caret after editing, Backspace/Delete beside a graphic and caret gaps.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('timeline blocks behave in the real editor', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 120000,
}, () => {
  const {run, result} = hiddenCheck('timeline-editor-app', 100000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 49, 'every step ran: ' + result.checks.length);
});
