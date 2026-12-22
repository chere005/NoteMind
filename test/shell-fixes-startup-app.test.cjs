// Runs the hidden app check test/shell-fixes-startup-app.cjs: tabs whose files cannot be read while the app starts.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('notes that cannot be opened at start-up keep their tab, their unsaved text and everything in their files', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 150000,
}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-startup-'));
  process.env.STARTUP_ROOT = root;
  try {
    const {run, result} = hiddenCheck('shell-fixes-startup-app', 130000);
    assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
    assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result, null, 1).slice(0, 4000));
    assert.equal(run.status, 0);
  } finally { delete process.env.STARTUP_ROOT; try { fs.rmSync(root, {recursive: true, force: true, maxRetries: 10}); } catch {} }
});
