// Hidden app check: text always has the size of the style it is in, whatever edit put it there, and a style change goes to the line the
// caret is in now. Uses real clicks, keys and drags, because the wrong sizes came from what Chromium does with them.
// Run: node_modules/.bin/electron test/hidden-runner.cjs heading-size-app
const {app} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/heading-size-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
const NOTE = '# Alpha title\n\nBody one.\n\n## Beta title\n\nBody two.\n\n### Gamma title\n\nBody three.\n';
const LINES = '# one<br>two<br>three\n\nTail\n';

// In the page: every visible text whose size is not its style's own size, every block inside a heading or paragraph, every style the
// browser wrote onto text. All three are empty in a healthy note.
function wrongSizes() {
  const own = window.ownSizes ||= Object.fromEntries(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'blockquote'].map(tag => {
    const probe = document.createElement(tag); probe.textContent = 'x'; rich.append(probe);
    const size = getComputedStyle(probe).fontSize; probe.remove(); return [tag, size];
  }));
  const wrong = [], walk = document.createTreeWalker(rich, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement, block = parent.closest('h1,h2,h3,h4,h5,h6,p,blockquote,li,td,th,pre')?.tagName.toLowerCase();
    if (!node.nodeValue.trim() || parent.closest('[contenteditable=false]') || !own[block]) continue;
    const size = getComputedStyle(parent).fontSize;
    if (size !== own[block]) wrong.push(node.nodeValue.trim() + ' is ' + size + ', not ' + own[block] + ' (' + block + ')');
  }
  for (const node of rich.querySelectorAll(':is(h1,h2,h3,h4,h5,h6,p) :is(h1,h2,h3,h4,h5,h6,p,ul,ol,blockquote,pre,table)')) wrong.push(node.tagName + ' inside ' + node.parentElement.tagName);
  for (const node of rich.querySelectorAll('span[style],b[style],strong[style],br[style],font[color],font[size]')) wrong.push('leftover style: ' + node.outerHTML.slice(0, 90));
  return wrong;
}

let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1200, 900);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const contents = w.webContents, js = source => contents.executeJavaScript(source);
    const check = (ok, name) => { if (!ok) throw Error(name); report.checks.push(name); };
    const saved = () => js('currentText().trim()');
    const same = async (expected, name) => { const text = await saved(); check(text === expected, name + ': ' + JSON.stringify(text)); };
    const healthy = async name => { const wrong = await js('wrongSizes()'); check(!wrong.length, name + (wrong.length ? ': ' + wrong.join('; ') : '')); };
    const open = async text => { await js(`addTab({path:null,text:${JSON.stringify(text)},assets:{},meta:{}});switchMode(true);rich.focus();void 0`); await pause(120); };
    const style = async id => { await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'${id}'}));void 0`); await pause(30); };
    const click = async ({x, y}, clickCount = 1, modifiers = []) => {
      contents.sendInputEvent({type: 'mouseMove', x, y});
      for (const type of ['mouseDown', 'mouseUp']) contents.sendInputEvent({type, x, y, button: 'left', clickCount, modifiers});
      await pause(150);
    };
    const key = async (keyCode, char, modifiers = []) => {
      contents.sendInputEvent({type: 'keyDown', keyCode, modifiers});
      if (char) contents.sendInputEvent({type: 'char', keyCode: char});
      contents.sendInputEvent({type: 'keyUp', keyCode, modifiers});
      await pause(60);
    };
    const type = async text => { for (const char of text) await key(char, char); };
    // Where `text` is on screen: its start, middle or end.
    const spot = (text, edge = 'end') => js(`(()=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){
      const at=n.nodeValue.indexOf(${JSON.stringify(text)});if(at<0||n.parentElement.closest('[data-editor-control]'))continue;
      const r=document.createRange();r.setStart(n,at);r.setEnd(n,at+${text.length});const b=r.getBoundingClientRect();
      return{x:Math.round('${edge}'==='start'?b.left:'${edge}'==='end'?b.right-1:b.left+b.width/2),y:Math.round(b.top+b.height/2)};}throw Error('no text '+${JSON.stringify(text)});})()`);
    const caret = async (text, edge) => click(await spot(text, edge));
    const button = () => js(`(()=>{const b=$('heading').getBoundingClientRect();return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()`);
    const pick = async label => {
      await click(await button());
      await click(await js(`(()=>{const item=[...document.querySelectorAll('[role^=menuitem]')].find(n=>n.textContent.includes(${JSON.stringify(label)}));if(!item)throw Error('no menu item');const b=item.getBoundingClientRect();return{x:Math.round(b.left+b.width/2),y:Math.round(b.top+b.height/2)}})()`));
    };
    try {
      await pause(800);
      await js(`window.wrongSizes=${wrongSizes};void 0`);

      // A line of a heading that Return made: changing it, and changing it again.
      await open(NOTE);
      await caret('Alpha title');
      await key('Enter', '\r');
      await type('second');
      for (const [label, mark] of [['Heading 3', '### '], ['Heading 2', '## '], ['Heading 1', '# '], ['Body', '']]) {
        await pick(label);
        await healthy('the second line of a heading as ' + label);
        check((await saved()).startsWith('# Alpha title\n\n' + mark + 'second\n\nBody one.'), 'only that line becomes ' + label + ': ' + JSON.stringify((await saved()).slice(0, 60)));
      }
      await type('X');
      check((await saved()).includes('\n\nsecondX\n\n'), 'the caret stays where it was in the changed line');

      for (const [line, expected] of [['one', '## one\n\n# two<br>three\n\nTail'], ['two', '# one\n\n## two\n\n# three\n\nTail'], ['three', '# one<br>two\n\n## three\n\nTail']]) {
        await open(LINES);
        await caret(line);
        await style('fmtHeading2');
        await healthy('line "' + line + '" of three as Heading 2');
        await same(expected, 'the lines keep their order and style around "' + line + '"');
        await style('undoText');
        await same('# one<br>two<br>three\n\nTail', 'one Undo takes the change to "' + line + '" back');
      }
      await open(LINES);
      await caret('two');
      await js(`NoteMindStyles.apply('ul');void 0`);
      await healthy('a list made from a line of a heading');
      await same('# one\n\n-   two\n\n# three\n\nTail', 'the list stands between the lines');
      await open(NOTE);
      await caret('Alpha title');
      await js(`NoteMindWriting.insertMarkdown('| a | b |\\n|---|---|\\n| 1 | 2 |');void 0`);
      await healthy('a table inserted from a heading');
      await open(NOTE);
      await caret('Alpha title');
      await js(`NoteMindWriting.insertMarkdown('\\n\\n\\\\newpage\\n\\n');void 0`);
      await caret('Alpha title');
      await style('fmtHeading3');
      check(/^### Alpha title\n\n\\newpage\n\n\s*Body one\./.test(await saved()), 'a page break after a heading outlives a change of the heading: ' + JSON.stringify((await saved()).slice(0, 60)));

      // Quotes, code and lists: only the line with the caret changes, and nothing moves or disappears.
      const FENCE = '```';
      for (const [text, at, edge, ids, expected, name] of [
        ['> one  \n> two  \n> three\n\nTail', 'two', 'end', ['fmtHeading3'], '> one\n\n### two\n\n> three\n\nTail', 'a line of a quote leaves the quote where it stood'],
        ['> one^[a]  \n> two^[b]\n\nTail', 'one', 'middle', ['fmtBody'], 'one^[a]\n\n> two^[b]\n\nTail', 'the rest of a quote with footnotes stays'],
        [FENCE + 'js\none\ntwo\nthree\n' + FENCE + '\n\nTail', 'two', 'middle', ['fmtHeading2', 'fmtHeading1'], FENCE + 'js\none\n' + FENCE + '\n\n# two\n\n' + FENCE + 'js\nthree\n' + FENCE + '\n\nTail', 'a line of code becomes a heading between the code around it'],
        [FENCE + 'js\ncode\n' + FENCE + '\n\nLast', 'Last', 'start', ['fmtHeading1', 'fmtHeading3', 'fmtBody', 'fmtHeading2'], FENCE + 'js\ncode\n' + FENCE + '\n\n## Last', 'the code block above the caret is left alone'],
        ['- outer\n    - inner\n- after\n\nTail', 'inner', 'middle', ['fmtHeading2'], '-   outer\n\n## inner\n\n-   after\n\nTail', 'an indented list item becomes a heading'],
        ['# Title^[note] more words\n\nTail', 'Title', 'middle', ['fmtHeading2', 'fmtHeading3'], '### Title^[note] more words\n\nTail', 'a heading with a footnote changes as a whole'],
        ['**one  \ntwo  \nthree**\n\nTail', 'two', 'middle', ['fmtHeading3'], '**one**\n\n### **two**\n\n**three**\n\nTail', 'bold over several lines stays on each of them'],
      ]) {
        await open(text + '\n');
        await caret(at, edge);
        for (const id of ids) await style(id);
        await healthy(name);
        await same(expected, name);
      }
      const through = async (from, to, fromEdge = 'start', toEdge = 'end') => { await caret(from, fromEdge); await click(await spot(to, toEdge), 1, ['shift']); };
      await open('- first\n- second\n\nTail\n');
      await through('first', 'second');
      await style('fmtHeading2');
      await same('## first\n\n## second\n\nTail', 'every selected list item becomes a heading of its own');
      await open('# One *two<br>three<br>four* five\n\nTail\n');
      await through('One', 'five');
      await style('fmtHeading3');
      await same('### One *two<br>three<br>four* five\n\nTail', 'italic text over several lines is not repeated');
      await open(NOTE);
      await caret('Beta title', 'start');
      await key('Down', null, ['shift']);
      await style('fmtHeading4');
      await same(NOTE.replace('## Beta', '#### Beta').trim(), 'a line the selection only touches keeps its style');

      // Text that an edit moves into a heading, and every later change of that heading.
      const settles = async name => {
        await healthy(name);
        for (const id of ['fmtHeading2', 'fmtHeading1', 'fmtHeading4']) { await style(id); await healthy(name + ', then ' + id); }
      };
      await open(NOTE);
      await caret('Body one.', 'start');
      await key('Backspace');
      check((await saved()).startsWith('# Alpha titleBody one.'), 'Backspace joins the line to the heading');
      await settles('Body text joined to a heading with Backspace');
      await open(NOTE);
      await caret('Alpha title');
      await key('Delete');
      check((await saved()).startsWith('# Alpha titleBody one.'), 'Delete joins the next line to the heading');
      await settles('Body text joined to a heading with Delete');
      await open(NOTE);
      await caret('Alpha', 'middle');
      await click(await spot('Beta', 'middle'), 1, ['shift']);
      await type('x');
      check(/^# Al\w*x\w*a title\n/.test(await saved()), 'typing replaces a selection over two headings: ' + JSON.stringify((await saved()).slice(0, 40)));
      await settles('a selection over two headings typed over');
      await open(NOTE);
      await through('Alpha title', 'Beta title');
      await type('Z');
      check((await saved()).startsWith('# Z\n\nBody two.'), 'typing over whole headings leaves no empty heading: ' + JSON.stringify((await saved()).slice(0, 40)));
      await open('# Alpha title\n\n## Beta title\n\nBody\n');
      await through('Alpha title', 'Beta title');
      const answered = await Promise.race([key('Enter', '\r').then(() => type('Z')).then(saved), pause(5000)]);
      check(answered === 'Z\n\nBody', 'Return over two headings replaces them: ' + JSON.stringify(answered || 'the editor hangs'));
      await open(FENCE + 'js\ncode\n' + FENCE + '\n\nPulled up\n\nTail\n');
      await caret('code');
      await key('Delete');
      await same(FENCE + 'js\ncodePulled up\n' + FENCE + '\n\nTail', 'a line joined to a code block is saved with it');

      // Dragging a word into a heading. The drag is intercepted, so nothing leaves the hidden window.
      await open(NOTE);
      contents.debugger.attach('1.3');
      const send = (method, params) => contents.debugger.sendCommand(method, params);
      let dragged = null;
      contents.debugger.on('message', (event, method, params) => { if (method === 'Input.dragIntercepted') dragged = params.data; });
      await send('Input.setInterceptDrags', {enabled: true});
      const from = await spot('three', 'middle'), to = await spot('Beta title');
      await click(from);
      await click(from, 2);
      await send('Input.dispatchMouseEvent', {type: 'mousePressed', ...from, button: 'left', buttons: 1, clickCount: 1});
      await pause(250); // macOS drags selected text only after the button is held a moment: 100 ms was too short, 200 ms enough
      for (let step = 1; step <= 6; step++) await send('Input.dispatchMouseEvent', {type: 'mouseMoved', x: from.x + step * 3, y: from.y + step, button: 'left', buttons: 1});
      await pause(120);
      check(dragged, 'the selected word can be dragged');
      for (const type of ['dragEnter', 'dragOver', 'drop']) await send('Input.dispatchDragEvent', {type, ...to, data: dragged});
      await send('Input.dispatchMouseEvent', {type: 'mouseReleased', ...to, button: 'left', buttons: 0, clickCount: 1});
      contents.debugger.detach();
      await pause(100);
      check(/^## Beta.*three/m.test(await saved()), 'the word moved into the heading: ' + JSON.stringify(await saved()));
      await settles('a word dragged into a heading');

      // The heading that changes is the one the caret is in now.
      await open(NOTE);
      await caret('Alpha title');
      await click(await button());
      await key('Escape');
      await caret('Beta title');
      await style('fmtHeading4');
      await same(NOTE.replace('## Beta', '#### Beta').trim(), 'a menu closed on another heading is forgotten');
      await open(NOTE);
      await caret('Alpha title');
      await js(`(()=>{const line=rich.querySelectorAll('p')[1].firstChild;getSelection().collapse(line,2);NoteMindStyles.apply('h3');})()`);
      await same(NOTE.replace('Body two.', '### Body two.').trim(), 'a style change right after the caret moved goes to the new line');

      // Only the browser's leftovers go: the note's own colour, bold and picture width stay, and a composition is left alone.
      await open('# Red [word]{color=red} and **bold**\n\n- item\n\nplain\n');
      await caret('plain', 'start');
      await js(`(()=>{const img=document.createElement('img');img.style.width='120px';img.dataset.imageWidth='';rich.querySelector('p').append(img);
        const span=document.createElement('span');span.style.fontSize='40px';span.textContent='kept';rich.querySelector('p').append(span);
        rich.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,inputType:'insertCompositionText'}));})()`);
      check(await js(`rich.querySelector('p span').style.fontSize==='40px'`), 'nothing is touched while text is being composed');
      await js(`rich.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));void 0`);
      check(await js(`!rich.querySelector('p span').hasAttribute('style')&&rich.querySelector('p img').style.width==='120px'`), 'then the leftover size goes and the picture keeps its width');
      check(await js(`!!rich.querySelector('h1 .nm-color-red')&&!!rich.querySelector('h1 strong')`), 'colour and bold stay');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', 'heading-size-app.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 1);
  });
});
const appSource = process.env.NOTEMIND_TEST_APP || path.resolve('src');
require(path.join(appSource, 'ocr', 'index-images.cjs')).createIndexer = () => Object.assign(
  async () => ({count: 0, errors: []}),
  {activity() {}, foreground: async run => run(), dispose: async () => {}},
);
require(path.join(appSource, 'main', 'main.cjs'));
setTimeout(() => app.exit(1), 80000).unref();
