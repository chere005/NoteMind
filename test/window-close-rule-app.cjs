// Hidden app process for test/window-close-rule.test.cjs: runs NoteMind's main.cjs as one real process (a main window, a
// project window, or the main process a closing project window starts with --welcome) and reports through files.
// The outer test sends commands by writing <dir>/<name>.cmd ("close" closes the first window, "quit" quits).
const {app, BrowserWindow} = require('electron'), fs = require('node:fs'), path = require('node:path');
const dir = process.env.RULE_DIR, handoff = process.argv.includes('--welcome');
const name = handoff ? 'welcomed-' + process.pid : process.env.RULE_NAME;
if (process.env.RULE_ROLE === 'project' && !handoff) process.env.NOTEMIND_WORKSPACE_STARTED = String(process.hrtime.bigint());
process.env.NOTEMIND_TEST_NO_PAD = '1';
app.setPath('documents', path.join(dir, 'documents'));
app.disableHardwareAcceleration();
const file = ext => path.join(dir, name + ext);
const state = () => {
  const windows = BrowserWindow.getAllWindows().filter(w => !w.isDestroyed()).map(w => ({title: w.getTitle(), visible: w.isVisible()}));
  // In one step: the test reads this file while it is being written.
  fs.writeFileSync(file('.state.tmp'), JSON.stringify({pid: process.pid, windows})); fs.renameSync(file('.state.tmp'), file('.state.json'));
};
let first = null;
app.on('browser-window-created', (_, w) => { first = first || w; });
app.once('will-quit', () => fs.writeFileSync(file('.quit'), String(Date.now())));
setInterval(() => {
  try { state(); } catch { /* the window list is mid-change */ }
  try {
    const cmd = fs.readFileSync(file('.cmd'), 'utf8'); fs.rmSync(file('.cmd'));
    if (cmd === 'close' && first && !first.isDestroyed()) first.close();
    if (cmd === 'quit') app.quit();
  } catch { /* no command */ }
}, 200).unref();
require(path.resolve('src', 'main', 'main.cjs'));
