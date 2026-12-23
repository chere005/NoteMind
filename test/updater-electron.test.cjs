const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {EventEmitter} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createUpdater} = require('../src/main/updater.cjs');
const {createWindowsUpdater, createLinuxUpdater} = require('../src/main/updater-electron.cjs');

const MOUNT = '/tmp/.mount_NoteMiAbCdEf';
function harness({platform = 'win32', appImage = '/home/user/Applications/NoteMind-1.1.0-linux-x86_64.AppImage', appDir = MOUNT, execPath = MOUNT + '/NoteMind', appImageThere = true, version = '1.1.0', packaged = true, arch = 'x64', hasFeedFile = true, check = async () => ({updateInfo: {version: '1.2.0'}}), download = async () => {}, install = () => {}, answers = [], clock = {time: 1000}, others = () => false, mayCheck = () => true, dir = temp(), env = {}} = {}) {
  const dialogs = [], timers = [], events = [], relaunches = [], started = [], files = {there: null, names: []};
  const engine = Object.assign(new EventEmitter(), {
    installs: [], downloads: 0, checks: 0,
    checkForUpdates() { this.checks++; return check(this.checks); },
    downloadUpdate() { this.downloads++; return download(); },
    quitAndInstall(...args) { this.installs.push(args); install(this, ...args); },
    install(...args) { this.installs.push(args); install(this, ...args); },
  });
  let loaded = 0;
  const options = {
    app: Object.assign(new EventEmitter(), {getVersion: () => version, isPackaged: packaged, getPath: () => dir, relaunch: options => relaunches.push(options), quit() { events.push('quit asked'); }}), othersRunning: () => others(), runInstaller: (...args) => { started.push(args); }, mayCheck: () => mayCheck(), arch, resourcesPath: platform === 'linux' ? MOUNT + '/resources' : 'C:\\NoteMind\\resources',
    env: {...(appImage ? {APPIMAGE: appImage, ...(appDir ? {APPDIR: appDir} : {})} : {}), ...env}, execPath, resolve: file => file,
    exists: file => files.there ? files.there(file) : (hasFeedFile && file.endsWith('app-update.yml')) || (appImageThere && file === appImage) || fs.existsSync(file), readdir: () => files.names,
    loadAutoUpdater: () => { loaded++; return engine; },
    dialog: {showMessageBox: async (...args) => { dialogs.push(args.at(-1)); return {response: answers.length ? answers.shift() : 0}; }},
    now: () => clock.time, setTimer: (fn, ms) => { const timer = {fn, ms, from: clock.time, cleared: false, unref() {}}; timers.push(timer); return timer; },
    clearTimer: timer => { if (timer) timer.cleared = true; }, prefsFile: path.join(dir, 'updates.json'), log: message => events.push(message),
  };
  return {updater: (platform === 'linux' ? createLinuxUpdater : createWindowsUpdater)(options), options, engine, dialogs, timers, events, clock, relaunches, started, files, loaded: () => loaded, quit: (code = 0) => options.app.emit('quit', {}, code)};
}
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-win-updater-'));
const MINUTE = 60 * 1000, HOUR = 60 * MINUTE;
/** Time goes on: every timer runs when it comes due. */
async function pass(h, ms) {
  for (const end = h.clock.time + ms; h.clock.time < end;) {
    h.clock.time += 30 * 1000;
    for (const timer of [...h.timers]) if (!timer.cleared && !timer.ran && timer.from + timer.ms <= h.clock.time) { timer.ran = true; timer.fn(); }
    for (let turn = 0; turn < 5; turn++) await new Promise(resolve => setImmediate(resolve));
  }
}
/** A data folder with a downloaded installer in it, and the sha512 that the feed gives for it. */
function cached() {
  const dir = temp(), file = path.join(dir, 'NoteMind-1.2.0-win-x64-setup.exe');
  fs.writeFileSync(file, 'installer');
  return {dir, file, sha512: crypto.createHash('sha512').update('installer').digest('base64')};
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
  // The installer ends NoteMind about a second after it starts, so it is not started until NoteMind has saved and ends.
  assert.deepEqual(h.events.filter(event => event === 'quit asked'), ['quit asked']);
  assert.deepEqual(h.engine.installs, [], 'not while NoteMind is still saving');
  h.options.app.emit('quit', {}, 0);
  assert.deepEqual(h.engine.installs, [[true, true]]);
});

test('Later leaves it to install at quit, and only a manual check asks again', async () => {
  const h = harness({answers: [1, 1]});
  assert.deepEqual(await h.updater.check(), {status: 'ready', version: '1.2.0'});
  assert.equal(h.engine.installs.length, 0);
  await h.updater.check();
  assert.equal(h.dialogs.length, 1);
  assert.equal(h.engine.checks, 1, 'a downloaded update is not fetched again');
  await h.updater.check({manual: true});
  assert.equal(h.dialogs.length, 2);
  // On Windows NoteMind starts the installer itself as it ends: electron-updater would start it beside other NoteMind windows.
  assert.equal(h.engine.autoInstallOnAppQuit, false);
  assert.ok(!h.events.includes('quit asked'));
  h.options.app.emit('quit', {}, 0);
  assert.deepEqual(h.engine.installs, [[true, false]], 'installed at quit, and NoteMind is not started again');
  assert.equal(harness({platform: 'linux', answers: [1]}).engine.autoInstallOnAppQuit, undefined, 'nothing is set before a check');
  const linux = harness({platform: 'linux', answers: [1]});
  await linux.updater.check();
  assert.equal(linux.engine.autoInstallOnAppQuit, true, 'on Linux electron-updater still installs at quit');
});

// Every project window is a process of its own, and the installer ends them all.
test('on Windows no installer starts while another NoteMind process runs, after a failed exit, or without a download', async () => {
  let others = true;
  const busy = harness({answers: [0], others: () => others});
  await busy.updater.check();
  assert.match(busy.dialogs.at(-1).message, /Close the other NoteMind windows first/, 'Restart and Install says why it waits');
  assert.ok(!busy.events.includes('quit asked'));
  busy.quit();
  assert.deepEqual(busy.engine.installs, [], 'the installer would end the other windows without saving');
  // The last window to close found another NoteMind process still saving and so started the Welcome screen: no installer ends that.
  const welcome = harness({answers: [1], others: () => others});
  await welcome.updater.check();
  assert.equal(welcome.updater.installsAtQuit(), false);
  others = false;
  welcome.quit();
  assert.deepEqual(welcome.engine.installs, []);
  others = true;

  // The other window closed first: this one installs it, as it does with a single window.
  const later = harness({answers: [1], others: () => others});
  await later.updater.check();
  others = false;
  later.quit();
  assert.deepEqual(later.engine.installs, [[true, false]]);

  const failed = harness({answers: [1]});
  await failed.updater.check();
  failed.quit(1);
  assert.deepEqual(failed.engine.installs, [], 'a failed exit installs nothing');
  const current = harness({check: async () => null});
  await current.updater.check();
  current.quit();
  assert.deepEqual(current.engine.installs, [], 'nothing was downloaded');
  const broken = harness({answers: [1], install: () => { throw Error('no installer'); }});
  await broken.updater.check();
  broken.quit();
  assert.match(broken.events.join('\n'), /install failed: no installer/, 'a failure at quit is logged, not thrown');
});

test('on Windows an update left for Later by a window that closes first is installed by the last NoteMind process to end', async () => {
  let others = true;
  const {dir, file, sha512} = cached();
  const update = {check: async () => ({updateInfo: {version: '1.2.0', files: [{url: 'NoteMind-1.2.0-win-x64-setup.exe', sha512}]}}), download: async () => [file]};
  const main = harness({dir, answers: [1], others: () => others, ...update});
  await main.updater.check();
  main.quit();
  assert.deepEqual(main.engine.installs, []);
  // A NoteMind that only passed a file on to a running one, which may still be starting, installs nothing as it ends.
  others = false;
  const passing = harness({dir});
  passing.quit();
  assert.deepEqual(passing.started, []);
  // The project window left never looked for updates itself. While a third window is open it leaves the update alone too.
  others = true;
  const middle = harness({dir, others: () => others});
  middle.updater.start();
  middle.quit();
  assert.deepEqual(middle.started, []);
  others = false;
  const last = harness({dir, appImage: null, env: {NOTEMIND_WORKSPACE_STARTED: '1', NOTEMIND_DATA: 'C:/data/p1', NOTEMIND_HOME: 'C:/data', NOTEMIND_ORIGIN: '{}', KEEP: 'x'}});
  last.updater.start();
  assert.equal(last.updater.installsAtQuit(), true, 'and the installer starts NoteMind in place of the Welcome screen');
  last.quit();
  assert.deepEqual(last.started, [[file, ['--updated', '/S', '--force-run']]]);
  assert.deepEqual(last.options.env, {KEEP: 'x'}, 'the NoteMind it starts is the main one, not this project window');
  assert.equal(last.loaded(), 0);
  // Once is enough: a failed installer is not run again at every quit, the next check offers the update.
  const again = harness({dir});
  again.updater.start();
  again.quit();
  assert.deepEqual(again.started, []);
});

test('an update left by another window is not installed when it is changed, gone, or no newer than this NoteMind', async () => {
  const left = async change => {
    const {dir, file, sha512} = cached();
    const main = harness({dir, answers: [1], others: () => true, check: async () => ({updateInfo: {version: '1.2.0', sha512}}), download: async () => [file]});
    await main.updater.check();
    main.quit();
    assert.ok(fs.existsSync(path.join(dir, 'update-waiting.json')));
    const last = harness({dir, ...change(file)});
    last.updater.start();
    const instead = last.updater.installsAtQuit();
    last.quit();
    assert.equal(instead, last.started.length > 0, 'the Welcome screen starts when nothing is installed');
    return {started: last.started, waiting: fs.existsSync(path.join(dir, 'update-waiting.json'))};
  };
  assert.equal((await left(() => ({}))).started.length, 1);
  assert.deepEqual((await left(file => { fs.appendFileSync(file, 'x'); return {}; })).started, [], 'not the file that was checked');
  assert.deepEqual(await left(file => { fs.rmSync(file); return {}; }), {started: [], waiting: false});
  assert.deepEqual(await left(() => ({version: '1.2.0'})), {started: [], waiting: false}, 'installed since');
});

test('Later said in one window stands in the window left open: it downloads the same update without asking again', async () => {
  const {dir, file, sha512} = cached();
  const update = {dir, check: async () => ({updateInfo: {version: '1.2.0', sha512}}), download: async () => [file]};
  const main = harness({...update, answers: [1], others: () => true});
  await main.updater.check();
  main.quit();
  const project = harness({...update, answers: [1]});
  assert.equal((await project.updater.check()).status, 'ready');
  await project.updater.check();
  assert.equal(project.dialogs.length, 0);
  await project.updater.check({manual: true});
  assert.match(project.dialogs[0].message, /1\.2\.0 is ready/, 'asked by hand it is offered');
  project.quit();
  assert.deepEqual(project.engine.installs, [[true, false]]);
  assert.equal(fs.existsSync(path.join(dir, 'update-waiting.json')), false);
});

test('Later stands for the session it was said in: after NoteMind was not quit, each new session asks once', async () => {
  const {dir, file, sha512} = cached(), clock = {time: 1000}, waiting = path.join(dir, 'update-waiting.json');
  const window = (others = true) => harness({dir, clock, answers: [1], others: () => others, check: async () => ({updateInfo: {version: '1.2.0', sha512}}), download: async () => [file]});
  // Yesterday the main NoteMind was told Later and closed beside a project window, and that one ended with the PC.
  const yesterday = window();
  yesterday.updater.start();
  await pass(yesterday, MINUTE);
  yesterday.quit();
  for (const day of [1, 2]) {
    clock.time += 16 * HOUR;
    // The main NoteMind ends as soon as a project is opened, perhaps while the project window is starting.
    const main = window(), project = window(day === 1);
    main.updater.start();
    project.updater.start();
    main.quit();
    await pass(project, MINUTE);
    assert.deepEqual(project.dialogs.map(dialog => dialog.message), ['NoteMind 1.2.0 is ready to install.'], 'day ' + day);
    await pass(project, 13 * HOUR);
    assert.equal(project.dialogs.length, 1, 'once');
    assert.ok(fs.existsSync(waiting), 'the last window to close still installs it');
  }
  // Today Later is said in the main NoteMind, which ends as a project is opened: that window does not ask again, nor does one that was open.
  clock.time += 16 * HOUR;
  const main = window(), open = window();
  main.updater.start();
  open.updater.start();
  await main.updater.check();
  assert.equal(main.dialogs.length, 1);
  clock.time += HOUR;
  main.quit();
  clock.time += 5000;
  const project = window(false);
  project.updater.start();
  for (const left of [project, open]) {
    await pass(left, MINUTE);
    assert.deepEqual([left.engine.downloads, left.dialogs.length], [1, 0]);
  }
  project.quit();
  assert.deepEqual(project.engine.installs, [[true, false]]);
  assert.equal(fs.existsSync(waiting), false);
});

test('a download that another window has replaced with a newer one is fetched again, and never started', async () => {
  const {dir, file, sha512} = cached();
  let version = '1.2.0';
  const update = {dir, check: async () => ({updateInfo: {version, sha512}}), download: async () => { fs.writeFileSync(file, 'installer'); return [file]; }};
  const quits = harness({...update, answers: [1]});
  await quits.updater.check();
  fs.rmSync(file);
  quits.quit();
  assert.deepEqual(quits.engine.installs, []);
  const stays = harness({...update, answers: [1, 1]});
  await stays.updater.check();
  await stays.updater.check();
  assert.equal(stays.engine.downloads, 1, 'still there');
  fs.rmSync(file);
  version = '1.3.0';
  assert.deepEqual(await stays.updater.check(), {status: 'ready', version: '1.3.0'});
  stays.quit();
  assert.deepEqual(stays.engine.installs, [[true, false]]);
});

test('on Windows the last window to close lets the installer start NoteMind in place of the Welcome screen', async () => {
  const h = harness({answers: [1]});
  assert.equal(h.updater.installsAtQuit(), false, 'nothing downloaded: the Welcome screen starts as always');
  const ready = harness({answers: [1]});
  await ready.updater.check();
  assert.equal(ready.updater.installsAtQuit(), true);
  ready.quit();
  assert.deepEqual(ready.engine.installs, [[true, true]], 'the installer starts NoteMind, which shows Welcome');
  const linux = harness({platform: 'linux', answers: [1]});
  await linux.updater.check();
  assert.equal(linux.updater.installsAtQuit(), false, 'on Linux the Welcome screen is started as before');
});

test('Restart and Install given up with Keep editing: the next quit installs without starting NoteMind again', async () => {
  const h = harness({answers: [0]});
  await h.updater.check();
  h.updater.quitGivenUp();
  h.options.app.emit('quit', {}, 0);
  assert.deepEqual(h.engine.installs, [[true, false]]);
});

test('a project window checks only while it is the one that looks for updates, and looks again a quarter of an hour later', async () => {
  let mine = false;
  const h = harness({check: async () => null, mayCheck: () => mine});
  h.updater.start();
  h.clock.time += 30 * 1000;
  h.timers[0].fn();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.engine.checks, 0, 'another NoteMind window checks');
  assert.equal(h.timers[1].ms, 15 * 60 * 1000);
  mine = true;
  h.clock.time += 15 * 60 * 1000;
  h.timers[1].fn();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.engine.checks, 1);
});

test('the automatic check is one setting for every window: turned off in another window, no check runs here until it is on again', async () => {
  const h = harness({check: async () => null}), another = createWindowsUpdater(h.options); // a NoteMind process with the same updates.json
  h.updater.start();
  another.setAutomatic(false);
  assert.equal(h.updater.isAutomatic(), false, 'the tick in the menu');
  await pass(h, 24 * HOUR);
  assert.equal(h.engine.checks, 0);
  another.setAutomatic(true);
  await pass(h, 16 * MINUTE);
  assert.equal(h.engine.checks, 1);
  await pass(h, 6 * HOUR);
  assert.equal(h.engine.checks, 2, 'and every six hours as before');
  // Turned off here, turned on in the other window.
  h.updater.setAutomatic(false);
  await pass(h, 24 * HOUR);
  assert.equal(h.engine.checks, 2);
  another.setAutomatic(true);
  await pass(h, 16 * MINUTE);
  assert.equal(h.engine.checks, 3);
});

test('a setting that cannot be saved still stands in the window it was made in', async () => {
  const h = harness({check: async () => null});
  h.updater.start();
  fs.mkdirSync(h.options.prefsFile); // nothing can be written there, and reading it says nothing
  h.updater.setAutomatic(false);
  assert.match(h.events.join('\n'), /could not save the update setting/);
  await pass(h, 24 * HOUR);
  assert.deepEqual([h.engine.checks, h.updater.isAutomatic()], [0, false]);
  fs.rmdirSync(h.options.prefsFile);
  h.updater.setAutomatic(true);
  await pass(h, MINUTE);
  assert.equal(h.engine.checks, 1);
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
  windows.options.app.emit('quit', {}, 0);
  assert.deepEqual(windows.engine.installs, [[true, true]], 'Windows keeps the NSIS installer\'s own relaunch');
  assert.deepEqual(windows.relaunches, []);
});

// electron-updater deletes the AppImage before it looks for the download, so a second install would leave no NoteMind at all.
test('on Linux an update that another window has put in place is not installed a second time, and Restart starts it', async () => {
  const {dir, file, sha512} = cached();
  const update = {platform: 'linux', dir, check: async () => ({updateInfo: {version: '1.2.0', sha512}}), download: async () => [file]};
  const keeps = harness({...update, answers: [1]});
  await keeps.updater.check();
  keeps.quit();
  assert.equal(keeps.engine.autoInstallOnAppQuit, true, 'the download is there: installed as before');
  const second = harness({...update, answers: [1, 0]});
  await second.updater.check();
  fs.rmSync(file); // the other window moved it into place as it closed
  await second.updater.check({manual: true});
  assert.deepEqual(second.engine.installs, []);
  assert.deepEqual(second.relaunches, [{execPath: '/home/user/Applications/NoteMind-1.1.0-linux-x86_64.AppImage', args: []}], 'an AppImage without a version in its name is replaced where it is');
  assert.ok(second.events.includes('quit asked'));
  second.quit();
  assert.equal(second.engine.autoInstallOnAppQuit, false);
});

test('on Linux a window left open after another one installed the update does not download it again', async () => {
  const folder = '/home/user/Applications', next = path.join(folder, 'NoteMind-1.2.0-linux-x86_64.AppImage');
  const h = harness({platform: 'linux'});
  assert.equal(h.updater.isSupported(), true);
  const {exists} = h.options, own = h.options.env.APPIMAGE;
  h.files.there = file => file === next || file !== own && exists(file);
  h.files.names = ['NoteMind-1.2.0-linux-x86_64.AppImage'];
  assert.deepEqual(await h.updater.check(), {status: 'installed'});
  assert.equal(h.engine.checks, 0);
  assert.equal(h.dialogs.length, 0);
  await h.updater.check({manual: true});
  assert.match(h.dialogs[0].message, /The update is installed/);
  // Moved away by hand, with no newer one beside it: nothing says that an update is installed.
  h.files.names = [];
  await h.updater.check({manual: true});
  assert.equal(h.engine.checks, 1);
});
