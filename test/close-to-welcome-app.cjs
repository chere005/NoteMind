// Hidden app check: closing the last workspace window goes back to the Welcome screen instead of quitting, keeps
// the open drafts, the Welcome screen's workspace button brings the same window back, and Quit still ends the app.
// Run: node_modules/.bin/electron test/hidden-runner.cjs close-to-welcome-app
const {app, BrowserWindow, dialog} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/close-to-welcome-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
process.env.NOTEMIND_TEST_NO_PAD = '1';
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
const finish = code => {
  fs.mkdirSync('test-results', {recursive: true});
  fs.writeFileSync('test-results/close-to-welcome-app.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  app.exit(code);
};
const until = async (test, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await test()) return true; return false; };
let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.webContents.once('did-finish-load', async () => {
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const welcome = () => BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && x.getTitle() === 'Welcome to NoteMind');
    try {
      await pause(1200);
      await w.webContents.executeJavaScript("rich.focus();document.execCommand('insertText',false,'kept draft text');true");
      await pause(1200);
      let choices;
      const showMessageBox=dialog.showMessageBox;
      dialog.showMessageBox=async(parent,options)=>{
        const index=options?.buttons?.indexOf('Delete Permanently');
        if(index===undefined||index<0)return showMessageBox(parent,options);
        choices=options.buttons;
        return {response:index};
      };
      const removed=await w.webContents.executeJavaScript(`(async()=>{
        $('new').click();rich.focus();document.execCommand('insertText',false,'disposable draft text');
        await window.NoteMindNotes.flush();return doc.id;
      })()`);
      await w.webContents.executeJavaScript("document.querySelector('.document-tab.selected .close-tab').click();void 0");
      check(await until(async()=>!!choices&&!(await w.webContents.executeJavaScript(`tabs.some(tab=>tab.doc.id===${JSON.stringify(removed)})`))),
        'the tab Close button offers permanent deletion and removes only the chosen draft');
      check(choices.join('|')==='Save As…|Keep Draft|Delete Permanently|Cancel','the native dialog keeps save, keep-draft and cancel available');
      dialog.showMessageBox=showMessageBox;
      w.close();
      check(await until(() => welcome()?.isVisible()), 'closing the last window shows the Welcome screen');
      check(!w.isDestroyed() && !w.isVisible(), 'the workspace window is hidden, not closed, and the app keeps running');
      check(await until(async () => !w.webContents.isLoading()), 'the hidden workspace reloads like a fresh start');
      await welcome().webContents.executeJavaScript('window.notemind.start.workspace()');
      check(await until(() => w.isVisible() && !welcome()), 'the Welcome screen opens the same workspace window again');
      check(await until(async () => /kept draft text/.test(await w.webContents.executeJavaScript("document.getElementById('rich').innerText"))), 'the draft written before closing is still there');
      check(await w.webContents.executeJavaScript(`(async()=>{
        const id=${JSON.stringify(removed)},notes=window.notemind.notes;
        return !tabs.some(tab=>tab.doc.id===id)&&!(await notes.list()).some(record=>record.id===id)&&
          !(await notes.deleted()).some(record=>record.noteId===id);
      })()`),'a permanently deleted draft stays absent after reopening the window');
      app.once('will-quit', () => { report.checks.push('Quit still ends NoteMind'); report.ok = true; finish(0); });
      app.quit();
      await pause(15000);
      throw Error('Quit did not end NoteMind');
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
      finish(1);
    }
  });
});
require(path.join(process.env.NOTEMIND_TEST_APP || path.resolve('src'), 'main', 'main.cjs'));
setTimeout(() => { report.error = report.error || 'timed out'; finish(1); }, 60000).unref();
