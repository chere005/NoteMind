'use strict';

// NoteMind's own window processes (a project window, the Welcome hand-off) start visible. On Windows `windowsHide: true` puts
// SW_HIDE in the child's STARTUPINFO, and Windows applies it to that process's first ShowWindow even when the window asks for a
// normal show: the window never appeared until the project was opened a second time. Only test launchers set
// NOTEMIND_TEST_HIDE_WINDOWS=1 (inherited through the environment), so test windows stay off screen; normal use never sets it.
const windowProcessHidden = (env = process.env) => env.NOTEMIND_TEST_HIDE_WINDOWS === '1';

// What a new NoteMind window process runs. On Linux an AppImage runs from a mount that lives only as long as the process the
// AppImage started, and its AppRun decides whether Chromium's sandbox can run (--no-sandbox where user namespaces are off), so
// a new process starts the AppImage itself rather than the Electron binary inside the mount.
const selfExecutable = ({env = process.env, execPath = process.execPath, platform = process.platform} = {}) =>
  platform === 'linux' && typeof env.APPIMAGE === 'string' && env.APPIMAGE.startsWith('/') ? env.APPIMAGE : execPath;

module.exports = {windowProcessHidden, selfExecutable};
