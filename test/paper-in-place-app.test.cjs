const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('in-place paper cleanup keeps the selected scan in its Notepad through preview, save and Undo', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 70000,
}, () => {
  const {run, result} = hiddenCheck('paper-in-place-app', 55000);
  assert.ok(result, 'The check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.equal(run.status, 0);
  assert.deepEqual(result.consoleErrors, []);
  for (const name of ['paper-menu-light', 'paper-settings-light', 'paper-settings-dark']) {
    assert.ok(fs.existsSync(path.join(result.root, name + '.png')), name + ' capture exists');
  }
});
