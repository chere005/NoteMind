// Runs the hidden app check of heading sizes (test/heading-size-app.cjs): joined, dropped and split lines, and which heading a change hits.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('text keeps the size of its heading or body style through every edit', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 100000,
}, () => {
  const {run, result} = hiddenCheck('heading-size-app', 90000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
});
