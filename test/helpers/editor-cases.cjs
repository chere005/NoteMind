// Runs one hidden editor check (a driver made with test/helpers/editor-page.cjs) and reports each of its cases on its own.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./hidden-check.cjs');

module.exports = (name, title) => test(title, {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 260000,
}, async t => {
  const {run, result} = hiddenCheck(name, 250000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  for (const item of result.cases) await t.test(item.name, () => assert.equal(item.ok, true, item.error));
  assert.equal(result.error, undefined);
  assert.equal(result.ok, true);
  assert.equal(run.status, 0);
});
