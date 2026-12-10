// Runs the hidden app check test/project-window-close-app.cjs: a project window's process ends when its window closes.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('closing a project window ends its process and opens no Welcome window', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 60000,
}, () => {
  const {run, result} = hiddenCheck('project-window-close-app', 50000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.checks.length, 1);
});
