const {test} = require('node:test'), assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('after a crash the app lists the text whose file is gone, and a tab says that newer changes wait', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 720000,
}, async () => {
  const {run, result} = hiddenCheck('keep-drafts-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
});
