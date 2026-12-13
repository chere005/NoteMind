const {test} = require('node:test');
const assert = require('node:assert/strict');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

for (const mode of ['project', 'folders']) {
  test('a drag resting on a collapsed ' + (mode === 'project' ? 'project group' : 'workspace folder') + ' opens it, and it stays open only for a drop inside', {
    skip: process.platform !== 'darwin' && 'the hidden app check needs the Mac app',
    timeout: 95000,
  }, () => {
    process.env.NOTEMIND_DRAG_OPEN = mode;
    let checked;
    try { checked = hiddenCheck('sidebar-drag-open-app', 90000); } finally { delete process.env.NOTEMIND_DRAG_OPEN; }
    const {run, result} = checked;
    assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
    assert.equal(result.ok, true, result.error + '\n' + JSON.stringify(result.state));
    assert.equal(result.mode, mode);
    assert.equal(run.status, 0);
    assert.ok(result.checks.length >= 6);
  });
}
