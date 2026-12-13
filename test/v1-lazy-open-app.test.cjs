const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a version 1 note of 30 photos opens without reading them, reads only those near the view, and saves them all byte for byte', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const {run, result} = hiddenCheck('v1-lazy-open-app', 80000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 5);
});
