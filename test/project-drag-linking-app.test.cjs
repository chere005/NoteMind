const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('attached files and search results drag in the Default Workspace sidebar', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 95000,
}, () => {
  const {run, result} = hiddenCheck('project-drag-linking-app', 90000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 12);
});
