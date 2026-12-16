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
