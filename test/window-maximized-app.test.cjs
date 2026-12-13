// Runs the hidden app check test/window-maximized-app.cjs once per case: a window closed maximized comes back maximized.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

const skip = !['win32', 'darwin'].includes(process.platform) && 'the hidden app check needs the desktop app';
const run = scenario => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-window-max-'));
  process.env.WINDOW_MAX_SCENARIO = scenario; process.env.WINDOW_MAX_ROOT = root;
  try { return hiddenCheck('window-maximized-app', 70000); } finally { delete process.env.WINDOW_MAX_SCENARIO; delete process.env.WINDOW_MAX_ROOT; try { fs.rmSync(root, {recursive: true, force: true, maxRetries: 10}); } catch {} }
};
for (const [scenario, title, checks] of [
  ['shown', 'a window closed maximized opens maximized and closing saves the state with its normal bounds', 3],
  ['welcome', 'a window waiting hidden behind Welcome is maximized only when it is first shown', 3],
  ['old', 'a window.json without the maximized field never maximizes', 3],
  ['detached', 'a saved maximized state is ignored with its bounds when that screen is gone', 1],
  ['hidden-process', 'a window process started hidden for a test never maximizes', 1],
]) test(title, {skip, timeout: 80000}, () => {
  const {run: child, result} = run(scenario);
  assert.ok(result, 'the check wrote no report: ' + (child.stderr || child.error || '').toString().slice(0, 600));
  assert.equal(result.scenario, scenario);
  assert.equal(result.ok, true, result.error);
  assert.equal(child.status, 0);
  assert.equal(result.checks.length, checks);
});
