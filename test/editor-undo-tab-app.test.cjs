// Runs the hidden app check of Undo/Redo caret placement, typing undo steps and Tab in the rich editor (test/editor-undo-tab-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Undo and Redo keep the caret at the change, typing undoes a run at a time, Tab stays in the note', {
  timeout: 150000,
}, () => {
  const {run, result} = hiddenCheck('editor-undo-tab-app', 140000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
});
