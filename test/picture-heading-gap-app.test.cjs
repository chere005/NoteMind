// Runs the hidden app check of caret gaps beside pictures (test/picture-heading-gap-app.cjs): real clicks between a
// picture and a heading, quote, list, code block, table or timeline open a Body line; a Body paragraph keeps the
// click; ArrowUp/ArrowDown stop there; clicks on the picture or timeline still select it.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('a click between a picture and a heading or other non-Body block opens a Body line in the real editor', {
  skip: process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app',
  timeout: 150000,
}, () => {
  const {run, result} = hiddenCheck('picture-heading-gap-app', 120000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 60, 'every step ran: ' + result.checks.length);
  assert.equal(result.pictures.length, 4);
});
