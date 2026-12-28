// Saving leaves the caret and the selection where they are. Before, every Save drew the page again and put the caret at the start of the note, so
// what was typed next went there. Run: electron test/hidden-runner.cjs save-caret-app
const fs = require('node:fs'), path = require('node:path'), {dialog} = require('electron'), {randomUUID} = require('node:crypto');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
require('electron').app.commandLine.appendSwitch('disable-frame-rate-limit');
require('./helpers/editor-page.cjs')('save-caret-app', async (page, test) => {
  const nmdoc = require('../src/archive/nm-document.cjs'), dir = path.join(page.report.root, 'notes'); fs.mkdirSync(dir, {recursive: true}); let count = 0;
  const until = async (what, ready) => { for (let n = 0; n < 1200; n++) { if (await ready()) return; await page.pause(50); } throw Error('Timed out waiting for ' + what); };
  const write = async (kind, text, assets = {}) => {
    const file = path.join(dir, 'note-' + ++count + '.' + kind);
    if (kind === 'nm') await nmdoc.write({id: randomUUID(), text, assets, meta: {}}, file, {workRoot: path.join(page.report.root, 'w')}); else fs.writeFileSync(file, text);
    return file;
  };
  const open = async file => {
    await page.js(`window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:${JSON.stringify(file)}}));void 0`);
    await until('the note', () => page.js(`activeTab?.doc?.path?.endsWith(${JSON.stringify(path.basename(file))})??false`)); await page.js('switchMode(true);rich.focus();void 0'); await page.pause(200);
  };
  const click = async () => { await page.js(`$('status').textContent='';$('save').click();void 0`); };
  const done = async () => { await until('Save', () => page.js(`/^Saved/.test($('status').textContent)`)); await page.pause(150); };
  const save = async () => { await click(); await done(); };
  const read = async file => (file.endsWith('.nm') ? (await nmdoc.read(file, {assets: 'inline'})).text : fs.readFileSync(file, 'utf8')).trim();
  const select = (from, to) => page.js(`(()=>{const at=(text,end)=>{const w=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=w.nextNode();n;n=w.nextNode()){const i=n.data.indexOf(text);if(i>=0)return[n,i+(end?text.length:0)];}throw Error('no '+text);};getSelection().setBaseAndExtent(...at(${JSON.stringify(from)},false),...at(${JSON.stringify(to)},true));})()`);
  // Only the paragraphs that are not as wanted, so a failure can be read.
  const same = (text, wanted) => { const is = text.trim().split('\n\n'), want = wanted.trim().split('\n\n'); page.equal(is.filter((line, n) => line !== want[n]), want.filter((line, n) => line !== is[n])); };
  const long = Array.from({length: 40}, (_, i) => 'Paragraph ' + i + ' alpha' + i + ' beta' + i + ' gamma.').join('\n\n') + '\n';

  for (const kind of ['nm', 'md']) {
    await test('.' + kind + ': typing goes on at the caret after each Save, in changed and unchanged text', async () => {
      const file = await write(kind, long); await open(file); await page.caret('beta30'); await save(); await page.type('x'); await save(); await page.type('y'); await save(); await save(); await page.type('z'); await save();
      same(await read(file), long.replace('beta30', 'beta30xyz'));
    });
    await test('.' + kind + ': a selection made before or during Save stays, and a style goes to it', async () => {
      const file = await write(kind, long); await open(file); await page.caret('beta30'); await page.type('x');
      await select('alpha31', 'alpha31'); await save(); page.equal(await page.js('getSelection().toString()'), 'alpha31');
      await page.caret('beta32'); await page.type('x'); await click(); await select('alpha33', 'alpha33'); await done(); await page.command('fmtBold'); await save();
      same(await read(file), long.replace('beta30', 'beta30x').replace('beta32', 'beta32x').replace('alpha33', '**alpha33**'));
    });
    await test('.' + kind + ': the Markdown view keeps its caret and selection too', async () => {
      const file = await write(kind, long); await open(file); await page.js(`switchMode(false);source.focus();source.setSelectionRange(700,712,'backward');void 0`); await page.pause(80); await save();
      page.equal(await page.js('[source.selectionStart,source.selectionEnd,source.selectionDirection]'), [700, 712, 'backward']);
    });
  }
  const places = 'First\n\n- one\n- two\n\n| a | b |\n| --- | --- |\n| cell | next |\n\n> quote\n\n```js\ncode here\n```\n\n- [ ] task\n\nLast\n';
  // The page is drawn again when saving changes the text, here a picture that gets another name, or when the note gets a file.
  await test('the caret comes back to its place when the page has to be drawn again', async () => {
    for (const word of ['First', 'two', 'cell', 'quote', 'code here', 'task', 'Last']) {
      await page.js(`addTab({path:null,text:${JSON.stringify(places + '\n![Shot](img/a.png)\n')},assets:${JSON.stringify({'img/a.png': PNG})},meta:{}});switchMode(true);rich.focus();void 0`); await page.pause(150);
      await page.caret(word); await page.type('x'); const wanted = (await page.saved()).replace(word + 'x', word + 'xy'); await page.js('NoteMindHistory.keepCaret(()=>{doc.text=currentText();refreshEditor();NoteMindWriting.decorate();});void 0');
      await page.type('y'); page.equal(await page.saved(), wanted, word);
    }
  });
  await test('an empty line, a place beside a picture and a backward selection come back as well', async () => {
    await page.open('One\n\nTwo\n'); await page.caret('One'); await page.enter(); await page.js('NoteMindHistory.keepCaret(()=>{const html=rich.innerHTML;rich.innerHTML=html;});void 0'); await page.type('new'); page.equal(await page.saved(), 'One\n\nnew\n\nTwo');
    await page.js(`addTab({path:null,text:'Before ![Shot](img/a.png) after',assets:${JSON.stringify({'img/a.png': PNG})},meta:{}});switchMode(true);rich.focus();void 0`); await page.pause(150);
    await page.js(`(()=>{const image=rich.querySelector('img'),r=document.createRange();r.setStartAfter(image);getSelection().removeAllRanges();getSelection().addRange(r);NoteMindHistory.keepCaret(()=>{const html=rich.innerHTML;rich.innerHTML=html;});})()`); await page.type('x');
    page.ok(/^Before !\[Shot\]\(img\/a\.png\)(\{[^}]*\})?x after$/.test(await page.saved()), await page.saved());
    await page.open('Alpha **bold** tail\n\nEnd\n'); await page.js(`(()=>{const w=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);let end,bold;for(let n=w.nextNode();n;n=w.nextNode()){if(n.data==='bold')bold=n;if(n.data.includes('End'))end=n;}getSelection().setBaseAndExtent(end,2,bold,1);NoteMindHistory.keepCaret(()=>{const html=rich.innerHTML;rich.innerHTML=html;});})()`);
    page.equal(await page.js(`(()=>{const s=getSelection();return[s.anchorNode.data.slice(0,s.anchorOffset),s.focusNode.data.slice(s.focusOffset)];})()`), ['En', 'old']);
  });
  await test('the first Save of a new note keeps the caret, as a note and as a Markdown file', async () => {
    const ask = dialog.showSaveDialog;
    try {
      for (const kind of ['nm', 'md']) {
        const file = path.join(dir, 'new-' + kind + '.' + kind); dialog.showSaveDialog = async () => ({canceled: false, filePath: file});
        await page.open('One line\n\nTwo lines\n\nThree\n'); await page.caret('Two'); await page.type('x'); await save(); await page.type('y'); await save(); page.equal(await read(file), 'One line\n\nTwoxy lines\n\nThree', kind);
      }
    } finally { dialog.showSaveDialog = ask; }
  });
  await test('a newer file from disk keeps the caret at its text', async () => {
    const file = await write('md', long); await open(file); await page.caret('beta30'); await page.pause(100);
    fs.writeFileSync(file, 'New first line.\n\n' + long); await page.js('NoteMindNotes.reloadFromDisk(activeTab,activeTab.doc.path).then(()=>0)'); await until('the newer file', () => page.js(`rich.textContent.includes('New first line')`)); await page.pause(200);
    await page.type('x'); same(await page.saved(), ('New first line.\n\n' + long).replace('beta30', 'beta30x'));
  });
});
