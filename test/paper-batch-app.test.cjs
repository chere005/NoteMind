const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('batch paper cleanup previews shared settings and highlight pickup across pages, and undoes them together', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 70000,
}, () => {
  const {run, result} = hiddenCheck('paper-batch-app', 55000);
  assert.ok(result, 'The check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.deepEqual(result.consoleErrors, []);
  for (const theme of ['light', 'dark']) {
    assert.ok(fs.existsSync(path.join(result.root, `paper-batch-${theme}.png`)), theme + ' capture exists');
  }
});
