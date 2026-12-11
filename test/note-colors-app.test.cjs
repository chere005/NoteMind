// Runs the hidden app check of automatic note colours (test/note-colors-app.cjs) in light and dark.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('headings and markers take the note\'s automatic colour, display only', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const {run, result} = hiddenCheck('note-colors-app', 80000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.pictures.length, 2);
});
