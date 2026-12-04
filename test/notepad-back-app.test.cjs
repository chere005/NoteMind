const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('Notepad Back follows the editor’s visit history through links, tabs and the sidebar', {
  skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
  timeout: 65000,
}, () => {
  const {run, result} = hiddenCheck('notepad-back-app', 58000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
  assert.equal(run.status, 0);
  assert.ok(result.checks.length >= 12);
  for (const theme of ['light', 'dark']) {
    assert.ok(fs.existsSync(path.join(result.root, `notepad-back-${theme}.png`)), `${theme} capture exists`);
  }
});
