// One rule for closing windows, across real NoteMind processes (hidden, dialogs never shown):
// closing a window closes only that window; the last window anywhere returns to exactly one Welcome screen.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');
const skip = process.platform === 'darwin' ? false : 'the hidden app check needs the Mac app';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (check, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(150)) if (await check()) return true; return false; };

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-close-rule-')));
  const children = new Map();
  const read = (name, ext) => { try { return fs.readFileSync(path.join(dir, name + ext), 'utf8'); } catch { return null; } };
  const state = name => { const text = read(name, '.state.json'); try { return text && JSON.parse(text); } catch { return null; } };
  const welcomed = () => fs.readdirSync(dir).filter(file => /^welcomed-\d+\.state\.json$/.test(file)).map(file => file.replace('.state.json', ''));
  const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const registry = () => { try { return fs.readdirSync(path.join(dir, 'home', 'open-windows')).filter(name => alive(Number(name))); } catch { return []; } };
  const env = {...process.env, RULE_DIR: dir, NOTEMIND_HOME: path.join(dir, 'home'), NOTEMIND_WORKSPACES: path.join(dir, 'workspaces'),
    NOTEMIND_ORIGIN: JSON.stringify({data: path.join(dir, 'data-main'), home: path.join(dir, 'home'), workspaces: path.join(dir, 'workspaces')}),
    NOTEMIND_LAUNCH_ARGS: JSON.stringify(['test/hidden-runner.cjs', 'window-close-rule-app'])};
  delete env.ELECTRON_RUN_AS_NODE;
  const start = (name, role) => {
    const child = cp.spawn(require('./helpers/electron-bin.cjs').electronBin(), ['test/hidden-runner.cjs', 'window-close-rule-app'], {windowsHide: true, cwd: repo, stdio: 'ignore',
      env: {...env, RULE_NAME: name, RULE_ROLE: role, NOTEMIND_DATA: path.join(dir, role === 'main' ? 'data-main' : 'data-' + name)}});
    children.set(name, child);
    return child;
  };
  const visible = name => (state(name)?.windows || []).filter(w => w.visible);
  const ready = async name => until(() => visible(name).length === 1 && registry().includes(String(state(name).pid)));
  t.after(() => {
    for (const child of children.values()) try { child.kill('SIGKILL'); } catch { /* gone */ }
    for (const name of welcomed()) { const pid = state(name)?.pid; if (pid) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    fs.rmSync(dir, {recursive: true, force: true});
  });
  return {dir, start, state, visible, ready, welcomed, registry, children,
    send: (name, cmd) => fs.writeFileSync(path.join(dir, name + '.cmd'), cmd),
    ended: name => children.get(name).exitCode !== null || children.get(name).signalCode !== null,
    quit: name => fs.existsSync(path.join(dir, name + '.quit'))};
}

test('closing a project window while the main window is open ends only that window', {skip, timeout: 720000}, async t => {
  const h = fixture(t);
  h.start('main', 'main');
  assert.ok(await h.ready('main'), 'the main window opens');
  h.start('proj', 'project');
  assert.ok(await h.ready('proj'), 'the project window opens');
  assert.equal(h.registry().length, 2);
  h.send('proj', 'close');
  assert.ok(await until(() => h.ended('proj')), 'the project process ends');
  await pause(4000);
  assert.equal(h.ended('main'), false, 'the app keeps running');
  assert.equal(h.quit('main'), false, 'no Quit was sent to the other window');
  const windows = h.state('main').windows;
  assert.equal(windows.length, 1, 'no Welcome opened');
  assert.ok(windows[0].visible && /NoteMind/.test(windows[0].title) && !/Welcome/.test(windows[0].title), 'the main window is intact');
  assert.deepEqual(h.welcomed(), [], 'no other Welcome process started');
});

test('closing the main window while a project window is open ends only the main window', {skip, timeout: 720000}, async t => {
  const h = fixture(t);
  h.start('main', 'main');
  assert.ok(await h.ready('main'));
  h.start('proj', 'project');
  assert.ok(await h.ready('proj'));
  h.send('main', 'close');
  assert.ok(await until(() => h.ended('main')), 'the main process ends with its window');
  await pause(3000);
  assert.equal(h.ended('proj'), false, 'the project window keeps running');
  assert.equal(h.quit('proj'), false, 'it was not told to quit');
  assert.equal(h.visible('proj').length, 1);
  assert.deepEqual(h.welcomed(), [], 'no Welcome while a window is open');
  // The last window anywhere closes: exactly one Welcome, owned by one process.
  h.send('proj', 'close');
  assert.ok(await until(() => h.ended('proj')), 'the project process ends');
  assert.ok(await until(() => h.welcomed().length === 1 && h.visible(h.welcomed()[0]).length === 1), 'one Welcome opens');
  await pause(3000);
  assert.equal(h.welcomed().length, 1, 'never two Welcome processes');
  assert.deepEqual(h.visible(h.welcomed()[0]).map(w => w.title), ['Welcome to NoteMind']);
});

test('closing the only (project) window opens exactly one Welcome and leaves no orphan process', {skip, timeout: 720000}, async t => {
  const h = fixture(t);
  h.start('proj', 'project');
  assert.ok(await h.ready('proj'));
  const pid = h.state('proj').pid;
  h.send('proj', 'close');
  assert.ok(await until(() => h.ended('proj')), 'the project process ends');
  assert.ok(await until(() => h.welcomed().length === 1 && h.visible(h.welcomed()[0]).length === 1), 'a Welcome opens');
  await pause(3000);
  assert.equal(h.welcomed().length, 1);
  assert.deepEqual(h.visible(h.welcomed()[0]).map(w => w.title), ['Welcome to NoteMind']);
  assert.equal(h.registry().filter(p => p !== String(h.state(h.welcomed()[0]).pid)).length, 0, 'no other NoteMind process is left');
  assert.notEqual(h.state(h.welcomed()[0]).pid, pid);
});
