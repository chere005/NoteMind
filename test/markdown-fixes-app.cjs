// Hidden app check: what the real editor saves after typing in a note or a Markdown file that holds everything the writer has to keep, and
// that the page of the browser gives the same Markdown as the one the other tests use. Real clicks and keys.
// Run: node_modules/.bin/electron test/hidden-runner.cjs markdown-fixes-app
const {app} = require('electron'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve('test-results/markdown-fixes-app-' + Date.now());
fs.mkdirSync(root, {recursive: true});
process.env.NOTEMIND_DATA = path.join(root, 'data');
process.env.NOTEMIND_HOME = path.join(root, 'home');
app.setPath('documents', root);
app.disableHardwareAcceleration();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const report = {root, checks: []};
const FENCE = '```';
const NOTE = [
  'First line https://example.com/my_file_name~x',
  '**Note:** text, **bold:**&#116;ight and **注意：**&#12371;れ, typed \\&lt; and =\\=x=\\=',
  '-   one\n    -   [ ] <br>\n    -\n-   [x] <br>',
  'A note[^1] and [a link][r].',
  '![A cat](https://example.invalid/cat_1.png "Cat")',
  '[^1]: The *note* text.',
  '[r]: https://x.y/a_b',
  '[x]: # (a comment)',
  '| a | b |\n| :--- | ---: |\n| 1 | 2 |',
  '````js title="a b"\n' + FENCE + '\ninside\n' + FENCE + '\n````',
  FENCE + '\n' + FENCE,
  '1.  a\n2.  b',
  '1)  c',
  '> [!TIP]\n> -   a',
  'Last',
].join('\n\n');
// A reference is written out as the link it is; its definition stays.
const CANON = NOTE.replace('[a link][r]', '[a link](https://x.y/a_b)');
const FILE = '- [ ] task\n- two\n\nPara   graph\n\n[r]: https://x.y/a_b\n\n|a|b|\n|:-|-:|\n|1|2|\n\n![x](https://example.invalid/a_b.png)\n\nLast  \n';

let started = false;
app.on('browser-window-created', (_, w) => {
  if (started) return;
  started = true;
  w.setContentSize(1200, 900);
  w.webContents.setBackgroundThrottling(false);
  w.webContents.once('did-finish-load', async () => {
    const contents = w.webContents, js = source => contents.executeJavaScript(source);
    const same = (actual, expected, name) => { if (actual !== expected) throw Error(name + ':\n' + JSON.stringify(actual) + '\nnot\n' + JSON.stringify(expected)); report.checks.push(name); };
    const key = async (keyCode, char, modifiers = []) => {
      contents.sendInputEvent({type: 'keyDown', keyCode, modifiers});
      if (char) contents.sendInputEvent({type: 'char', keyCode: char});
      contents.sendInputEvent({type: 'keyUp', keyCode, modifiers});
      await pause(40);
    };
    const type = async text => { for (const char of text) await key(char, char); };
    const open = async (text, file = null) => { await js(`addTab({path:${JSON.stringify(file)},text:${JSON.stringify(text)},assets:{},meta:{}});switchMode(true);rich.focus();void 0`); await pause(400); };
    // The caret goes behind `text`, as a click and End would put it.
    const caret = text => js(`(()=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){const at=n.nodeValue.indexOf(${JSON.stringify(text)});if(at<0)continue;rich.focus();getSelection().collapse(n,at+${text.length});return;}throw Error('no text '+${JSON.stringify(text)});})()`);
    const undo = async () => { await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'undoText'}));void 0`); await pause(60); };
    try {
      await pause(800);
      await open(NOTE);
      await caret('Last');
      await type(' one');
      const saved = await js('currentText().trim()');
      same(saved, CANON + ' one', 'typing at the end of a note changes nothing else');
      await undo();
      same(await js('currentText().trim()'), CANON, 'one Undo brings the saved note back');
      await open(saved);
      same(await js(`rich.querySelectorAll('li.task-item input[type=checkbox]').length+' '+rich.querySelectorAll('h1,h2').length+' '+rich.querySelectorAll('strong').length`), '2 0 3', 'opened again it still has its checkboxes and bold text, and no heading');
      await caret('Last one');
      await type('!');
      same(await js('currentText().trim()'), saved + '!', 'and saves the same again');

      await open('Start\n');
      await caret('Start');
      await type(' https://a.b/x_y_z_1 &lt; a_b_c');
      same(await js('currentText().trim()'), 'Start https://a.b/x_y_z_1 \\&lt; a\\_b\\_c', 'a typed address and code are saved as typed');

      await open(FILE, path.join(root, 'file.md'));
      await caret('two');
      await type('!');
      same(await js('currentText()'), FILE.replace('- [ ] task\n- two', '-   [ ]  task\n-   two!'), 'editing a list in a Markdown file leaves every other byte');
      await undo();
      same(await js('currentText()'), FILE, 'and one Undo brings the file back');

      const {render, toMarkdown} = require('../src/document/document-renderer.cjs'), {random, pageHtml, markdown} = require('./markdown-fixes-shape.cjs');
      const pages = Array.from({length: 400}, (_, i) => i % 2 ? pageHtml(random(i)) : render(markdown(random(i)), {}, {}));
      const texts = await js(`${JSON.stringify(pages)}.map(html=>NoteMindDocument.toMarkdown(html))`);
      pages.forEach((html, i) => { const expected = toMarkdown(html); if (texts[i] !== expected) same(texts[i], expected, 'page ' + i + ' ' + html); });
      report.checks.push('400 random pages give the same Markdown in the browser');
      report.ok = true;
    } catch (error) {
      report.ok = false;
      report.error = error.stack;
    }
    fs.mkdirSync('test-results', {recursive: true});
    fs.writeFileSync(path.resolve('test-results', 'markdown-fixes-app.json'), JSON.stringify(report, null, 2));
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
