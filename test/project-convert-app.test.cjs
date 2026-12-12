const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a linking project converts at its first save inside the app, and a dropped .nm is imported', {
  skip: !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app',
  timeout: 105000,
}, () => {
  const {run, result} = hiddenCheck('project-convert-app', 100000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 8);
});
