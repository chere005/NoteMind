const {app, nativeTheme} = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const route = process.argv[3];
const root = process.env.NOTEMIND_PROJECT_LAUNCH_ROOT;
const home = path.join(root, 'home');
const workspaces = path.join(home, 'workspaces');
const project = JSON.parse(fs.readFileSync(path.join(root, 'expected.json'), 'utf8'));
const source = process.env.NOTEMIND_TEST_APP || path.resolve('src');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (probe, failure) => {
  for (let attempt = 0; attempt < 1500; attempt++) {
    const value = await probe();
    if (value) return value;
    await pause(40);
  }
  throw Error(failure);
};
const sidebarState = window => window.webContents.executeJavaScript(`({
  name:document.getElementById('projectMenu').textContent.trim(),
  rows:[...document.querySelectorAll('#sidebarTree [data-path]')].map(row=>row.dataset.path),
})`);
const report = (file, value) => {
  const result = path.join(root, file);
  const pending = result + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(value, null, 2));
  fs.renameSync(pending, result);
};

app.setPath('documents', root);
app.disableHardwareAcceleration();

if (route === 'child') {
  app.once('browser-window-created', (_, win) => {
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load', async () => {
      try {
        let state;
        await until(async () => {
          state = await sidebarState(win);
          return state.name === project.name && state.rows.includes(project.files[0]);
        }, 'The requested project sidebar did not render.');
        const seed = await win.webContents.executeJavaScript('window.notemind.workspaceSeed()');
        if (seed?.id !== project.id || seed?.file !== project.file || state.rows.includes(project.defaultNote)) {
          throw Error('The project window did not use the requested profile and file list: ' + JSON.stringify({state, seed}));
        }
        if (process.env.NOTEMIND_PROJECT_LAUNCH_CAPTURE === '1') {
          for (const theme of ['light', 'dark']) {
            nativeTheme.themeSource = theme;
            await pause(180);
            fs.writeFileSync(path.join(root, `named-project-${theme}.png`), (await win.webContents.capturePage()).toPNG());
          }
        }
        report('child.json', {ok: true, state, profile: app.getPath('userData')});
        app.exit(0);
      } catch (error) {
        report('child.json', {ok: false, error: error.stack});
        app.exit(1);
      }
    });
  });
} else {
  delete process.env.NOTEMIND_DATA;
  process.env.NOTEMIND_HOME = home;
  process.env.NOTEMIND_WORKSPACES = workspaces;
  app.setPath('userData', home);

  const launches = [], windows = [], liveWindows = [];
  let consumedOpenFile = false, welcomeState, welcomeError;
  const writeParent = timedOut => report('parent.json', {route, consumedOpenFile, launches, windows, timedOut, welcomeState, welcomeError});
  const onQuit = () => writeParent(false);
  app.once('quit', onQuit);
  async function verifyWelcome(welcome) {
    const editor = liveWindows.find(window => window.webContents.getURL().endsWith('/index.html'));
    const before = await until(async () => {
      const state = await sidebarState(editor);
      return state.rows.includes(project.defaultNote) && state;
    }, 'The hidden Default Workspace sidebar did not load.');
    const wasVisible = editor.isVisible(), show = editor.show;
    let revealed = false;
    editor.show = (...args) => { revealed = true; return show(...args); };
    const row = `[...document.querySelectorAll('[data-start="projects"] [data-start="row"]')]
      .find(button=>button.textContent.includes(${JSON.stringify(project.name)}))`;
    await until(() => welcome.webContents.executeJavaScript(`!!(${row})`), 'The requested project was missing from Welcome recents.');
    await welcome.webContents.executeJavaScript(`(${row}).click();void 0`).catch(error => {
      if (!welcome.isDestroyed()) throw error;
    });
    await until(() => welcome.isDestroyed(), 'Welcome was left open after selecting the project.');
    const after = await sidebarState(editor);
    welcomeState = {before, after, wasVisible, revealed, isVisible: editor.isVisible()};
  }
  app.on('browser-window-created', (_, win) => {
    win.webContents.setBackgroundThrottling(false);
    const entry = {id: win.id, pages: []};
    windows.push(entry);
    liveWindows.push(win);
    win.webContents.on('did-start-navigation', (_event, navigation) => entry.pages.push(navigation.url ?? navigation));
    if (route === 'welcome') win.webContents.once('did-finish-load', async () => {
      if (!win.webContents.getURL().endsWith('/welcome.html')) return;
      try {
        await verifyWelcome(win);
        app.exit(0);
      } catch (error) {
        welcomeError = error.stack;
        app.exit(1);
      }
    });
  });

  // Keep the production child profile, replacing only its entry point so the child is hidden and reports its editor state.
  process.env.NOTEMIND_LAUNCH_ARGS = JSON.stringify([path.join(__dirname, 'hidden-runner.cjs'), 'launch-project', 'child']);
  const childProcess = require('node:child_process');
  const spawn = childProcess.spawn;
  childProcess.spawn = (command, args, options) => {
    const profile = options?.env?.NOTEMIND_DATA;
    if (command !== process.execPath || !profile || !profile.startsWith(workspaces + path.sep)) {
      return spawn(command, args, {windowsHide: true, ...options});
    }
    launches.push({profile, seed: JSON.parse(fs.readFileSync(path.join(profile, 'workspace.json'), 'utf8'))});
    return spawn(command, args, {windowsHide: true, ...options});
  };

  setTimeout(() => {
    // An unexpected editor can keep the cold launcher process alive.
    app.off('quit', onQuit);
    writeParent(true);
    app.exit(1);
  }, 120000).unref();
  require(path.join(source, 'main', 'main.cjs'));
  if (['finder', 'duplicate', 'legacy'].includes(route)) {
    app.emit('open-file', {preventDefault() { consumedOpenFile = true; }}, project.launchFile);
  }
}

if (route === 'child') {
  setTimeout(() => {
    report('child.json', {ok: false, error: 'The project editor did not finish launching.'});
    app.exit(1);
  }, 110000).unref();
  require(path.join(source, 'main', 'main.cjs'));
}
