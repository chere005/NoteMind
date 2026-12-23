'use strict';
// Windows and Linux updates, through electron-updater and the feed electron-builder writes beside each build: latest.yml for
// the NSIS installer, latest-linux.yml (x86_64) and latest-linux-arm64.yml (arm64) for the AppImages.
//
// Trust: neither the Windows installer (no Authenticode certificate, by the owner's decision) nor the AppImage is signed, so an
// update is as trustworthy as HTTPS to GitHub plus the sha512 in the feed, which electron-updater checks against the download
// and refuses on a mismatch. This module adds the same version rules as the Mac updater (never an older or equal version,
// never a pre-release) and the same behaviour: quiet background checks, a restart prompt, Help > Check for Updates, a
// rate-limit back-off. On Linux only a copy running from its AppImage updates (electron-updater replaces the AppImage file);
// a portable folder or a source checkout never checks. The unit tests drive it with a fake electron-updater.
//
// Windows: the installer ends every NoteMind process it finds about a second after it starts, whether it has saved or not
// (electron-builder's CHECK_APP_RUNNING), and every project window is a process of its own. So the last NoteMind process starts the
// installer as it ends, with everything saved (installAtQuit), and one that ends before that leaves the update to it (handOver).
// electron-updater's own quitAndInstall starts the installer first and quits after.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { parseVersion, compareVersions } = require('./updater.cjs');
const { ownAppImage, currentAppImage, selfExecutable } = require('./window-process.cjs');
const { mainEnvironment } = require('./welcome-handoff.cjs');

const FIRST_CHECK_MS = 30 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const STEP_MS = 15 * 60 * 1000; // timers stop while the computer sleeps, so the wait is taken in steps against the clock

function readAutomatic(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).automatic !== false;
  } catch {
    return true;
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value) + '\n');
  fs.renameSync(temp, file);
}

/** The sha512 of a file as the feed writes it. Read at once, because nothing waits for a process that ends. */
function sha512Of(file) {
  const hash = crypto.createHash('sha512'), block = Buffer.allocUnsafe(4 * 1024 * 1024), fd = fs.openSync(file, 'r');
  try { for (let size; (size = fs.readSync(fd, block)) > 0;) hash.update(block.subarray(0, size)); } finally { fs.closeSync(fd); }
  return hash.digest('base64');
}

// As electron-updater starts it: silent, so there is no window to hide, and it outlives this process.
const startInstaller = (file, args) => spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: false }).on('error', () => {}).unref(); // windows-hide: not needed (a silent installer, started as electron-updater starts it)

const statusOf = error => Number(error?.statusCode ?? error?.status ?? 0);
const isMissingFeed = error => error?.code === 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND' || statusOf(error) === 404;

/** Whether this copy can update itself, and what Help > Check for Updates says when it cannot. */
function updateSupport({ platform, arch, app, resourcesPath, exists, env, execPath = process.execPath, resolve }) {
  // Only an installed build has app-update.yml in its resources: the NSIS install on Windows, the AppImage on Linux.
  const feedFile = !!app.isPackaged && !!resourcesPath && exists(path.join(resourcesPath, 'app-update.yml'));
  if (platform === 'linux') {
    // electron-updater replaces the file APPIMAGE names, so it must be this copy's own AppImage (not one inherited from another
    // AppImage program, not AppRun in an extracted folder) and still be there.
    const own = ownAppImage({ env, execPath, resolve });
    const appImage = !!own && exists(own);
    return { supported: (arch === 'x64' || arch === 'arm64') && appImage && feedFile, unsupported: 'NoteMind updates itself when it runs from its AppImage.' };
  }
  return { supported: arch === 'x64' && feedFile, unsupported: 'Updates are checked by the installed NoteMind app.' };
}

function createElectronUpdater({
  app,
  dialog,
  getWindow = () => null,
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  execPath = process.execPath,
  resolve,
  resourcesPath = process.resourcesPath,
  exists = fs.existsSync,
  readdir,
  loadAutoUpdater = () => require('electron-updater').autoUpdater,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  prefsFile = path.join(app.getPath('userData'), 'updates.json'),
  othersRunning = () => false, // another NoteMind process runs or is about to; one that closed its window may still be saving
  runInstaller = startInstaller,
  mayCheck = () => true, // this process is the one that looks for updates (every project window is a process of its own)
  log = () => {},
}) {
  const { supported, unsupported } = updateSupport({ platform, arch, app, resourcesPath, exists, env, execPath, resolve });
  let automatic = readAutomatic(prefsFile);
  let unsaved = false; // the setting made in this window could not be written, so it stands in this window only
  let autoUpdater = null;
  let running = null;
  let ready = null;
  let declined = null;
  let timer = null;
  let started = false;
  let disposed = false;
  let backoffUntil = 0;
  let restarting = false; // the installer starts NoteMind again
  let welcomeStarted = false;
  let earlier; // when the update in waitingFile was left, if that was before this NoteMind started
  const waitingFile = path.join(path.dirname(prefsFile), 'update-waiting.json');

  const parent = () => {
    const window = getWindow();
    return window && !window.isDestroyed() ? window : undefined;
  };
  const say = options => {
    const window = parent();
    return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options);
  };
  const note = (message, detail) => say({ type: 'info', buttons: ['OK'], defaultId: 0, message, detail });

  function engine() {
    if (autoUpdater) return autoUpdater;
    autoUpdater = loadAutoUpdater();
    autoUpdater.autoDownload = false;
    // Later installs when NoteMind next quits: electron-updater does it on Linux, installAtQuit on Windows.
    autoUpdater.autoInstallOnAppQuit = platform !== 'win32';
    // Two windows can have the same download. Once the other one has put it in place, a second install would only delete the
    // AppImage: electron-updater removes the old file before it finds the download gone.
    if (platform === 'linux') app.once('quit', () => { if (ready && !there(ready)) autoUpdater.autoInstallOnAppQuit = false; });
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = null;
    return autoUpdater;
  }

  // Linux: electron-updater's own relaunch (isForceRunAfter) starts the new AppImage while this process still holds the
  // single-instance lock and is still saving in will-quit, so the new copy finds the lock taken and quits. Instead install
  // without running anything (AppRun exits at once under APPIMAGE_EXIT_AFTER_INSTALL) and let Electron's relauncher start the
  // new AppImage after this process has exited. The update may arrive under a new file name (the name carries the version).
  function installAppImage(updater) {
    let target = ownAppImage({ env, execPath, resolve });
    let failure = null;
    const renamed = file => { target = file; };
    const failed = error => { failure = error instanceof Error ? error : new Error(String(error)); };
    updater.on('appimage-filename-updated', renamed);
    updater.on('error', failed);
    try {
      updater.quitAndInstall(true, false);
    } finally {
      updater.removeListener('appimage-filename-updated', renamed);
      updater.removeListener('error', failed);
    }
    if (failure) throw failure;
    if (target) app.relaunch({ execPath: target, args: [] });
  }

  /** Whether the downloaded file is still where it was put. Another NoteMind process can have used or replaced it. */
  const there = update => !update.file || exists(update.file);
  /** Linux: whether another NoteMind window has put the new AppImage in place of the one this window runs from. */
  const replaced = () => {
    const current = currentAppImage({ env, execPath, exists, readdir, resolve });
    return !!ready && !there(ready) || !!current && current !== ownAppImage({ env, execPath, resolve });
  };

  // The update that another NoteMind process left for the last one to install. One that is no newer than this app, or whose
  // installer is gone, is dropped.
  function waiting() {
    let left;
    try { left = JSON.parse(fs.readFileSync(waitingFile, 'utf8')); } catch { return null; }
    if (compareVersions(left?.version, app.getVersion()) > 0 && typeof left.file === 'string' && typeof left.sha512 === 'string' && exists(left.file)) return left;
    dropWaiting();
    return null;
  }
  function dropWaiting() {
    try { fs.rmSync(waitingFile, { force: true }); } catch { /* it is judged again at the next quit */ }
  }
  function handOver() {
    if (!ready?.file || !ready.sha512 || !there(ready)) return;
    try {
      writeJson(waitingFile, { ...ready, at: now() });
      log(`${ready.version} installs when the last NoteMind window closes`);
    } catch (error) {
      log(`could not leave the update to the other windows: ${error.message}`);
    }
  }
  const intact = update => { try { return sha512Of(update.file) === update.sha512; } catch { return false; } };

  /** Windows: the update to install as this process ends, or null, also while another NoteMind process runs. */
  function atLastQuit() {
    if (othersRunning()) return null;
    if (ready && there(ready)) return ready;
    // A NoteMind that only passed its files on to a running one ends at once, perhaps while that one still starts.
    const left = started && waiting();
    return left && intact(left) ? left : null;
  }

  // Windows, as this process ends, with everything saved. Not after a failed exit.
  function installAtQuit(code) {
    if (code) return;
    const update = welcomeStarted ? null : atLastQuit();
    if (!update) return handOver();
    dropWaiting();
    // The installer hands its environment on to the NoteMind it starts, and that is the main one.
    if (env.NOTEMIND_WORKSPACE_STARTED) {
      const main = mainEnvironment(env);
      for (const key of Object.keys(env)) if (!(key in main)) delete env[key];
      Object.assign(env, main);
    }
    try {
      if (update === ready) engine().install(true, restarting);
      else runInstaller(update.file, ['--updated', '/S', ...(restarting ? ['--force-run'] : [])]);
    } catch (error) {
      log(`install failed: ${error.message}`);
    }
  }
  if (platform === 'win32' && supported) app.once('quit', (_event, code) => installAtQuit(code));

  // Windows, for a process about to end whose last act would be to start the Welcome screen: true when the installer runs at
  // this quit. It then starts NoteMind itself, and a Welcome screen started now would be ended by it. When the answer is no,
  // the Welcome screen starts and the installer does not.
  function installsAtQuit() {
    if (platform !== 'win32' || !supported) return false;
    restarting = !!atLastQuit();
    welcomeStarted = !restarting;
    return restarting;
  }

  function install() {
    try {
      if (platform === 'linux' && replaced()) {
        app.relaunch({ execPath: selfExecutable({ env, execPath, platform, exists, readdir, resolve }), args: [] });
        app.quit();
      } else if (platform === 'linux') installAppImage(engine());
      else if (othersRunning()) {
        void note('Close the other NoteMind windows first.', 'The update installs when the last NoteMind window closes. To restart now, close the others and choose Check for Updates again.');
        return false;
      } else {
        restarting = true;
        app.quit();
      }
      return true;
    } catch (error) {
      log(`install failed: ${error.message}`);
      void say({ type: 'warning', buttons: ['OK'], defaultId: 0, message: 'NoteMind could not install the update.', detail: error.message });
      return false;
    }
  }

  async function offerRestart() {
    if (!ready) return;
    declined = ready.version;
    const answer = await say({
      type: 'info',
      buttons: ['Restart and Install', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `NoteMind ${ready.version} is ready to install.`,
      detail: 'NoteMind saves your work, restarts and opens the new version. Choose Later and it installs when you next quit NoteMind.',
    });
    if (answer.response === 0) install();
  }

  function limited(error, manual) {
    backoffUntil = now() + 60 * 60 * 1000;
    log(`rate limited (${statusOf(error)}); not asking again until ${new Date(backoffUntil).toISOString()}`);
    return manual
      ? note('GitHub is limiting update checks right now.', `NoteMind will ask again after ${new Date(backoffUntil).toLocaleTimeString()}.`).then(() => ({ status: 'rate-limited', retryAt: backoffUntil }))
      : { status: 'rate-limited', retryAt: backoffUntil };
  }

  async function run(manual) {
    if (platform === 'linux' && !ready && replaced()) {
      if (manual) await note('The update is installed.', 'Close this window and open NoteMind again to use the new version.');
      return { status: 'installed' };
    }
    if (platform === 'win32' && ready && !there(ready)) ready = null; // another window has downloaded a newer one since
    if (ready) {
      if (manual || declined !== ready.version) await offerRestart();
      return { status: 'ready', version: ready.version };
    }
    if (now() < backoffUntil) {
      if (manual) await note('GitHub is limiting update checks right now.', `NoteMind will not ask again until ${new Date(backoffUntil).toLocaleTimeString()}.`);
      return { status: 'rate-limited', retryAt: backoffUntil };
    }
    let result;
    try {
      result = await engine().checkForUpdates();
    } catch (error) {
      if (statusOf(error) === 403 || statusOf(error) === 429) return limited(error, manual);
      if (isMissingFeed(error)) result = null; // a release without this platform's files is simply not an update for us
      else {
        log(`check failed: ${error.message}`);
        if (manual) await note('NoteMind could not check for updates.', error.message);
        return { status: 'error', message: error.message };
      }
    }
    const offered = result?.updateInfo?.version;
    const newer = parseVersion(offered) ? compareVersions(offered, app.getVersion()) : null;
    if (!(newer > 0)) {
      if (manual) await note('NoteMind is up to date.', `Version ${app.getVersion()}`);
      return { status: 'current' };
    }
    log(`downloading ${offered}`);
    if (manual) void note(`NoteMind ${offered} is available.`, 'It downloads in the background and you are asked to restart when it is ready.');
    try {
      const files = await engine().downloadUpdate(), { files: offers, sha512 } = result.updateInfo;
      ready = { version: offered, file: files?.[0], sha512: offers?.find(item => /\.exe$/i.test(item.url))?.sha512 || sha512 };
      log(`downloaded ${offered}`);
      // Another window was told Later and has closed since: that answer stands, and the last window installs it. One from an earlier
      // session does not: somebody who never quits NoteMind (the PC is switched off with it open) was not asked again.
      const left = !manual && platform === 'win32' ? waiting() : null;
      if (left?.version === offered && left.at !== earlier) declined = offered;
      else if (!disposed) await offerRestart();
      return { status: 'ready', version: offered };
    } catch (error) {
      if (statusOf(error) === 403 || statusOf(error) === 429) return limited(error, manual);
      log(`download failed: ${error.message}`);
      if (manual) await note('NoteMind could not download the update.', error.message);
      return { status: 'error', message: error.message };
    }
  }

  function check({ manual = false } = {}) {
    if (!supported) {
      if (manual) void note(unsupported, `This copy is version ${app.getVersion()}.`);
      return Promise.resolve({ status: 'unsupported' });
    }
    if (running) return running;
    running = run(manual).finally(() => { running = null; });
    return running;
  }

  // One file holds the setting for every NoteMind window, so another one may have changed it.
  const isAutomatic = () => (automatic = unsaved ? automatic : readAutomatic(prefsFile));

  // While the setting is off no check runs, but the file is still read: the window that turns it on again may not be the one that checks.
  function schedule(delay) {
    clearTimer(timer);
    timer = null;
    if (disposed || !supported) return;
    const off = !automatic;
    const due = now() + (off ? STEP_MS : Math.max(delay, backoffUntil - now()));
    const wait = () => {
      timer = setTimer(() => {
        timer = null;
        if (now() < due) wait();
        else if (!isAutomatic() || !off && !mayCheck()) schedule(STEP_MS);
        else if (off) schedule(FIRST_CHECK_MS);
        else void check().finally(() => schedule(CHECK_EVERY_MS));
      }, Math.min(due - now(), STEP_MS));
      timer.unref?.();
    };
    wait();
  }

  function start() {
    if (started) return;
    started = true;
    // An update left within the last minute is of this session: opening a project ends the main NoteMind.
    const left = platform === 'win32' && supported ? waiting()?.at : undefined;
    if (!(now() - left >= 0 && now() - left < 60 * 1000)) earlier = left;
    schedule(FIRST_CHECK_MS);
  }

  function setAutomatic(value) {
    automatic = !!value;
    try {
      writeJson(prefsFile, { automatic });
      unsaved = false;
    } catch (error) {
      unsaved = true;
      log(`could not save the update setting: ${error.message}`);
    }
    if (started) schedule(FIRST_CHECK_MS);
  }

  function dispose() {
    disposed = true;
    clearTimer(timer);
    timer = null;
  }

  // Restart and Install was chosen and the quit was given up (Keep editing): a later quit installs without starting NoteMind.
  const quitGivenUp = () => { restarting = false; };

  return { check, start, setAutomatic, dispose, installsAtQuit, quitGivenUp, isAutomatic, isSupported: () => supported };
}

const createWindowsUpdater = options => createElectronUpdater({ ...options, platform: 'win32' });
const createLinuxUpdater = options => createElectronUpdater({ ...options, platform: 'linux' });

module.exports = { createElectronUpdater, createWindowsUpdater, createLinuxUpdater, updateSupport };
