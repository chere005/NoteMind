// Runs the hidden check of the picture display worker in Chromium (test/image-display-app.cjs): the worker starts under the note
// window's Content Security Policy, display copies keep Display P3 and sRGB colours, and an EXIF-rotated photo is turned once.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('display copies keep wide colour and are turned once, from a worker the note window may start', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 90000,
}, () => {
  const {run, result} = hiddenCheck('image-display-app', 60000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.equal(result.checks.stats.made, 4);
});
