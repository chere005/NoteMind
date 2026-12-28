// Drives the real editor in a hidden window for the editor-fixes checks: opens notes, clicks, types and reads what would be saved.
// Every case runs, also after one failed, so a run on older source shows each fault by name. Loaded through test/hidden-runner.cjs.
const {app} = require('electron'), fs = require('node:fs'), path = require('node:path');

// The Mac's own keys for what Ctrl+A, Home, End, Ctrl+Home and Ctrl+End do elsewhere. AppKit turns such a key into an editing command,
// which a key sent to a hidden window does not get, so the command goes along; the page can still prevent it, as with a real key.
const MAC_KEYS = {
  'a+control': ['a', 'KeyA', 65, 'selectAll'],
  'Home': ['ArrowLeft', 'ArrowLeft', 37, 'moveToLeftEndOfLine'], 'End': ['ArrowRight', 'ArrowRight', 39, 'moveToRightEndOfLine'],
  'Home+control': ['ArrowUp', 'ArrowUp', 38, 'moveToBeginningOfDocument'], 'End+control': ['ArrowDown', 'ArrowDown', 40, 'moveToEndOfDocument'],
};
const macKey = (keyCode, modifiers) => {
  const shift = modifiers.includes('shift'), found = MAC_KEYS[[keyCode, ...modifiers.filter(name => name !== 'shift')].join('+')];
  if (!found) return null;
  const [key, code, windowsVirtualKeyCode, command] = found;
  return {key, code, windowsVirtualKeyCode, modifiers: 4 | (shift ? 8 : 0), commands: [command + (shift && command !== 'selectAll' ? 'AndModifySelection' : '')]};
};

module.exports = function editorPage(name, run, limit = 240000) {
  const root = path.resolve('test-results/' + name + '-' + Date.now());
  fs.mkdirSync(root, {recursive: true});
  process.env.NOTEMIND_DATA = path.join(root, 'data');
  process.env.NOTEMIND_HOME = path.join(root, 'home');
  app.setPath('documents', root);
  app.disableHardwareAcceleration();
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const report = {root, cases: []};
  const finish = error => {
    if (error) report.error = error.stack || String(error);
    report.ok = !error && report.cases.length > 0 && report.cases.every(item => item.ok);
    fs.writeFileSync(path.resolve('test-results', name + '.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  };
  let started = false;
  app.on('browser-window-created', (_, w) => {
    if (started) return;
    started = true;
    w.setContentSize(1200, 900);
    w.webContents.setBackgroundThrottling(false);
    w.webContents.once('did-finish-load', async () => {
      const contents = w.webContents, js = source => contents.executeJavaScript(source);
      const page = {
        contents, js, pause, report,
        equal(actual, expected, what = 'text') {
          if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(what + ': got ' + JSON.stringify(actual) + ', wanted ' + JSON.stringify(expected));
        },
        ok(value, what) { if (!value) throw Error(what); },
        // The Markdown that would be saved now, without the blank lines at its ends.
        saved: () => js('currentText().trim()'),
        html: () => js(`(()=>{const copy=rich.cloneNode(true);copy.querySelectorAll('[data-editor-control]').forEach(n=>n.remove());return copy.innerHTML;})()`),
        async open(text, file = null) {
          await js(`addTab({path:${JSON.stringify(file)},text:${JSON.stringify(text)},assets:{},meta:{}});switchMode(true);rich.focus();void 0`);
          await pause(80);
        },
        // The visible New button, so the note starts exactly as a new one does.
        async fresh() { await js(`$('new').click();void 0`); await pause(120); },
        // What the note looks like once it is drawn again from what was saved: its text, block by block, and its Markdown.
        async redrawn() {
          await js('switchMode(false);void 0'); await pause(40);
          await js('switchMode(true);void 0'); await pause(80);
          return page.saved();
        },
        // Saving, then drawing the note again and saving once more, must give the same Markdown both times.
        async keeps(expected, what = 'saved Markdown') {
          const first = await page.saved();
          if (expected !== undefined) page.equal(first, expected, what);
          await js('switchMode(false);void 0'); await pause(40);
          await js('switchMode(true);richChanged=true;void 0'); await pause(80);
          page.equal(await page.saved(), first, what + ', drawn again');
          return first;
        },
        async command(id) { await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'${id}'}));void 0`); await pause(40); },
        async click({x, y}, clickCount = 1, modifiers = []) {
          contents.sendInputEvent({type: 'mouseMove', x, y});
          for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({type, x, y, button: 'left', clickCount, modifiers});
          await pause(70);
        },
        async key(keyCode, char, modifiers = []) {
          const mac = process.platform === 'darwin' && macKey(keyCode, modifiers);
          if (mac) {
            const attached = contents.debugger.isAttached(); if (!attached) contents.debugger.attach('1.3');
            await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type: 'rawKeyDown', ...mac});
            await contents.debugger.sendCommand('Input.dispatchKeyEvent', {type: 'keyUp', ...mac, commands: []});
            if (!attached) contents.debugger.detach();
            await pause(35);
            return;
          }
          contents.sendInputEvent({type: 'keyDown', keyCode, modifiers});
          if (char) contents.sendInputEvent({type: 'char', keyCode: char, modifiers});
          contents.sendInputEvent({type: 'keyUp', keyCode, modifiers});
          await pause(35);
        },
        enter: modifiers => page.key('Enter', '\r', modifiers),
        async type(text) { for (const char of text) await page.key(char, char); },
        // Where `text` is on screen: its start, middle or end. Rounded up, the end can be on the link behind the text: then one pixel less.
        spot: (text, edge = 'end') => js(`(()=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){
          const at=n.nodeValue.indexOf(${JSON.stringify(text)});if(at<0||n.parentElement.closest('[data-editor-control]'))continue;
          const r=document.createRange();r.setStart(n,at);r.setEnd(n,at+${text.length});n.parentElement.scrollIntoView({block:'nearest'});const b=r.getClientRects()[0];
          const x=Math.round('${edge}'==='start'?b.left:'${edge}'==='end'?b.right-1:b.left+b.width/2),y=Math.round(b.top+b.height/2),link=e=>e?.closest('a');
          return{x:'${edge}'==='end'&&link(document.elementFromPoint(x,y))!==link(n.parentElement)?x-1:x,y};}throw Error('no text '+${JSON.stringify(text)});})()`),
        async caret(text, edge) { await page.click(await page.spot(text, edge)); },
        async through(from, to) { await page.caret(from, 'start'); await page.click(await page.spot(to, 'end'), 1, ['shift']); },
        // One, two and three clicks at one place, as a person selects a word or a paragraph.
        async times(text, count) { const at = await page.spot(text, 'middle'); for (let n = 1; n <= count; n++) await page.click(at, n); },
        // Clicks a toolbar menu and the rows named, the last of them inside a submenu when there are several.
        async menu(id, ...labels) {
          const centre = source => js(`(()=>{const node=${source};if(!node)throw Error('nothing to click: '+${JSON.stringify(labels.join(' > '))});const b=node.getBoundingClientRect();return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)};})()`);
          await page.click(await centre(`$('${id}')`));
          for (const label of labels) { await page.click(await centre(`[...document.querySelectorAll('[role^=menuitem]')].filter(n=>n.getClientRects().length&&n.textContent.includes(${JSON.stringify(label)})).at(-1)`)); await pause(120); }
        },
        // Composed text, as an input method enters it.
        async compose(text) {
          const attached = contents.debugger.isAttached(); if (!attached) contents.debugger.attach('1.3');
          for (let n = 1; n <= text.length; n++) await contents.debugger.sendCommand('Input.imeSetComposition', {text: text.slice(0, n), selectionStart: n, selectionEnd: n});
          await contents.debugger.sendCommand('Input.insertText', {text}); if (!attached) contents.debugger.detach(); await pause(60);
        },
      };
      const only = process.env.EDITOR_CASE;
      const test = async (title, body) => {
        if (only && !title.includes(only)) return;
        try { await body(); report.cases.push({name: title, ok: true}); }
        catch (error) { report.cases.push({name: title, ok: false, error: error.message}); }
        await js(`document.querySelectorAll('dialog[open]').forEach(d=>d.close());void 0`).catch(() => {});
      };
      try {
        for (let n = 0; n < 200 && !await js('!!window.NoteMindNotes?.ready'); n++) await pause(50);
        await pause(300);
        await run(page, test);
        finish();
      } catch (error) { finish(error); }
    });
  });
  const appSource = process.env.NOTEMIND_TEST_APP || path.resolve('src');
  require(path.join(appSource, 'ocr', 'index-images.cjs')).createIndexer = () => Object.assign(
    async () => ({count: 0, errors: []}),
    {activity() {}, foreground: async run => run(), dispose: async () => {}},
  );
  require(path.join(appSource, 'main', 'main.cjs'));
  setTimeout(() => finish(Error('the check took too long')), limit).unref();
};
