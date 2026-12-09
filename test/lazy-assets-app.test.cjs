const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a note of 30 pictures reads only the pictures near the viewport; scrolling reads more; an edit saves them all', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 70000,
}, () => {
  const {run, result} = hiddenCheck('lazy-assets-app', 60000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 7);
});
