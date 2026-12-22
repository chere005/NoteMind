// Runs the hidden app check of a .md file's PDF and Word export (test/export-fixes-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the app exports a .md file to PDF and Word as plain Markdown and names the picture it cannot include', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 100000,
}, () => {
  const {run, result} = hiddenCheck('export-fixes-app', 90000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
});
