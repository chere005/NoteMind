const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createUpdater} = require('../src/main/updater.cjs');
const {createWindowsUpdater, createLinuxUpdater} = require('../src/main/updater-electron.cjs');

const MOUNT = '/tmp/.mount_NoteMiAbCdEf';
function harness({platform = 'win32', appImage = '/home/user/Applications/NoteMind-1.1.0-linux-x86_64.AppImage', appDir = MOUNT, execPath = MOUNT + '/NoteMind', appImageThere = true, version = '1.1.0', packaged = true, arch = 'x64', hasFeedFile = true, check = async () => ({updateInfo: {version: '1.2.0'}}), download = async () => {}, install = () => {}, answers = [], clock = {time: 1000}} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-win-updater-'));
  const dialogs = [], timers = [], events = [], relaunches = [];
  const engine = Object.assign(new EventEmitter(), {
    installs: [], downloads: 0, checks: 0,
    checkForUpdates() { this.checks++; return check(this.checks); },
    downloadUpdate() { this.downloads++; return download(); },
    quitAndInstall(...args) { this.installs.push(args); install(this, ...args); },
  });
  let loaded = 0;
  const options = {
    app: {getVersion: () => version, isPackaged: packaged, getPath: () => dir, relaunch: options => relaunches.push(options)}, arch, resourcesPath: platform === 'linux' ? MOUNT + '/resources' : 'C:\\NoteMind\\resources',
    env: appImage ? {APPIMAGE: appImage, ...(appDir ? {APPDIR: appDir} : {})} : {}, execPath, resolve: file => file,
    exists: file => (hasFeedFile && file.endsWith('app-update.yml')) || (appImageThere && file === appImage),
    loadAutoUpdater: () => { loaded++; return engine; },
    dialog: {showMessageBox: async (...args) => { dialogs.push(args.at(-1)); return {response: answers.length ? answers.shift() : 0}; }},
    now: () => clock.time, setTimer: (fn, ms) => { const timer = {fn, ms, cleared: false, unref() {}}; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; }, prefsFile: path.join(dir, 'updates.json'), log: message => events.push(message),
  };
  return {updater: (platform === 'linux' ? createLinuxUpdater : createWindowsUpdater)(options), options, engine, dialogs, timers, events, clock, relaunches, loaded: () => loaded};
}

test('createUpdater picks the Windows updater on win32 and never loads electron-updater elsewhere', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-win-pick-'));
  const base = {app: {getVersion: () => '1.1.0', isPackaged: true, getPath: () => dir}, autoUpdater: new EventEmitter(), dialog: {}, prefsFile: path.join(dir, 'u.json')};
  const win = createUpdater({...base, platform: 'win32', arch: 'x64', resourcesPath: undefined});
  assert.equal(win.isSupported(), false, 'no resources path, no app-update.yml: not the installed app');
  const mac = createUpdater({...base, platform: 'darwin', arch: 'arm64'});
  assert.equal(mac.isSupported(), true);
});

test('only the installed x64 app, which has app-update.yml in its resources, checks for updates', async () => {
  for (const options of [{packaged: false}, {arch: 'arm64'}, {arch: 'ia32'}, {hasFeedFile: false}]) {
    const h = harness(options);
    assert.deepEqual(await h.updater.check(), {status: 'unsupported'});
    assert.equal(h.engine.checks, 0);
    assert.equal(h.loaded(), 0, 'electron-updater is not even loaded');
    await h.updater.check({manual: true});
    assert.equal(h.dialogs.length, 1);
    h.updater.start();
    assert.equal(h.timers.length, 0);
  }
});

test('a newer installer is downloaded, then offered; Restart installs silently and relaunches', async () => {
  const h = harness({answers: [0]});
  assert.deepEqual(await h.updater.check(), {status: 'ready', version: '1.2.0'});
  assert.equal(h.engine.downloads, 1);
  assert.equal(h.engine.autoDownload, false);
  assert.equal(h.engine.allowDowngrade, false);
  assert.equal(h.engine.allowPrerelease, false);
  assert.match(h.dialogs[0].message, /1\.2\.0 is ready/);
  assert.deepEqual(h.engine.installs, [[true, true]]);
});

test('Later leaves it to install at quit, and only a manual check asks again', async () => {
  const h = harness({answers: [1, 1]});
  assert.deepEqual(await h.updater.check(), {status: 'ready', version: '1.2.0'});
  assert.equal(h.engine.installs.length, 0);
  assert.equal(h.engine.autoInstallOnAppQuit, true);
  await h.updater.check();
  assert.equal(h.dialogs.length, 1);
  assert.equal(h.engine.checks, 1, 'a downloaded update is not fetched again');
  await h.updater.check({manual: true});
  assert.equal(h.dialogs.length, 2);
});

test('an equal, older, pre-release or unparseable version is never installed', async () => {
  for (const offered of ['1.1.0', '1.0.9', '0.99.0', '1.2.0-beta.1', 'latest', undefined]) {
    const h = harness({check: async () => ({updateInfo: {version: offered}})});
    assert.deepEqual(await h.updater.check(), {status: 'current'}, String(offered));
    assert.equal(h.engine.downloads, 0);
  }
  const none = harness({check: async () => null});
  assert.deepEqual(await none.updater.check(), {status: 'current'});
});

test('a release without Windows files is not an update and not an error', async () => {
  for (const error of [Object.assign(Error('Cannot find latest.yml'), {code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'}), Object.assign(Error('404'), {statusCode: 404})]) {
    const h = harness({check: async () => { throw error; }});
    assert.deepEqual(await h.updater.check({manual: true}), {status: 'current'});
    assert.match(h.dialogs[0].message, /up to date/);
  }
});

test('a checksum mismatch or any other failure is reported only when asked, and nothing installs', async () => {
  const mismatch = Object.assign(Error('sha512 checksum mismatch'), {code: 'ERR_UPDATER_CHECKSUM_MISMATCH'});
  const quiet = harness({download: async () => { throw mismatch; }});
  assert.deepEqual(await quiet.updater.check(), {status: 'error', message: 'sha512 checksum mismatch'});
  assert.equal(quiet.dialogs.length, 0);
  assert.equal(quiet.engine.installs.length, 0);
  const asked = harness({download: async () => { throw mismatch; }});
  await asked.updater.check({manual: true});
  assert.match(asked.dialogs.at(-1).message, /could not download/);
  const offline = harness({check: async () => { throw Error('ENOTFOUND'); }});
  assert.deepEqual(await offline.updater.check(), {status: 'error', message: 'ENOTFOUND'});
});

test('a 403 or 429 backs off for an hour', async () => {
  for (const statusCode of [403, 429]) {
    const h = harness({check: async () => { throw Object.assign(Error('limited'), {statusCode}); }});
    assert.deepEqual(await h.updater.check(), {status: 'rate-limited', retryAt: 1000 + 3600 * 1000});
    await h.updater.check();
    assert.equal(h.engine.checks, 1);
    h.clock.time += 3601 * 1000;
    await h.updater.check();
    assert.equal(h.engine.checks, 2);
  }
  const download = harness({download: async () => { throw Object.assign(Error('limited'), {statusCode: 429}); }});
  assert.equal((await download.updater.check()).status, 'rate-limited');
});

test('the automatic check starts after launch, repeats every six hours, and the setting is remembered', async () => {
  const h = harness({check: async () => null});
  assert.equal(h.updater.isAutomatic(), true);
  h.updater.start();
  assert.equal(h.timers[0].ms, 30 * 1000);
  h.clock.time += 30 * 1000;
  h.timers[0].fn();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  // The computer slept through most of the six hours: the wait goes by the clock, in short steps.
  assert.equal(h.timers[1].ms, 15 * 60 * 1000);
  h.clock.time += 6 * 3600 * 1000 - 1000;
  h.timers[1].fn();
  assert.equal(h.timers[2].ms, 1000, 'not due yet');
  h.clock.time += 1000;
  h.timers[2].fn();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.timers[3].ms, 15 * 60 * 1000, 'checked, and waiting again');
  h.updater.setAutomatic(false);
  assert.equal(h.timers[3].cleared, true);
  assert.equal(JSON.parse(fs.readFileSync(h.options.prefsFile, 'utf8')).automatic, false);
  const again = createWindowsUpdater(h.options);
  assert.equal(again.isAutomatic(), false);
});

test('simultaneous checks share one answer', async () => {
  const h = harness({answers: [1]});
  const [a, b] = await Promise.all([h.updater.check(), h.updater.check()]);
  assert.equal(a, b);
  assert.equal(h.engine.checks, 1);
});

test('createUpdater picks the electron-updater path on Linux, and only an AppImage with its feed address checks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-linux-pick-'));
  const base = {app: {getVersion: () => '1.1.0', isPackaged: true, getPath: () => dir}, autoUpdater: new EventEmitter(), dialog: {}, prefsFile: path.join(dir, 'u.json'), platform: 'linux', resourcesPath: MOUNT + '/resources', exists: () => true, execPath: MOUNT + '/NoteMind', resolve: file => file};
  const env = {APPIMAGE: '/home/user/NoteMind.AppImage', APPDIR: MOUNT};
  assert.equal(createUpdater({...base, arch: 'x64', env}).isSupported(), true);
  assert.equal(createUpdater({...base, arch: 'arm64', env}).isSupported(), true);
  assert.equal(createUpdater({...base, arch: 'x64', env: {}}).isSupported(), false, 'the portable folder is not an AppImage');
});

test('on Linux the x86_64 and arm64 AppImages update; a portable folder, an unpackaged run or another CPU never loads electron-updater', async () => {
  for (const arch of ['x64', 'arm64']) {
    const h = harness({platform: 'linux', arch, answers: [0]});
    assert.equal(h.updater.isSupported(), true, arch);
    assert.deepEqual(await h.updater.check(), {status: 'ready', version: '1.2.0'});
    assert.equal(h.engine.allowDowngrade, false);
    assert.equal(h.engine.allowPrerelease, false);
    assert.deepEqual(h.engine.installs, [[true, false]], 'Restart replaces the AppImage without electron-updater starting it');
    assert.deepEqual(h.relaunches, [{execPath: '/home/user/Applications/NoteMind-1.1.0-linux-x86_64.AppImage', args: []}], 'Electron starts it after this process exits');
  }
  for (const options of [{appImage: null}, {appImage: 'NoteMind.AppImage'}, {packaged: false}, {hasFeedFile: false}, {arch: 'ia32'}, {arch: 'arm'},
    {appDir: null}, {appImageThere: false},
    {execPath: '/home/user/dist/NoteMind/NoteMind', appImage: '/home/user/Apps/Editor.AppImage', appDir: '/tmp/.mount_EditorXy'},
    {appImage: MOUNT + '/AppRun', appDir: MOUNT}]) {
    const h = harness({platform: 'linux', ...options});
    assert.deepEqual(await h.updater.check(), {status: 'unsupported'}, JSON.stringify(options));
    assert.equal(h.loaded(), 0, 'electron-updater is not even loaded');
    await h.updater.check({manual: true});
    assert.equal(h.dialogs.length, 1);
    assert.match(h.dialogs[0].message, /updates itself when it runs from its AppImage/);
    h.updater.start();
    assert.equal(h.timers.length, 0, 'no background checks');
  }
});

test('on Linux an equal, older or pre-release version is never installed, a release without Linux files is not an error, and a 429 backs off', async () => {
  for (const offered of ['1.1.0', '1.0.9', '1.2.0-beta.1']) {
    const h = harness({platform: 'linux', check: async () => ({updateInfo: {version: offered}})});
    assert.deepEqual(await h.updater.check(), {status: 'current'}, offered);
    assert.equal(h.engine.downloads, 0);
  }
  const missing = harness({platform: 'linux', check: async () => { throw Object.assign(Error('Cannot find latest-linux.yml'), {code: 'ERR_UPDATER_CHANNEL_FILE_NOT_FOUND'}); }});
  assert.deepEqual(await missing.updater.check({manual: true}), {status: 'current'});
  assert.match(missing.dialogs[0].message, /up to date/);
  const limited = harness({platform: 'linux', check: async () => { throw Object.assign(Error('limited'), {statusCode: 429}); }});
  assert.equal((await limited.updater.check()).status, 'rate-limited');
  await limited.updater.check();
  assert.equal(limited.engine.checks, 1);
});

test('the Windows rule is unchanged: an AppImage variable does not make a Windows copy without its feed address update', async () => {
  const h = harness({hasFeedFile: false});
  assert.deepEqual(await h.updater.check(), {status: 'unsupported'});
  await h.updater.check({manual: true});
  assert.match(h.dialogs[0].message, /checked by the installed NoteMind app/);
});

test('on Linux Restart never lets electron-updater start the new AppImage, relaunches the renamed file, and a failed install relaunches nothing', async () => {
  const renamed = '/home/user/Applications/NoteMind-1.2.0-linux-x86_64.AppImage';
  const h = harness({platform: 'linux', answers: [0], install: engine => engine.emit('appimage-filename-updated', renamed)});
  await h.updater.check();
  assert.ok(h.engine.installs.every(([, forceRunAfter]) => forceRunAfter === false), 'isForceRunAfter is never true on Linux');
  assert.deepEqual(h.relaunches, [{execPath: renamed, args: []}]);
  assert.equal(h.engine.listenerCount('appimage-filename-updated'), 0);
  assert.equal(h.engine.listenerCount('error'), 0);

  const broken = harness({platform: 'linux', answers: [0], install: engine => engine.emit('error', Error('mv failed'))});
  await broken.updater.check();
  assert.deepEqual(broken.relaunches, []);
  assert.match(broken.dialogs.at(-1).message, /could not install/);
  assert.match(broken.events.join('\n'), /install failed: mv failed/);

  const windows = harness({answers: [0]});
  await windows.updater.check();
  assert.deepEqual(windows.engine.installs, [[true, true]], 'Windows keeps the NSIS installer\'s own relaunch');
  assert.deepEqual(windows.relaunches, []);
});
