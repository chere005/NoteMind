const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Save As and exports of a project note start beside the project file, and the note never enters Recent files', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 65000,
}, () => {
  const {run, result} = hiddenCheck('project-note-save-as-app', 60000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 5);
});
