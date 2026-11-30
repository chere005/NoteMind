'use strict';
// Windows refuses fs.symlink (EPERM) without Developer Mode or admin rights.
// Tests that need a real symbolic link skip there with this reason; on macOS
// and Linux the probe always succeeds (any other failure is thrown), so
// nothing is skipped on those platforms.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const REASON = 'fs.symlink is refused on this Windows account (needs Developer Mode or admin rights)';
let allowed;
function symlinksAllowed() {
  if (allowed !== undefined) return allowed;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-symlink-probe-'));
  try {
    const file = path.join(root, 'file'), folder = path.join(root, 'folder');
    fs.writeFileSync(file, '');
    fs.mkdirSync(folder);
    fs.symlinkSync(file, path.join(root, 'file-link'));
    fs.symlinkSync(folder, path.join(root, 'folder-link'), 'dir');
    allowed = true;
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    allowed = false;
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
  return allowed;
}
/** A node:test `skip` value: false where symlinks work, the reason where they are refused. */
const skipWithoutSymlinks = () => (symlinksAllowed() ? false : REASON);
/** Inside a test: true where its symlink cases can run; otherwise notes the skipped cases on the test and returns false. */
function symlinkCases(t) {
  if (symlinksAllowed()) return true;
  t.diagnostic('symlink cases skipped: ' + REASON);
  return false;
}
module.exports = {symlinksAllowed, skipWithoutSymlinks, symlinkCases, SYMLINK_REASON: REASON};
