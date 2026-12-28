const {test} = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const {hiddenCheck} = require('./helpers/hidden-check.cjs');

test('the app says that a read-only note does not hold what is typed, and offers Save As when it quits', {
  skip: ['win32', 'darwin'].includes(process.platform) ? false : 'the hidden app check needs the desktop app',
  timeout: 720000,
}, async () => {
  const {run, result} = hiddenCheck('files-fixes-read-only-app', 70000);
  assert.ok(result, 'the check wrote no report: ' + (run.stderr || run.error || '').toString().slice(0, 600));
  assert.equal(result.ok, true, result.error);
  assert.match((await require('../src/archive/nm-document.cjs').read(path.join(result.root, 'Kept.nm'))).text, /TYPED/);
  const locked = path.join(result.root, 'Documents', 'NoteMind', 'Locked.nm');
  assert.doesNotMatch((await require('../src/archive/nm-document.cjs').read(locked)).text, /TYPED/);
  fs.chmodSync(locked, 0o644);
});
