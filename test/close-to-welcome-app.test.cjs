// Runs the hidden app check test/close-to-welcome-app.cjs: closing the last window returns to the Welcome screen
// (to switch project) rather than quitting; Quit still quits.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('closing the last window goes back to the Welcome screen and Quit still quits', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const {run, result} = hiddenCheck('close-to-welcome-app', 75000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.checks.length, 6);
});
