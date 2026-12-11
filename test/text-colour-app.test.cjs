const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hiddenCheck } = require('./helpers/hidden-check.cjs');

test('palette colours and text colour render, apply and save in light and dark, and Markdown mode has none', {
  timeout: 150000,
}, () => {
  const { run, result } = hiddenCheck('text-colour-app', 140000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.ok(result.pictures.length >= 3);
});
