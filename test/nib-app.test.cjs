// Runs the hidden app check of the fountain pen's Nib submenu (test/nib-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the Nib submenu shapes new fountain strokes, previews live and is remembered', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 180000,
}, () => {
  const {run, result} = hiddenCheck('nib-app', 150000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 14, 'every step ran: ' + result.checks.length);
});
