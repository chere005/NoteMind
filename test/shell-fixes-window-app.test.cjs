// Runs the hidden app check test/shell-fixes-window-app.cjs once per case: a window closed while minimized comes back as it was before.
const {test} = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');
const skip = !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app';
for (const [scenario, title, maximized] of [
  ['maximized', 'a maximized window closed while minimized opens maximized again', true],
  ['restored', 'also when it was minimized and shown before', true],
  ['smaller', 'a window that was made smaller before it was minimized does not', false],
]) test(title, {skip, timeout: 80000}, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-window-fix-'));
  Object.assign(process.env, {WINDOW_FIX_SCENARIO: scenario, WINDOW_FIX_ROOT: root});
  try {
    const {run, result} = hiddenCheck('shell-fixes-window-app', 70000);
    assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
    assert.equal(result.ok, true, result.error);
    assert.equal(result.scenario, scenario);
    assert.equal(result.saved.maximized, maximized);
  } finally { delete process.env.WINDOW_FIX_SCENARIO; delete process.env.WINDOW_FIX_ROOT; try { fs.rmSync(root, {recursive: true, force: true, maxRetries: 10}); } catch {} }
});
