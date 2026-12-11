const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hiddenCheck } = require('./helpers/hidden-check.cjs');

test('paper follows the theme: pixels of the editor, the open sheet and the print page in light and dark', {
  skip: process.platform === 'darwin' || process.platform === 'win32' ? false : 'the hidden app check needs the Mac or Windows app',
  timeout: 150000,
}, () => {
  const { run, result } = hiddenCheck('ink-theme-app', 130000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, [result.error, JSON.stringify(result.state)].filter(Boolean).join('\n'));
  assert.equal(run.status, 0);
});
