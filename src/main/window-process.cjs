'use strict';

const fs = require('node:fs');
const path = require('node:path');

// NoteMind's own window processes (a project window, the Welcome hand-off) start visible. On Windows `windowsHide: true` puts
// SW_HIDE in the child's STARTUPINFO, and Windows applies it to that process's first ShowWindow even when the window asks for a
// normal show: the window never appeared until the project was opened a second time. Only test launchers set
// NOTEMIND_TEST_HIDE_WINDOWS=1 (inherited through the environment), so test windows stay off screen; normal use never sets it.
const windowProcessHidden = (env = process.env) => env.NOTEMIND_TEST_HIDE_WINDOWS === '1';

const realPath = file => { try { return fs.realpathSync(file); } catch { return file; } };
const within = (dir, file) => { const relative = path.relative(dir, file); return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative); };

/**
 * The AppImage file this process runs from, or null. The AppImage runtime sets APPIMAGE (the file) and APPDIR (its mount or
 * extracted folder), and every child process inherits both, including other programs started from an AppImage terminal or
 * editor. So the variables count only when this executable lives inside APPDIR, and APPIMAGE is outside it: AppRun run from
 * an extracted squashfs-root points APPIMAGE at itself, which is not a file the updater may replace.
 */
function ownAppImage({env = process.env, execPath = process.execPath, resolve = realPath} = {}) {
  const file = env.APPIMAGE, dir = env.APPDIR;
  if (typeof file !== 'string' || typeof dir !== 'string' || !path.isAbsolute(file) || !path.isAbsolute(dir) || file.includes('\0')) return null;
  const mount = resolve(dir);
  if (!within(mount, resolve(execPath))) return null;
  if (within(mount, resolve(file)) || resolve(file) === mount) return null;
  return file;
}

const RELEASE_NAME = /^NoteMind-(\d+)\.(\d+)\.(\d+)-linux-([A-Za-z0-9_]+)\.AppImage$/;
const newer = (a, b) => { for (let index = 1; index <= 3; index++) if (Number(a[index]) !== Number(b[index])) return Number(a[index]) > Number(b[index]); return false; };

/**
 * The AppImage a new NoteMind process should start. electron-updater deletes the running AppImage and, when its name carries a
 * version (NoteMind-3.0.0-linux-x86_64.AppImage), moves the update in under the new version's name; NoteMind processes that were
 * already running keep the old name in APPIMAGE. When that file is gone, the newest release-named AppImage for the same CPU in
 * the same folder (newer than the deleted one) is the update; with none, null.
 */
function currentAppImage({env = process.env, execPath = process.execPath, exists = fs.existsSync, readdir = fs.readdirSync, resolve = realPath} = {}) {
  const file = ownAppImage({env, execPath, resolve});
  if (!file) return null;
  if (exists(file)) return file;
  const old = RELEASE_NAME.exec(path.basename(file));
  if (!old) return null;
  let best = null;
  let entries = [];
  try { entries = readdir(path.dirname(file)); } catch { return null; }
  for (const name of entries) {
    const found = RELEASE_NAME.exec(String(name));
    if (found && found[4] === old[4] && newer(found, best || old)) best = found;
  }
  const next = best && path.join(path.dirname(file), best[0]);
  return next && exists(next) ? next : null;
}

// What a new NoteMind window process runs. On Linux an AppImage runs from a mount that lives only as long as the process the
// AppImage started, and its AppRun decides whether Chromium's sandbox can run (--no-sandbox where user namespaces are off), so
// a new process starts the AppImage itself rather than the Electron binary inside the mount. When no AppImage file can be
// found (not an AppImage, or an update removed it and left none), the binary inside this process's own mount still starts.
const selfExecutable = ({env = process.env, execPath = process.execPath, platform = process.platform, exists, readdir, resolve} = {}) =>
  (platform === 'linux' && currentAppImage({env, execPath, exists, readdir, resolve})) || execPath;

module.exports = {windowProcessHidden, selfExecutable, ownAppImage, currentAppImage};
