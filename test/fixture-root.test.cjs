const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {fixtureRoot} = require('./helpers/fixture-root.cjs');
const {skipWithoutSymlinks} = require('./helpers/symlinks.cjs');

test('desktop fixtures have distinct physical paths through a linked report folder', {
  skip: skipWithoutSymlinks(),
}, t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-reports-'));
  t.after(() => fs.rmSync(temp, {recursive: true, force: true}));
  const reports = path.join(temp, 'reports'), link = path.join(temp, 'link');
  fs.mkdirSync(reports);
  fs.symlinkSync(reports, link, 'dir');
  const first = fixtureRoot('notepad', link);
  assert.equal(first, fs.realpathSync(first));
  assert.equal(path.dirname(first), fs.realpathSync(reports));
  assert.notEqual(first, fixtureRoot('notepad', link));
});
