const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { app, nativeImage } = require('electron');

const scenarios = ['open-window', 'welcome-reloading', 'renderer-crashed', 'hidden-renderer-crashed', 'renderer-recovered', 'unsaved-stroke', 'stale-saved-note', 'open-pdf', 'restored-images', 'workspace-family'];
const scenario = process.env.NOTEMIND_QUIT_SCENARIO;
const simulatedPad = process.env.NOTEMIND_QUIT_TEST_PAD === '1';
const requestMarker = 'Quit test requested shutdown';
const readyMarker = 'Project ready for explicit Quit';
const sessionPath = profile => path.join(profile, 'note-recovery', 'session.json');
const editedFile = profile => path.join(profile, 'Conflicted observations.nm');
const localEdit = 'The latest local observations must survive quitting.';
const externalEdit = 'The edited version from another process remains on disk.';

function seedImageNotes(profile) {
  const { encode } = require('../src/archive/notepad-format.cjs');
  const width = 896, height = 896;
  const pixels = Buffer.alloc(width * height * 4);
  let seed = 340763031;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    pixels.writeUInt32LE((seed | 0xff000000) >>> 0, offset);
  }
  const photo = nativeImage.createFromBitmap(pixels, { width, height }).toJPEG(90);
  const recovery = path.dirname(sessionPath(profile));
  fs.mkdirSync(recovery);
  const tabs = [24, 1].map((count, index) => {
    const id = randomUUID(), file = path.join(profile, `Pictures ${index + 1}.nm`);
    const images = Array.from({ length: count }, (_, number) => {
      const name = `assets/photo-${number}.jpg`;
      const distinct = Buffer.concat([photo.subarray(0, 2), Buffer.from([255, 254, 0, 3, number]), photo.subarray(2)]);
      return [name, distinct.toString('base64')];
    });
    const text = images.map(([name]) => `![Photo](${name})`).join('\n\n');
    const archive = encode({ id, title: 'Pictures', text, assets: Object.fromEntries(images) });
    fs.writeFileSync(file, archive);
    fs.writeFileSync(path.join(recovery, `${id}.wm`), archive);
    fs.writeFileSync(path.join(recovery, `${id}.json`), JSON.stringify({ path: file, dirty: false }));
    return { id, path: file, visual: true, scroll: null };
  });
  fs.writeFileSync(sessionPath(profile), JSON.stringify({ tabs, active: tabs[0].id }));
}

function simulatePenDisplay() {
  const Module = require('node:module');
  const { BrowserWindow } = require('electron');
  const load = Module._load;
  delete process.env.NOTEMIND_TEST_NO_PAD;
  BrowserWindow.prototype.showInactive = () => {};
  Module._load = function (request, parent, isMain) {
    const result = load.call(this, request, parent, isMain);
    if (request !== 'electron') return result;
    const screen = new Proxy({}, {
      get(_, key) {
        const real = result.screen;
        if (key === 'getAllDisplays') return () => {
          const primary = real.getPrimaryDisplay();
          const { x, y, width } = primary.bounds;
          const bounds = { x: x + width, y, width: 1080, height: 1920 };
          return [primary, {
            ...primary, id: primary.id + 100, label: 'Wacom test', internal: false, bounds, workArea: bounds,
          }];
        };
        const value = real[key];
        return typeof value === 'function' ? value.bind(real) : value;
      },
    });
    return {
      ...result, screen,
      BrowserWindow: class extends result.BrowserWindow {
        isFocused() { return true; }
      },
    };
  };
}

function startWorkspace() {
  assert.ok(scenarios.includes(scenario) || scenario === 'workspace-peer');
  const profile = process.env.NOTEMIND_DATA;
  assert.ok(profile && fs.existsSync(profile));
  app.setPath('documents', profile);
  app.disableHardwareAcceleration();
  if (simulatedPad) simulatePenDisplay();
  if (scenario === 'restored-images') seedImageNotes(profile);
  const peer = process.env.NOTEMIND_QUIT_PEER;
  if (peer === 'named-project') fs.writeFileSync(path.join(profile, 'workspace.json'), JSON.stringify({
    id: 'quit-project', name: 'Field notebook project', folders: [], files: [], excluded: [],
  }));
  app.on('before-quit', () => console.log('before-quit'));
  app.on('will-quit', () => console.log('will-quit'));
  app.on('quit', (_, code) => {
    if (!code && fs.existsSync(sessionPath(profile))) console.log('Recovery session exists at quit');
  });
  app.once('browser-window-created', (_, window) => {
    const contents = window.webContents;
    contents.setBackgroundThrottling(false);
    contents.once('did-finish-load', async () => {
      const js = code => contents.executeJavaScript(code);
      await js(`(async () => {
        if (document.getElementById('pane').hidden) document.getElementById('paneToggle').click();
        const target = ${simulatedPad} ? '.pad-placeholder' : '[data-tablet=surface]';
        while (!window.NoteMindNotes?.ready || !document.querySelector(target)) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
      })()`);
      const drawingContents = simulatedPad
        ? require('electron').BrowserWindow.getAllWindows().find(child => child !== window).webContents
        : contents;
      drawingContents.setBackgroundThrottling(false);
      await drawingContents.executeJavaScript(`(async () => {
        while (!document.querySelector('[data-tablet=surface]')) await new Promise(resolve => setTimeout(resolve, 25));
      })()`);
      if (scenario === 'restored-images') {
        const {active} = JSON.parse(fs.readFileSync(sessionPath(profile)));
        await js(`(async () => { const tab = tabs.find(entry => entry.doc.id === ${JSON.stringify(active)}); if (tab) await activateTab(tab); })()`);
        const count = await js(`document.querySelectorAll('#rich img[data-asset]').length`);
        assert.equal(count, 24, 'The restored note contains all 24 image references at Quit');
      }
      if (scenario === 'unsaved-stroke') {
        await drawingContents.executeJavaScript(`(() => {
          const surface = document.querySelector('[data-tablet=surface]');
          const rect = surface.getBoundingClientRect();
          for (const [type, fraction] of [['pointerdown', .3], ['pointermove', .5]]) {
            surface.dispatchEvent(new PointerEvent(type, {
              bubbles: true, pointerId: 4242, pointerType: 'mouse', button: 0, buttons: 1, pressure: .7,
              clientX: rect.left + rect.width * fraction, clientY: rect.top + rect.height * fraction,
            }));
          }
        })()`);
      }
      if (scenario === 'stale-saved-note') {
        // The file does not have what was typed, so Quit asks, and says that a recovered draft has it.
        require('electron').dialog.showMessageBoxSync = (_window, box) => {
          console.log('Quit asked: ' + box.message + ' ' + box.detail);
          return box.buttons.indexOf('Close without saving');
        };
        const file = editedFile(profile);
        const {encode} = require('../src/archive/notepad-format.cjs');
        fs.writeFileSync(file, encode({id: 'quit-conflict', text: 'Original observations', assets: {}}));
        await js(`(async () => { await addTab(await window.notemind.openPath(${JSON.stringify(file)})); })()`);
        fs.writeFileSync(file, encode({id: 'quit-conflict', text: externalEdit, assets: {}}));
        await js(`(() => {
          rich.focus();
          document.execCommand('selectAll');
          document.execCommand('insertText', false, ${JSON.stringify(localEdit)});
        })()`);
        assert.ok(await js(`activeTab.dirty && currentText().includes(${JSON.stringify(localEdit)})`));
      }
      if (scenario === 'open-pdf') {
        const workers = [];
        app.on('browser-window-created', (_, child) => workers.push(child));
        const { PDFDocument } = require('pdf-lib');
        const pdf = await PDFDocument.create();
        pdf.addPage();
        const file = path.join(profile, 'quit-reference.pdf');
        fs.writeFileSync(file, await pdf.save());
        const opened = await js(`(async () => {
          try { return await window.notemind.reference.open({file: ${JSON.stringify(file)}}); }
          catch (error) { return {failure: error.message}; }
        })()`);
        assert.equal(opened.failure, undefined, opened.failure);
        assert.equal(opened.pageCount, 1, 'The editor owns an open PDF reference');
        const worker = workers.find(child => !child.isDestroyed() &&
          child.webContents.getURL().endsWith('/pdf-reference-worker.html'));
        assert.ok(worker, 'The real PDF worker is open at Quit');
        let pdfClosing = false;
        worker.on('close', () => { pdfClosing = true; });
        window.prependOnceListener('close', () => {
          if (!pdfClosing && !worker.isDestroyed()) console.log('PDF worker remains open during workspace flush');
        });
      }
      window.once('closed', () => {
        console.log('Workspace window closed');
      });
      if (scenario === 'workspace-peer') {
        const text = `Latest unsaved writing in ${peer}`;
        await js(`addTab({id: ${JSON.stringify(peer)}, title: 'Observations', text: ${JSON.stringify(text)}, assets: {}, dirty: true})`);
        assert.equal(await js('currentText()'), text);
        app.once('before-quit', () => fs.writeSync(1, requestMarker + '\n'));
        console.log(readyMarker);
        if (peer === 'named-project') {
          const trigger = process.env.NOTEMIND_QUIT_TRIGGER;
          const command = () => {
            if (!fs.existsSync(trigger)) return;
            fs.unwatchFile(trigger, command);
            const {Menu} = require('electron');
            const quit = Menu.getApplicationMenu().getMenuItemById('quit-notemind');
            if (quit) quit.click();
            else app.quit(); // Allows the same fixture to demonstrate the old process-local behavior.
          };
          fs.watchFile(trigger, {interval: 25}, command);
          command();
        }
        return;
      }
      const requestQuit = () => {
        fs.writeSync(1, requestMarker + '\n');
        app.quit();
      };
      // A renderer that has died cannot answer the close flush; Quit must still end NoteMind.
      const crashThenQuit = () => {
        contents.once('render-process-gone', () => setTimeout(requestQuit, 100));
        contents.forcefullyCrashRenderer();
      };
      if (scenario === 'welcome-reloading') {
        contents.once('did-start-loading', requestQuit);
        window.close();
      } else if (scenario === 'renderer-crashed') crashThenQuit();
      else if (scenario === 'renderer-recovered') {
        // The crashed editor reloads by itself and its next Quit flushes as usual.
        contents.once('render-process-gone', () => contents.once('did-finish-load', async () => {
          await js(`(async () => { while (!window.NoteMindNotes?.ready) await new Promise(resolve => setTimeout(resolve, 25)); })()`);
          requestQuit();
        }));
        contents.forcefullyCrashRenderer();
      } else if (scenario === 'hidden-renderer-crashed') {
        contents.once('did-finish-load', () => setTimeout(crashThenQuit, 200));
        window.close();
      } else requestQuit();
    });
  });
  require(path.resolve(process.env.NOTEMIND_TEST_APP || 'src', 'main', 'main.cjs'));
}

async function runScenario(root, name, {home, peer, trigger, onReady} = {}) {
  const profile = fs.mkdtempSync(path.join(root, name + '-'));
  const shared = home || profile;
  const child = spawn(process.execPath, [require.resolve('./hidden-runner.cjs'), 'quit-exits'], {windowsHide:true,
    env: {
      ...process.env,
      NOTEMIND_QUIT_SCENARIO: name,
      NOTEMIND_DATA: profile,
      NOTEMIND_HOME: shared,
      NOTEMIND_WORKSPACES: path.join(shared, 'workspaces'),
      NOTEMIND_PAD_OWNER: path.join(profile, 'pad-owner.json'),
      NOTEMIND_QUIT_PEER: peer || '',
      NOTEMIND_QUIT_TRIGGER: trigger || '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let timedOut = '';
  let announced = false;
  let quitDeadline;
  const deadline = (reason, ms) => setTimeout(() => {
    timedOut = reason;
    child.kill('SIGKILL');
  }, ms);
  const startupDeadline = deadline('The workspace did not start', 15000);
  child.stdout.setEncoding('utf8').on('data', text => {
    stdout += text;
    if (!announced && stdout.includes(readyMarker)) {
      announced = true;
      onReady?.();
    }
    if (!quitDeadline && stdout.includes(requestMarker)) {
      clearTimeout(startupDeadline);
      quitDeadline = deadline('The process did not exit within five seconds', 5000);
    }
  });
  child.stderr.setEncoding('utf8').on('data', text => { stderr += text; });
  try {
    const [code, signal] = await new Promise((resolve, reject) => {
      child.once('close', (...result) => resolve(result));
      child.once('error', reject);
    });
    const output = `${name}: ${stdout}${stderr}`;
    assert.equal(timedOut, '', `${timedOut}\n${output}`);
    assert.equal(signal, null, output);
    assert.equal(code, 0, output);
    assert.ok(stdout.includes(requestMarker) && stdout.includes('Workspace window closed'), output);
    const crashed = name === 'renderer-crashed' || name === 'hidden-renderer-crashed';
    // A crashed renderer cannot write a new recovery session; the point is that Quit still ends the process.
    if (!crashed) assert.ok(stdout.includes('Recovery session exists at quit'), output);
    if (name === 'open-pdf') assert.ok(stdout.includes('PDF worker remains open during workspace flush'), output);
    const recovered = crashed ? {tabs: []} : JSON.parse(fs.readFileSync(sessionPath(profile)));
    assert.ok(Array.isArray(recovered.tabs));
    if (name === 'restored-images') assert.equal(recovered.tabs.length, 2);
    if (name === 'stale-saved-note') {
      assert.match(output, /Quit asked: "Conflicted observations" does not have your latest changes\. [^]*kept in a recovered draft\./);
      const {decode} = require('../src/archive/notepad-format.cjs');
      assert.equal(decode(fs.readFileSync(editedFile(profile))).text, externalEdit);
      assert.deepEqual(recovered.tabs.map(tab => tab.id), ['quit-conflict']);
      assert.match(decode(fs.readFileSync(path.join(profile, 'note-recovery', 'quit-conflict.wm'))).text, /latest local observations/);
    }
    if (peer) {
      const {decode} = require('../src/archive/notepad-format.cjs');
      assert.ok(recovered.tabs.some(tab => tab.id === peer), 'The workspace retains the fixture’s draft');
      assert.equal(decode(fs.readFileSync(path.join(profile, 'note-recovery', peer + '.wm'))).text,
        `Latest unsaved writing in ${peer}`);
    }
    if (name === 'unsaved-stroke') {
      assert.ok(fs.existsSync(path.join(profile, 'sheets-v2.json')), 'The unsaved sheet reached disk');
      const { SheetPersistence } = require('../src/ink/sheet-persistence.cjs');
      const sheets = new SheetPersistence(path.join(profile, 'sheets.json'));
      try {
        const [page] = await sheets.load();
        assert.equal(page.strokes.length, 1, 'The unfinished stroke was saved exactly once');
        assert.equal(page.strokes[0].points.length, 2);
      } finally {
        await sheets.dispose();
      }
    }
    console.log(`${peer || name} passed`);
  } finally {
    clearTimeout(startupDeadline);
    clearTimeout(quitDeadline);
  }
}

async function runWorkspaceFamily(root) {
  const home = fs.mkdtempSync(path.join(root, 'family-'));
  const trigger = path.join(home, 'quit-test-trigger');
  let ready = 0;
  const onReady = () => { if (++ready === 2) fs.writeFileSync(trigger, 'Quit'); };
  const results = await Promise.allSettled(['default-workspace', 'named-project'].map(peer =>
    runScenario(root, 'workspace-peer', {home, peer, trigger, onReady})));
  for (const result of results) if (result.status === 'rejected') throw result.reason;
}

async function run() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'notemind-quit-')));
  app.setPath('userData', root);
  let failed = false;
  const requested = process.env.NOTEMIND_QUIT_SCENARIOS?.split(',') || scenarios;
  assert.ok(requested.every(name => scenarios.includes(name)), 'Select a known Quit scenario');
  for (const name of requested) {
    try {
      if (name === 'workspace-family') {
        if (process.platform === 'darwin') await runWorkspaceFamily(root);
      } else await runScenario(root, name);
    } catch (error) {
      console.error(error.message);
      failed = true;
    }
  }
  fs.rmSync(root, { recursive: true, force: true });
  app.exit(failed ? 1 : 0);
}

if (scenario) startWorkspace();
else void run();
