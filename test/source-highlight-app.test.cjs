const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the Markdown source view is coloured like the rendered page, lines up with the text and stays fast', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 900000,
}, t => {
  const {run, result} = hiddenCheck('source-highlight-app', 895000);   // the check ends itself; its waits for quiet time come on top
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length + result.skipped.length >= 23, 'every check ran: ' + result.checks.length);
  if (result.skipped.length) t.skip(result.skipped.join('; '));
});
