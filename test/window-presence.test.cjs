const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {windowPresence} = require('../src/main/window-presence.cjs');
const {originFor, startWelcome, launchArgs} = require('../src/main/welcome-handoff.cjs');

test('presence counts other live processes and drops dead ones', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-presence-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const live = new Set([2]);
  const a = windowPresence({dir, pid: 1, alive: pid => live.has(pid)}), b = windowPresence({dir, pid: 2, alive: pid => live.has(pid)}), c = windowPresence({dir, pid: 3, alive: pid => live.has(pid)});
  assert.equal(a.others(), 0, 'no registry yet');
  b.set(true); c.set(true);
  assert.equal(a.others(), 1, 'a dead process is not counted and its entry is removed');
  assert.deepEqual(fs.readdirSync(dir), ['2']);
  b.set(false);
  assert.equal(a.others(), 0);
  assert.equal(b.others(), 0, 'a process never counts itself');
});

// One process looks for updates for all of them: every project window is a process of its own.
test('the main NoteMind is first; of project windows alone, the one with the lowest pid', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-presence-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const live = new Set([5, 7, 9]), alive = pid => live.has(pid);
  const main = windowPresence({dir, pid: 9, alive}), low = windowPresence({dir, pid: 5, alive, kind: 'project'}), high = windowPresence({dir, pid: 7, alive, kind: 'project'});
  assert.equal(low.first(), true, 'a project window alone');
  low.set(true); high.set(true);
  assert.deepEqual([low.first(), high.first()], [true, false], 'two project windows: one of them');
  main.begin();
  assert.deepEqual([main.first(), low.first(), high.first()], [true, false, false], 'the main NoteMind runs');
  main.end();
  assert.deepEqual([main.first(), low.first(), high.first()], [true, true, false], 'it has ended');
  live.delete(5);
  assert.equal(high.first(), true, 'the other project window ended');
});

// An update replaces NoteMind, and its installer ends every NoteMind process: one that is starting, or closed its window and still
// saves, counts for that, although the last window on screen already returns to Welcome.
test('a process counts as running from its start until it has ended, and as a window only while one is on screen', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-presence-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const alive = () => true, a = windowPresence({dir, pid: 1, alive}), b = windowPresence({dir, pid: 2, alive});
  const seen = () => [a.others(), a.running()];
  b.set(false);
  assert.deepEqual(seen(), [0, 0], 'a process that never had a window or the lock writes nothing');
  b.begin();
  assert.deepEqual(seen(), [0, 1], 'starting');
  b.set(true);
  assert.deepEqual(seen(), [1, 1]);
  b.set(false);
  assert.deepEqual(seen(), [0, 1], 'its window is closed and it saves');
  b.end();
  assert.deepEqual(seen(), [0, 0]);
  assert.deepEqual(fs.readdirSync(dir), []);
  fs.writeFileSync(path.join(dir, '3'), String(Date.now()));
  assert.deepEqual(seen(), [1, 1], 'an entry of an earlier version stands for a window');
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.cjs'), 'utf8');
  assert.match(main, /app\.on\('will-quit',\(\)=>presence\.set\(false\)\);\n[^\n]*\napp\.on\('quit',\(\)=>presence\.end\(\)\);/);
  assert.match(main, /else if\(process\.platform==='win32'\)presence\.begin\(\);/);
});

// After a crash, or Windows shut down with NoteMind open, the entry stays and its pid soon belongs to another program.
test('an entry whose pid now belongs to another program does not count', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-presence-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const {processOf} = require('../src/archive/lock-owner.cjs'), other = process.ppid, file = path.join(dir, String(other)), born = processOf(other)?.id;
  assert.ok(born, 'the parent process of this test runs');
  const me = windowPresence({dir}), entry = born => fs.writeFileSync(file, JSON.stringify({pid: other, host: os.hostname(), born, kind: 'main', open: true}));
  entry(born);
  assert.deepEqual([me.others(), me.running()], [1, 1]);
  entry('another start');
  assert.deepEqual([me.others(), me.running()], [0, 0]);
  assert.equal(fs.existsSync(file), false);
});

test('the Welcome hand-off restores the first process environment and asks for Welcome', () => {
  const env = {NOTEMIND_DATA: '/opt/p', NOTEMIND_HOME: '/opt/h', NOTEMIND_WORKSPACE_STARTED: '1', KEEP: 'x',
    NOTEMIND_ORIGIN: originFor({NOTEMIND_DATA: '/opt/main', NOTEMIND_HOME: '/opt/h'})};
  let call;
  startWelcome({app: {isPackaged: true}, env, execPath: '/opt/NoteMind', spawnProcess: (...args) => { call = args; return {unref() {}}; }});
  assert.equal(call[0], '/opt/NoteMind');
  assert.deepEqual(call[1], ['--welcome']);
  assert.equal(call[2].env.NOTEMIND_DATA, '/opt/main');
  assert.equal(call[2].env.NOTEMIND_HOME, '/opt/h');
  assert.equal(call[2].env.NOTEMIND_WORKSPACE_STARTED, undefined);
  assert.equal(call[2].env.KEEP, 'x');
  const plain = {NOTEMIND_WORKSPACE_STARTED: '1', NOTEMIND_DATA: '/opt/p', NOTEMIND_ORIGIN: originFor({})};
  startWelcome({app: {isPackaged: true}, env: plain, spawnProcess: (...args) => { call = args; return {}; }});
  assert.equal(call[2].env.NOTEMIND_DATA, undefined, 'the real app has no data override');
  const root = path.resolve(__dirname, '..');
  assert.deepEqual(launchArgs({isPackaged: false, getAppPath: () => root}, {}), [root]);
  assert.equal(originFor({NOTEMIND_DATA: '/opt/p', NOTEMIND_ORIGIN: '{"data":"/opt/m"}'}), '{"data":"/opt/m"}');
});

// The Welcome window's show is the new process's first ShowWindow, which a STARTUPINFO hide (windowsHide) would swallow.
test('the Welcome hand-off starts a visible process unless a test asked for hidden windows', () => {
  const calls = [];
  const spawnProcess = (...args) => { calls.push(args); return {}; };
  startWelcome({app: {isPackaged: true}, env: {NOTEMIND_WORKSPACE_STARTED: '1'}, execPath: '/opt/NoteMind', spawnProcess});
  startWelcome({app: {isPackaged: true}, env: {NOTEMIND_WORKSPACE_STARTED: '1', NOTEMIND_TEST_HIDE_WINDOWS: '1'}, execPath: '/opt/NoteMind', spawnProcess});
  assert.equal(calls[0][2].windowsHide, false, 'the real Welcome window is not started hidden');
  assert.equal(calls[0][2].detached, true);
  assert.equal(calls[0][2].stdio, 'ignore');
  assert.equal(calls[1][2].windowsHide, true, 'a test Welcome window stays off screen');
  assert.equal(calls[1][2].env.NOTEMIND_TEST_HIDE_WINDOWS, '1', 'and passes the flag on to its own window processes');
});

test('a test run never starts a Welcome process', () => {
  let called = false;
  assert.equal(startWelcome({app: {isPackaged: true}, env: {NOTEMIND_NO_WELCOME_HANDOFF: '1'}, spawnProcess: () => { called = true; return {}; }}), null);
  assert.equal(called, false);
});

test('standalone Electron scripts never launch the test directory as an app', () => {
  const app = {isPackaged: false, getAppPath: () => __dirname};
  assert.equal(startWelcome({app, env: {}, spawnProcess: () => assert.fail('unexpected launch')}), null);
  const args = ['test/hidden-runner.cjs', 'window-close-rule-app'];
  let launched;
  startWelcome({app, env: {NOTEMIND_LAUNCH_ARGS: JSON.stringify(args)}, spawnProcess: (_, argv) => { launched = argv; return {}; }});
  assert.deepEqual(launched, [...args, '--welcome']);
});

test('a new window process starts the AppImage on Linux (its mount and sandbox choice belong to it), the binary everywhere else', () => {
  const {selfExecutable} = require('../src/main/window-process.cjs');
  const appImage = '/home/user/Applications/NoteMind-3.1.0-linux-x86_64.AppImage', mount = '/tmp/.mount_NoteMiAbCdEf';
  const fake = {resolve: file => file, exists: file => file === appImage};
  assert.equal(selfExecutable({platform: 'linux', env: {APPIMAGE: appImage, APPDIR: mount}, execPath: mount + '/NoteMind', ...fake}), appImage);
  assert.equal(selfExecutable({platform: 'linux', env: {}, execPath: '/opt/NoteMind/NoteMind', ...fake}), '/opt/NoteMind/NoteMind');
  assert.equal(selfExecutable({platform: 'linux', env: {APPIMAGE: 'relative.AppImage', APPDIR: mount}, execPath: mount + '/NoteMind', ...fake}), mount + '/NoteMind');
  assert.equal(selfExecutable({platform: 'linux', env: {APPIMAGE: appImage}, execPath: mount + '/NoteMind', ...fake}), mount + '/NoteMind', 'no APPDIR: not started by an AppImage runtime');
  for (const platform of ['darwin', 'win32']) assert.equal(selfExecutable({platform, env: {APPIMAGE: appImage, APPDIR: mount}, execPath: '/x/NoteMind', ...fake}), '/x/NoteMind');
  let call;
  startWelcome({app: {isPackaged: true}, env: {APPIMAGE: appImage, APPDIR: mount}, spawnProcess: (...args) => { call = args; return {}; }});
  assert.equal(call[0], process.execPath, 'this test process is not inside that mount');
  const features = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'features.cjs'), 'utf8');
  assert.match(features, /const execPath=require\('\.\/window-process\.cjs'\)\.selfExecutable\(\);\s*const child = spawn\(execPath,args,/, 'project windows start the same way');
});

test('APPIMAGE inherited from another AppImage program, or AppRun in an extracted folder, is never started as NoteMind', () => {
  const {selfExecutable, ownAppImage} = require('../src/main/window-process.cjs');
  const resolve = file => file, exists = () => true;
  const portable = '/home/user/dist/NoteMind/NoteMind';
  const editor = {APPIMAGE: '/home/user/Apps/Editor.AppImage', APPDIR: '/tmp/.mount_EditorXy'};
  assert.equal(ownAppImage({env: editor, execPath: portable, resolve}), null);
  assert.equal(selfExecutable({platform: 'linux', env: editor, execPath: portable, resolve, exists}), portable);
  const extracted = '/home/user/squashfs-root';
  const appRun = {APPIMAGE: extracted + '/AppRun', APPDIR: extracted};
  assert.equal(ownAppImage({env: appRun, execPath: extracted + '/NoteMind', resolve}), null);
  assert.equal(selfExecutable({platform: 'linux', env: appRun, execPath: extracted + '/NoteMind', resolve, exists}), extracted + '/NoteMind');
  const sneaky = {APPIMAGE: '/home/user/NoteMind.AppImage', APPDIR: '/tmp/.mount_NoteMi'};
  assert.equal(ownAppImage({env: sneaky, execPath: '/tmp/.mount_NoteMiOther/NoteMind', resolve}), null, 'a sibling folder with the same prefix is not inside APPDIR');
  const extractAndRun = {APPIMAGE: '/home/user/NoteMind-3.1.0-linux-arm64.AppImage', APPDIR: '/tmp/appimage_extracted_0123abcd'};
  assert.equal(ownAppImage({env: extractAndRun, execPath: '/tmp/appimage_extracted_0123abcd/NoteMind', resolve}), extractAndRun.APPIMAGE, 'APPIMAGE_EXTRACT_AND_RUN still counts');
});

test('after an update deleted the running AppImage, a new window starts the newest release-named AppImage for the same CPU, else the binary', () => {
  const {selfExecutable} = require('../src/main/window-process.cjs');
  const folder = '/home/user/Applications', mount = '/tmp/.mount_NoteMiAbCdEf', execPath = mount + '/NoteMind';
  const env = {APPIMAGE: folder + '/NoteMind-3.1.0-linux-x86_64.AppImage', APPDIR: mount};
  const run = files => selfExecutable({platform: 'linux', env, execPath, resolve: file => file, exists: file => files.includes(path.basename(file)), readdir: () => files});
  // The successor's path is put together by this system's path rules (Linux in real use; this test also runs on Windows).
  assert.equal(run(['NoteMind-3.2.0-linux-x86_64.AppImage', 'notes.txt']), path.join(folder, 'NoteMind-3.2.0-linux-x86_64.AppImage'));
  assert.equal(run(['NoteMind-3.2.0-linux-x86_64.AppImage', 'NoteMind-3.10.0-linux-x86_64.AppImage', 'NoteMind-4.0.0-linux-arm64.AppImage']), path.join(folder, 'NoteMind-3.10.0-linux-x86_64.AppImage'), 'numeric order, same CPU only');
  assert.equal(run(['NoteMind-3.0.0-linux-x86_64.AppImage']), execPath, 'an older copy is never started in its place');
  assert.equal(run([]), execPath);
  const renamedByUser = {APPIMAGE: folder + '/NoteMind.AppImage', APPDIR: mount};
  assert.equal(selfExecutable({platform: 'linux', env: renamedByUser, execPath, resolve: file => file, exists: () => false, readdir: () => ['NoteMind-9.0.0-linux-x86_64.AppImage']}), execPath, 'a name without a version is updated in place, so a missing one has no successor');
  assert.equal(selfExecutable({platform: 'linux', env, execPath, resolve: file => file, exists: () => false, readdir: () => { throw Error('EACCES'); }}), execPath);
});
