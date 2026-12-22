// Runs the hidden app check of what the editor saves (test/markdown-fixes-app.cjs).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('typing in a note or a Markdown file saves everything else as it was', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 100000,
}, () => {
  const {run, result} = hiddenCheck('markdown-fixes-app', 90000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
});
