// Where two kinds of block meet in the real editor: a selection out of a code block, the caret beside a table, and a drawing inside a quote
// or a list item. Run: electron test/hidden-runner.cjs editor-fixes-edges-app
require('./helpers/editor-page.cjs')('editor-fixes-edges-app', async (page, test) => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const SVG = 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMCIgaGVpZ2h0PSIxMCIvPg==';
  // A note with a picture and a drawing to refer to, and with the headings named in `collapsed` closed.
  const open = async (text, collapsed = []) => {
    await page.js(`addTab({path:null,text:${JSON.stringify(text)},assets:{'img/a.png':'${PNG}','img/d.svg':'${SVG}'},meta:{graphicsPanes:{'img/d.svg':{version:1}},collapsed:${JSON.stringify(collapsed)}}});switchMode(true);rich.focus();void 0`);
    await page.pause(120);
    // A hidden window draws only now and then: until it does, the handles of a table in the note before lie over this one and take its clicks.
    for (let n = 0; n < 60 && await page.js(`[...document.querySelectorAll('.table-handle')].some(handle=>handle.getClientRects().length>0)`); n++) await page.pause(50);
  };
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(80); };
  const paste = (text, html = '') => page.js(`(()=>{const d=new DataTransfer();if(${!!text})d.setData('text/plain',${JSON.stringify(text)});if(${!!html})d.setData('text/html',${JSON.stringify(html)});rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()`);
  const keys = {
    'typing': () => page.type('X'), 'Backspace': () => page.key('Backspace'), 'Delete': () => page.key('Delete'),
    'Return': () => page.enter(), 'pasting': async () => { await paste('X'); await page.pause(60); },
  };
  // A deletion that comes without the bare key: with Ctrl or Option held, from a menu or an input method.
  const erase = type => page.js(`rich.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'${type}'}));void 0`).then(() => page.pause(40));
  // The draft saves itself a moment later, on a slow machine before the look. It writes over no message, so its own words mean nothing was said.
  const status = () => page.js(`$('status').textContent.replace(/^Draft saved$/,'Ready')`), ready = () => page.js(`$('status').textContent='Ready';void 0`);
  const CODE = 'before\n\n```\nalpha\nbeta\n```\n\n';
  const code = {typing: 'alpha\nbX', Backspace: 'alpha\nb', Delete: 'alpha\nb', Return: 'alpha\nb\n', pasting: 'alpha\nbX'};

  await test('a selection from code into a paragraph leaves the rest of the paragraph what it was', async () => {
    const rest = 'words **bold cc** and [link dd](https://example.com/x) with note^[foot ee], ![pic](img/a.png) and `code ff` end.';
    const text = CODE + 'paragraph ' + rest + '\n\nafter';
    for (const [name, press] of Object.entries(keys)) {
      await open(text); await page.through('eta', 'paragraph'); await press();
      await page.keeps('before\n\n```\n' + code[name] + '\n```\n\n' + rest + '\n\nafter', name);
      await open(text); await page.through('eta', 'paragraph'); await press(); await undo();
      page.equal(await page.saved(), text, 'one Undo after ' + name);
    }
    await open(text); await page.through('eta', 'paragraph'); await page.type('XY'); await page.enter(); await page.type('Z');
    await page.keeps('before\n\n```\nalpha\nbXY\nZ\n```\n\n' + rest + '\n\nafter', 'typing on in the code');
  });

  await test('text copied with its footnotes in another window goes into the code with its lines, and the rest of the paragraph stays', async () => {
    await open(CODE + 'paragraph words^[foot ee] end.'); await page.through('eta', 'paragraph');
    await paste('one\ntwo', '<div data-notemind-clip="from-another-window"><p>one</p><p>two</p></div>'); await page.pause(60);
    await page.keeps('before\n\n```\nalpha\nbone\ntwo\n```\n\nwords^[foot ee] end.');
  });

  await test('such a selection takes whole blocks between, and a block it reaches the end of', async () => {
    const text = CODE + 'middle one\n\n- item two\n\n![pic](img/a.png)\n\nparagraph words^[foot ee] end.\n\nafter';
    for (const name of ['typing', 'Backspace', 'Delete']) {
      await open(text); await page.through('eta', 'paragraph'); await keys[name]();
      await page.keeps('before\n\n```\n' + code[name] + '\n```\n\nwords^[foot ee] end.\n\nafter', name + ' over a picture');
      if (name !== 'typing') page.equal(await page.js(`Object.keys(doc.assets).includes('img/a.png')`), false, name + ': the picture that went is still held');
      await undo(); page.equal(await page.saved(), text, 'Undo after ' + name);
      page.ok(await page.js(`!!rich.querySelector('img[data-asset="img/a.png"]')`), 'Undo after ' + name + ' brings no picture back');
    }
    await open(CODE + 'paragraph words\n\nafter'); await page.through('eta', 'paragraph words'); await page.key('Backspace');
    await page.keeps('before\n\n```\nalpha\nb\n```\n\nafter', 'to the end of the paragraph');
  });

  await test('such a selection into a list, a task, a quote, a callout, a heading, other code or a table', async () => {
    const link = '[link](https://example.com/x)';
    for (const [name, below, left] of [
      ['list', '- paragraph ' + link + ' item\n- second item', '-   ' + link + ' item\n-   second item'],
      ['task', '- [x] paragraph ' + link + ' task', '-   [x]  ' + link + ' task'],
      ['quote', '> first line\n>\n> paragraph ' + link + ' quoted', '> ' + link + ' quoted'],
      ['callout', '> [!TIP]\n> first line\n>\n> paragraph ' + link + ' here', '> [!TIP]\n> ' + link + ' here'],
      ['heading', '## paragraph ' + link + ' heading', '## ' + link + ' heading'],
      ['code', '```js\nparagraph words;\nline2\n```', null],
      ['table', '| paragraph ' + link + ' | b |\n| --- | --- |\n| c | d |', '| ' + link + ' | b |\n| --- | --- |\n| c | d |'],
    ]) {
      const text = CODE + below + '\n\nafter';
      await open(text); await page.through('eta', 'paragraph'); await page.type('X');
      if (left) page.equal((await page.keeps(undefined, name)).replace(/ +/g, ' '), ('before\n\n```\nalpha\nbX\n```\n\n' + left + '\n\nafter').replace(/ +/g, ' '), name);
      await undo(); page.equal(await page.saved(), text, 'Undo in a ' + name);
    }
  });

  await test('what is left of a line of plain words joins the code, and a selection from the first letter of the code leaves a line of text', async () => {
    await open(CODE + 'paragraph words **bold** and https://example.com/x\n\nafter'); await page.through('eta', 'paragraph '); await page.type('X');
    await page.keeps('before\n\n```\nalpha\nbXwords bold and https://example.com/x\n```\n\nafter', 'plain words');
    await open(CODE + 'paragraph [link](https://example.com/x) end\n\nafter'); await page.through('alpha', 'paragraph '); await page.type('X');
    page.equal((await page.keeps(undefined, 'the whole code')).replace(/X /, 'X'), 'before\n\nX[link](https://example.com/x) end\n\nafter', 'the whole code');
  });

  await test('Backspace below code and Delete at its end leave a line that holds more than words where it is', async () => {
    const press = async (text, at, edge, key) => {
      await open(text); await ready(); await page.caret(at, edge); await page.key(key); await page.pause(40);
    };
    for (const [name, rest] of [['a picture', 'words ![pic](img/a.png) end'], ['a drawing', 'words ![Drawing](img/d.svg) end'], ['a footnote', 'words^[foot ee] end'], ['a link', 'words [link](https://example.com/x) end']]) {
      const text = CODE + rest + '\n\nafter';
      for (const [key, at, edge] of [['Backspace', 'words', 'start'], ['Delete', 'beta', 'end']]) {
        await press(text, at, edge, key); page.equal(await page.saved(), text, key + ', ' + name); page.equal(await status(), 'Code holds plain text only, so that line stays below it.', key + ', ' + name + ': the status line');
        await page.type('X'); await page.keeps(text.replace('beta', 'betaX'), key + ', ' + name + ': the caret is at the end of the code');
      }
    }
    await press(CODE + '- [ ] words^[foot ee] end\n\nafter', 'beta', 'end', 'Delete'); page.ok(/words\^\[foot ee\] end/.test(await page.saved()), 'a task below the code');
    await press('> ```\n> beta\n> ```\n>\n> words^[foot ee] end\n\nafter', 'words', 'start', 'Backspace'); page.ok(/> words\^\[foot ee\] end/.test(await page.saved()), 'in a quote');
    // Plain words join as before.
    for (const [key, at, edge] of [['Backspace', 'words', 'start'], ['Delete', 'beta', 'end']]) {
      await press(CODE + 'words **bold** end\n\nafter', at, edge, key); page.equal(await page.saved(), 'before\n\n```\nalpha\nbetawords bold end\n```\n\nafter', key + ', plain words'); page.equal(await status(), 'Ready', key + ', plain words: the status line');
    }
    // Delete takes a picture on a line of its own, as below other text: from the page and the note too, not only from the saved text.
    const held = () => page.js(`[rich.querySelectorAll('img[data-asset]').length,!!doc.assets['img/a.png']]`);
    await press(CODE + '![pic](img/a.png)\n\nafter', 'beta', 'end', 'Delete'); page.equal(await page.saved(), CODE + 'after', 'a picture on a line of its own'); page.equal(await held(), [0, false], 'the deleted picture');
    await undo(); page.equal(await page.saved(), CODE + '![pic](img/a.png)\n\nafter', 'Undo, a picture on a line of its own'); page.equal(await held(), [1, true], 'Undo, the picture');
    for (const [name, line] of [['a quote', '> ![pic](img/a.png)'], ['a list item', '- ![pic](img/a.png)']]) {
      await press(CODE + line + '\n\nafter', 'beta', 'end', 'Delete'); page.ok((await page.saved()).includes('![pic](img/a.png)'), 'a picture in ' + name); page.equal(await held(), [1, true], 'a picture in ' + name + ', on the page');
    }
  });

  await test('only what would join the code is asked for: its own line, and nothing where the code is empty', async () => {
    const link = '[link](https://example.com/x)', stays = 'Code holds plain text only, so that line stays below it.', head = 'before\n\n```\nalpha\nbeta';
    for (const [name, text, at, edge, key, wanted, said] of [
      ['a break above the link, Backspace', CODE + 'plain one  \nsecond ' + link + '\n\nafter', 'plain', 'start', 'Backspace', head + 'plain one\n```\n\nsecond ' + link + '\n\nafter', 'Ready'],
      ['a break above the link, Delete', CODE + 'plain one  \nsecond ' + link + '\n\nafter', 'beta', 'end', 'Delete', head + 'plain one\n```\n\nsecond ' + link + '\n\nafter', 'Ready'],
      ['a break behind the link', CODE + 'first ' + link + '  \nsecond\n\nafter', 'beta', 'end', 'Delete', null, stays],
      ['a link in the sub-item', CODE + '- plain cc\n    - sub ' + link + '\n\nafter', 'beta', 'end', 'Delete', head + 'plain cc\n```\n\n-   -   sub ' + link + '\n\nafter', 'Ready'],
      ['a link in the second paragraph of an item', CODE + '- plain cc\n\n    second ' + link + '\n\nafter', 'beta', 'end', 'Delete', head + 'plain cc\n```\n\n-   second ' + link + '\n\nafter', 'Ready'],
      ['a link in the first paragraph of an item', CODE + '- first ' + link + '\n\n    second\n\nafter', 'beta', 'end', 'Delete', null, stays],
      ['words right behind the code of an item, Delete', '- item\n  ```\n  code kk\n  ```\n  words ' + link + ' end\n\nafter', 'code kk', 'end', 'Delete', null, stays],
      ['words right behind the code of an item, Backspace', '- item\n  ```\n  code kk\n  ```\n  words ' + link + ' end\n\nafter', 'words', 'start', 'Backspace', null, stays],
      ['a picture right behind the code of an item', '- item\n  ```\n  code kk\n  ```\n  ![pic](img/a.png) end\n\nafter', 'code kk', 'end', 'Delete', null, stays],
      ['an empty block of code, Backspace', 'before\n\n```\n\n```\n\nwords ' + link + ' end\n\nafter', 'words', 'start', 'Backspace', 'before\n\nwords ' + link + ' end\n\nafter', 'Ready'],
      ['code of blank lines', 'before\n\n```\n\n\n```\n\nwords ' + link + ' end\n\nafter', 'words', 'start', 'Backspace', null, stays],
      ['a mail address', CODE + 'write me' + '@example.com now\n\nafter', 'write', 'start', 'Backspace', head + 'write me' + '@example.com now\n```\n\nafter', 'Ready'],
    ]) {
      await open(text); await ready(); await page.caret(at, edge); await page.key(key); await page.pause(40);
      page.equal(await page.saved(), wanted ?? text, name); page.equal(await status(), said, name + ': the status line');
      if (wanted) { await undo(); page.equal(await page.saved(), text, 'Undo, ' + name); }
    }
    await open('before\n\n```\n\n```\n\nwords ' + link + ' end\n\nafter'); await page.js(`(()=>{const code=rich.querySelector('pre > code');getSelection().collapse(code.firstChild||code,0);})()`); await page.key('Delete');
    page.equal(await page.saved(), 'before\n\nwords ' + link + ' end\n\nafter', 'an empty block of code, Delete');
    // Backspace inside a word, far below the code, copies nothing of the note.
    await open(CODE + Array.from({length: 40}, (_, n) => 'line ' + n + ' **bold** words').join('\n\n') + '\n\nlast word'); await page.caret('last wo');
    page.equal(await page.js(`(()=>{const own=Range.prototype.cloneContents;let copies=0;Range.prototype.cloneContents=function(){copies++;return own.call(this);};try{rich.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'deleteContentBackward'}));}finally{Range.prototype.cloneContents=own;}return copies;})()`), 0, 'copies of the note for one Backspace');
  });

  await test('a cut, a drag, an input method and what a menu puts in keep the rest of that line as well', async () => {
    const rest = '[link](https://example.com/x) note^[foot ee] end', text = CODE + 'paragraph ' + rest + '\n\nafter', cut = 'before\n\n```\nalpha\nb\n```\n\n' + rest + '\n\nafter';
    const input = type => page.js(`rich.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,cancelable:true,inputType:'${type}'}))`);
    for (const [name, run, wanted] of [
      ['a cut with the keyboard', () => input('deleteByCut'), cut], ['a drag', () => input('deleteByDrag'), cut],
      ['a cut of the app itself', () => page.js('NoteMindImageGaps.removeSelection();void 0'), cut],
      ['an input method', () => page.js(`rich.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));document.execCommand('insertText',false,'e');rich.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'e'}));void 0`), cut.replace('\nb\n', '\nbe\n')],
      ['a date', () => page.js(`NoteMindWriting.insertText('today');void 0`), cut.replace('\nb\n', '\nbtoday\n')],
      ['a line of Markdown', () => page.js(`NoteMindWriting.insertMarkdown('one **two**');void 0`), cut.replace('\nb\n', '\nbone two\n')],
      ['a picture', () => page.js(`NoteMindWriting.insertMarkdown('![new](img/a.png)');void 0`), cut.replace('```\n\n[', '```\n\n![new](img/a.png)\n\n[')],
      ['a page break', () => page.js(`NoteMindWriting.insertMarkdown('\\\\newpage');void 0`), cut.replace('```\n\n[', '```\n\n\\newpage\n\n[')],
    ]) {
      await open(text); await page.through('eta', 'paragraph '); await run(); await page.pause(60);
      await page.keeps(wanted, name);
      await open(text); await page.through('eta', 'paragraph '); await run(); await page.pause(60); await undo(); page.equal(await page.saved(), text, 'one Undo after ' + name);
    }
  });

  await test('a picture, an attachment and a page break that are put into code go below it, and the code stays whole', async () => {
    const note = CODE + 'after', data = JSON.stringify({'img/a.png': PNG, 'img/d.svg': SVG, 'assets/s.txt': 'aGk='}), below = part => 'before\n\n```\nalpha\nbeta\n```\n\n' + part + '\n\nafter';
    for (const [name, part, seen] of [['a picture', '![new](img/a.png)', 'img[data-asset="img/a.png"]'], ['an attachment', '[Spec](assets/s.txt)', '.attachment-card'], ['a page break', '\\newpage', '.page-break,[data-page-break],hr']]) {
      for (const [where, go] of [['with the caret in the code', () => page.caret('alp')], ['at the end of the code', () => page.caret('beta')], ['over a part of the code', () => page.through('lp', 'bet')]]) {
        await page.js(`addTab({path:null,text:${JSON.stringify(note)},assets:${data},meta:{attachments:{'assets/s.txt':{title:'Spec',type:'text/plain',size:2}}}});switchMode(true);rich.focus();void 0`); await page.pause(120);
        await go(); await page.js(`NoteMindWriting.insertMarkdown(${JSON.stringify(part)});void 0`); await page.pause(60);
        await page.keeps(below(part), name + ' ' + where);
        if (name !== 'a page break') page.equal(await page.js(`rich.querySelectorAll(${JSON.stringify(seen)}).length`), 1, name + ' ' + where + ': shown');
        await undo(); page.equal(await page.saved(), note, 'one Undo after ' + name + ' ' + where);
      }
    }
  });

  await test('a picture over a selection from code into a table or other code, and a table put into code, go below it', async () => {
    const TABLE = '| cell aa | bb |\n| --- | --- |\n| cc | dd |', made = '| k1 | k2 |\n| --- | --- |\n| k3 | k4 |', html = '<table><tr><td>k1</td><td>k2</td></tr><tr><td>k3</td><td>k4</td></tr></table>';
    const insert = text => page.js(`NoteMindWriting.insertMarkdown(${JSON.stringify(text)});void 0`);
    for (const [name, text, from, to, wanted] of [
      ['into a table', CODE + TABLE + '\n\nafter', 'eta', 'cell ', 'before\n\n```\nalpha\nb\n```\n\n![new](img/a.png)\n\n' + TABLE.replace('cell ', '') + '\n\nafter'],
      ['into other code', CODE + 'text\n\n```\ngamma\ndelta\n```\n\nafter', 'eta', 'ga', 'before\n\n```\nalpha\nbmma\n```\n\n![new](img/a.png)\n\n```\ndelta\n```\n\nafter'],
    ]) {
      await open(text); await page.through(from, to); await insert('![new](img/a.png)'); await page.pause(60);
      await page.keeps(wanted, 'a picture ' + name);
      await undo(); page.equal(await page.saved(), text, 'one Undo after a picture ' + name);
    }
    for (const [name, put, part] of [['a table of Markdown', () => insert(made), made], ['a copied page without plain text', () => paste('', '<p>words</p>' + html), 'words\n\n' + made]]) {
      for (const at of ['bet', 'beta']) {
        await open(CODE + 'after'); await page.caret(at); await put(); await page.pause(60);
        await page.keeps(CODE + part + '\n\nafter', name + ' behind ' + at);
        await undo(); page.equal(await page.saved(), CODE + 'after', 'one Undo after ' + name + ' behind ' + at);
      }
    }
    // Over a selection the table still takes the place of what was selected.
    await open(CODE + 'paragraph words\n\nafter'); await page.through('eta', 'paragraph '); await insert(made); await page.pause(60);
    await page.keeps('before\n\n```\nalpha\nb\n```\n\n' + made + '\n\nwords\n\nafter', 'a table over a selection');
  });

  await test('a selection inside one code block, and one that ends in code, are typed over as before', async () => {
    await open(CODE + 'after'); await page.through('lpha', 'bet'); await page.type('X');
    await page.keeps('before\n\n```\naXa\n```\n\nafter', 'inside the code');
    await open('first **bold** words\n\n```\nalpha\nbeta\n```\n\nafter'); await page.through('words', 'alp'); await page.type('X');
    await page.keeps('first **bold** Xha\n\n```\nbeta\n```\n\nafter', 'from a paragraph into code');
  });

  const TABLE = 'Before aa.\n\n| Head aa | Head bb |\n| --- | --- |\n| cell cc | cell dd |\n\nAfter gg.';
  const bare = () => page.js(`[...rich.querySelectorAll('.notepad-table-scroll')].every(box=>box.childNodes.length===1&&box.firstChild.nodeName==='TABLE')`);
  const rows = () => page.js(`rich.querySelector('table').rows.length`);
  await test('Return and typing beside a table, outside its cells, make a line of their own', async () => {
    const [head, tail] = TABLE.split('\n\nAfter');
    for (const [name, go, saved] of [
      ['behind the last cell', async () => { await page.caret('cell dd'); await page.key('Right'); }, head + '\n\nnew\n\nAfter gg.'],
      ['before the table', async () => { await page.caret('Before aa.'); await page.key('Right'); }, 'Before aa.\n\nnew\n\n' + TABLE.slice(12)],
      ['from the line below', async () => { await page.caret('After', 'start'); await page.key('Left'); }, head + '\n\nnew\n\nAfter gg.'],
    ]) {
      for (const first of ['Return', 'typing']) {
        await open(TABLE); await go();
        // The keys follow at once, as a quick hand presses them.
        if (first === 'Return') page.contents.sendInputEvent({type: 'keyDown', keyCode: 'Enter'}), page.contents.sendInputEvent({type: 'char', keyCode: '\r'}), page.contents.sendInputEvent({type: 'keyUp', keyCode: 'Enter'});
        await page.type('new');
        page.equal(await rows(), 2, first + ' ' + name + ': rows of the table');
        page.ok(await bare(), first + ' ' + name + ': text stands in the box of the table');
        await page.keeps(saved, first + ' ' + name);
      }
    }
    await open(TABLE); await page.caret('cell dd'); await page.key('Right'); await page.pause(80); await paste('pasted'); await page.pause(60);
    page.ok(await bare(), 'pasted text stands in the box of the table'); await page.keeps(head + '\n\npasted\n\nAfter gg.', 'pasting behind the last cell');
    await open(TABLE); await page.caret('cell dd'); await page.enter(); await page.type('new');
    await page.keeps(head + '\n|  | new |\n\nAfter gg.', 'Return in a cell still goes down a row');
  });

  await test('Backspace below a drawing in a quote or a list item takes the drawing only, and Delete above it', async () => {
    const D = '![Drawing](img/d.svg)';
    for (const [name, text, below, above, without, joined] of [
      ['quote', 'Top.\n\n> quote kk\n> \n> ' + D + '\n> \n> quote ll\n\nLast.', 'quote ll', 'quote kk', 'Top.\n\n> quote kk\n> \n> quote ll\n\nLast.', 'Top.\n\n> quote kkquote ll\n\nLast.'],
      ['list item', 'Top.\n\n-   item kk\n    \n    ' + D + '\n    \n    item ll\n\nLast.', 'item ll', 'item kk', 'Top.\n\n-   item kk\n    \n    item ll\n\nLast.', 'Top.\n\n-   item kkitem ll\n\nLast.'],
      ['end of a quote', 'Top.\n\n> quote kk\n> \n> ' + D + '\n\nLast.', 'Last.', 'quote kk', 'Top.\n\n> quote kk\n\nLast.', 'Top.\n\n> quote kkLast.'],
    ]) {
      for (const [key, at, edge] of [['Backspace', below, 'start'], ['Delete', above, 'end']]) {
        const what = key + ' in a ' + name;
        await open(text); await page.caret(at, edge); await page.key(key);
        page.equal(await page.saved(), without, what);
        page.equal(await page.js(`[!!doc.assets['img/d.svg'],!!doc.meta.graphicsPanes?.['img/d.svg']]`), [false, false], what + ': the drawing is still held');
        await page.key(key); await page.keeps(joined, what + ', pressed again');
        await undo(); await undo();
        page.equal(await page.saved(), text, 'Undo after ' + what);
        page.equal(await page.js(`[!!doc.assets['img/d.svg'],!!doc.meta.graphicsPanes?.['img/d.svg'],rich.querySelectorAll('.graphics-pane').length]`), [true, true, 1], 'Undo after ' + what + ': the drawing');
      }
    }
    // One in a callout, in an item of its own and at the end of a line of text: the block, the item and the lines on both sides stay what they are.
    for (const [name, text, at, edge, key, without] of [
      ['first in a callout', 'Top.\n\n> [!TIP]\n> ' + D + '\n>\n> tip ll\n\nLast.', 'tip ll', 'start', 'Backspace', 'Top.\n\n> [!TIP]\n> tip ll\n\nLast.'],
      ['a callout from above', 'Top.\n\n> [!TIP]\n> ' + D + '\n>\n> tip ll\n\nLast.', 'Top.', 'end', 'Delete', 'Top.\n\n> [!TIP]\n> tip ll\n\nLast.'],
      ['an item of its own', '- item kk\n- ' + D + '\n- item ll\n\nLast.', 'item kk', 'end', 'Delete', '-   item kk\n-\n-   item ll\n\nLast.'],
      ['a task of its own', '- [ ] item kk\n- [ ] ' + D + '\n- [ ] item ll\n\nLast.', 'item kk', 'end', 'Delete', '-   [ ]  item kk\n-   [ ] <br>\n-   [ ]  item ll\n\nLast.'],
      ['the end of a line', 'Line kk ' + D + '\n\nLast.', 'Last.', 'start', 'Backspace', 'Line kk\n\nLast.'],
      ['the end of a line in a quote', '> Line kk ' + D + '\n>\n> line ll\n\nLast.', 'line ll', 'start', 'Backspace', '> Line kk\n> \n> line ll\n\nLast.'],
      ['a quote above code', '> line kk\n>\n> ' + D + '\n\n```\ncode ll\n```\n\nLast.', 'code ll', 'start', 'Backspace', '> line kk\n\n```\ncode ll\n```\n\nLast.'],
      ['the end of code', '```\ncode kk\n```\n\n> ' + D + '\n>\n> line ll\n\nLast.', 'code kk', 'end', 'Delete', '```\ncode kk\n```\n\n> line ll\n\nLast.'],
    ]) {
      await open(text); const before = await page.saved(); await page.caret(at, edge); await page.key(key); await page.pause(40);
      page.equal(await page.saved(), without, key + ', a drawing in ' + name);
      await undo(); page.equal(await page.saved(), before, 'Undo, a drawing in ' + name);
    }
    // The only line of a quote stays, and a table cell is left to the keys as it was.
    await open('Top.\n\n> ' + D + '\n\nLast.'); await page.caret('Last.', 'start'); await page.key('Backspace');
    page.equal(await page.js(`rich.querySelectorAll('.graphics-pane').length`), 0, 'a drawing alone in a quote'); page.equal(await page.js(`rich.querySelectorAll('blockquote > p').length`), 1, 'the line of that quote');
    await open('Top.\n\n> quote kk\n> \n> ' + D + '\n\n| cell aa | b |\n| --- | --- |\n| c | d |'); await page.caret('cell aa', 'start'); await page.key('Backspace');
    page.equal(await page.js(`rich.querySelectorAll('.graphics-pane').length`), 1, 'Backspace at the start of a cell below a drawing');
  });

  await test('with Shift or Ctrl held a deletion takes that drawing only as well', async () => {
    const D = '![Drawing](img/d.svg)', quote = 'Top.\n\n> quote kk\n> \n> ' + D + '\n\nLast.', items = '-   item kk\n-   ' + D + '\n-   item ll\n\nLast.';
    for (const [name, text, at, edge, act, without] of [
      ['Shift+Backspace', quote, 'Last.', 'start', () => page.key('Backspace', null, ['shift']), 'Top.\n\n> quote kk\n\nLast.'],
      ['Ctrl+Backspace', quote, 'Last.', 'start', () => erase('deleteWordBackward'), 'Top.\n\n> quote kk\n\nLast.'],
      ['Ctrl+Delete', items, 'item kk', 'end', () => erase('deleteWordForward'), '-   item kk\n-\n-   item ll\n\nLast.'],
    ]) {
      await open(text); await page.caret(at, edge); await act(); await page.pause(40);
      page.equal(await page.saved(), without, name); page.equal(await page.js(`!!doc.assets['img/d.svg']`), false, name + ': the drawing is still held');
      await undo(); page.equal(await page.saved(), text, 'Undo after ' + name);
    }
  });

  await test('Delete and Backspace at the edge of a collapsed section open it and take nothing', async () => {
    const D = '![Drawing](img/d.svg)', shown = () => page.js(`[...rich.children].filter(n=>n.getClientRects().length&&!n.matches('[data-editor-tail]')).length`), said = 'The collapsed section is open now. Nothing was deleted.';
    const word = () => erase('deleteWordForward'), one = ['0:Head aa'];
    for (const [name, inside, closed, blocks] of [
      ['a drawing in a quote', '> ' + D + '\n> \n> quote kk', one, 4], ['a drawing in a list', '-   ' + D + '\n-   more', one, 4], ['a drawing', D + '\n\nmore', one, 5], ['a picture', '![pic](img/a.png)', one, 4],
      ['text', 'Hidden words.\n\nMore.', one, 5], ['code', '```\nhidden\n```', one, 4], ['a table', '| x | y |\n| --- | --- |', one, 4], ['a collapsed section', '## Sub cc\n\nHidden words.', ['0:Head aa', '1:Sub cc'], 5],
    ]) {
      const text = '# Head aa\n\n' + inside + '\n\n# Next [bb](https://example.com/x)\n\nLast.';
      for (const [key, at, edge, act] of [['Delete', 'Head aa', 'end', () => page.key('Delete')], ['Ctrl+Delete', 'Head aa', 'end', word], ['Backspace', 'Next', 'start', () => page.key('Backspace')]]) {
        await open(text, closed); page.equal(await shown(), 3, name + ': the section is closed'); await ready(); await page.caret(at, edge); await act(); await page.pause(40);
        page.equal(await page.saved(), text, key + ', ' + name); page.equal(await status(), said, key + ', ' + name + ': the status line');
        // Delete shows what comes next to the heading; Backspace everything down to the caret.
        page.equal(await shown(), key === 'Backspace' || closed === one ? blocks : 4, key + ', ' + name + ': what is on the screen');
        await page.type('X'); page.equal(await page.saved(), text.replace(at, edge === 'end' ? at + 'X' : 'X' + at), key + ', ' + name + ': the caret stayed');
      }
    }
    // The next press does what it does in an open section; elsewhere, and with nothing below the heading, the keys are as before.
    const text = '# Head aa\n\nHidden words.\n\n# Next bb\n\nLast.';
    await open(text, one); await page.caret('Head aa'); await page.key('Delete'); await page.key('Delete'); page.equal(await page.saved(), '# Head aaHidden words.\n\n# Next bb\n\nLast.', 'Delete pressed again');
    await open(text, one); await page.caret('Head'); await page.key('Delete'); page.equal([await page.saved(), await shown()], [text.replace('Head aa', 'Headaa'), 3], 'Delete inside the heading');
    await open('# Head aa\n\n# Next bb\n\nLast.', one); await page.caret('Head aa'); await page.key('Delete'); page.equal(await page.saved(), '# Head aaNext bb\n\nLast.', 'nothing below the heading');
  });

  // Click a drawing and leave it with an arrow key, as a person does to write beside it.
  const beside = async (text, key) => {
    await open(text);
    await page.click(await page.js(`(()=>{const b=rich.querySelector('.graphics-pane').getBoundingClientRect();return{x:Math.round((b.left+b.right)/2),y:Math.round((b.top+b.bottom)/2)}})()`)); await page.pause(60); await page.key(key); await page.pause(40);
  };
  await test('what is typed, pasted or started with Return beside a drawing stays in the line, item or quote of the drawing', async () => {
    const D = '![Drawing](img/d.svg)', last = '\n\nLast.';
    const quote = '> quote kk\n> \n> ' + D + '\n> \n> quote ll' + last, tasks = '-   [ ]  task kk\n-   [ ]  ' + D + '\n-   [ ]  task ll' + last, items = '-   item kk\n-   ' + D + '\n-   item ll' + last, subs = '-   ' + D + '\n    -   item ll' + last;
    for (const [name, text, key, act, wanted] of [
      ['typing in a quote', quote, 'Right', 'type', quote.replace(D, D + 'new')], ['pasting in a quote', quote, 'Right', 'paste', quote.replace(D, D + 'new')], ['Return in a quote', quote, 'Right', 'Return', quote.replace(D, D + '  \n> new')],
      ['typing before one in a quote', quote, 'Left', 'type', quote.replace(D, 'new  \n> ' + D)],
      ['typing at the end of a quote', 'Top.\n\n> ' + D + last, 'Right', 'type', 'Top.\n\n> ' + D + 'new' + last],
      ['typing in a callout', '> [!TIP]\n> ' + D + '\n>\n> tip ll' + last, 'Right', 'type', '> [!TIP]\n> ' + D + 'new\n>\n> tip ll' + last], ['typing before one in a callout', '> [!TIP]\n> ' + D + '\n>\n> tip ll' + last, 'Left', 'type', '> [!TIP]\n> new  \n> ' + D + '\n>\n> tip ll' + last],
      ['typing in a task', tasks, 'Right', 'type', tasks.replace(D, D + 'new')], ['Return in a task', tasks, 'Right', 'Return', tasks.replace(D, D + '\n-   [ ] new')],
      ['typing in an item', items, 'Right', 'type', items.replace(D, D + 'new')], ['Return in an item', items, 'Right', 'Return', items.replace(D, D + '\n-   new')],
      ['Return above sub-items', subs, 'Right', 'Return', subs.replace(D, D + '\n-   new')],
      ['typing at the end of a line', 'Line kk ' + D + last, 'Right', 'type', 'Line kk ' + D + 'new' + last], ['Return at the end of a line', 'Line kk ' + D + last, 'Right', 'Return', 'Line kk ' + D + '\n\nnew' + last],
      ['Delete behind one', quote, 'Right', 'Delete', quote], ['Backspace before one', quote, 'Left', 'Backspace', quote],
    ]) {
      await beside(text, key); const before = await page.saved();
      if (act === 'paste') { await paste('new'); await page.pause(60); } else if (act === 'Return') { await page.enter(); await page.type('new'); } else if (act === 'type') await page.type('new'); else await page.key(act);
      page.equal((await page.saved()).replace(/\] +/g, '] '), wanted.replace(/\] +/g, '] '), name); page.equal(await page.js(`rich.querySelectorAll('.graphics-pane').length`), 1, name + ': the drawing');
      await beside(text, key);
      if (act === 'paste') { await paste('new'); await page.pause(60); } else if (act === 'Return') { await page.enter(); await page.type('new'); } else if (act === 'type') await page.type('new'); else await page.key(act);
      for (let i = 0; i < 4 && await page.saved() !== before; i++) await undo();
      page.equal(await page.saved(), before, 'Undo after ' + name);
    }
    // A click to the right of a drawing in a list leaves the caret in the drawing, where no key did anything.
    await open(items); await page.click(await page.js(`(()=>{const b=rich.querySelector('.graphics-pane').getBoundingClientRect();return{x:Math.round(b.right+30),y:Math.round((b.top+b.bottom)/2)}})()`)); await page.pause(60); await page.type('new');
    await page.keeps(items.replace(D, D + 'new'), 'a click to the right');
  });

  await test('Code Block leaves a line that holds a picture or a drawing as it is', async () => {
    const D = '![Drawing](img/d.svg)';
    for (const [name, text, at] of [
      ['a picture in the line', 'Intro aa with ![pic](img/a.png) inside.\n\nLast.', 'Intro'],
      ['a picture at the end of the line', 'Intro aa ![pic](img/a.png)\n\nLast.', 'aa'],
      ['a picture in a list item', '-   item aa ![pic](img/a.png) end\n\nLast.', 'item'],
      ['a picture in bold text', 'Intro aa **bold ![pic](img/a.png)** end.\n\nLast.', 'end'],
      ['a picture in a callout', '> [!TIP]\n> Intro aa ![pic](img/a.png)\n\nLast.', 'Intro'],
      ['a picture in a heading', '## Intro aa ![pic](img/a.png)\n\nLast.', 'Intro'],
    ]) {
      await open(text); await page.caret(at); await page.command('fmtCodeBlock'); await page.pause(60);
      page.equal(await page.saved(), text, name); page.equal(await page.js(`[rich.querySelectorAll('img[data-asset]').length,!!doc.assets['img/a.png']]`), [1, true], name + ': the picture');
    }
    // A selection that reaches such a line, too.
    await open('First.\n\nIntro aa with ![pic](img/a.png) inside.\n\nLast.'); await page.through('irst', 'Intro'); await page.command('fmtCodeBlock'); await page.pause(60);
    page.equal(await page.saved(), 'First.\n\nIntro aa with ![pic](img/a.png) inside.\n\nLast.', 'a selection into the line of a picture');
    // Lines without one become code as before: beside a picture in another line of the paragraph, with a footnote, and below a drawing.
    await open('Line aa  \nline bb ![pic](img/a.png)\n\nLast.'); await page.caret('Line'); await page.command('fmtCodeBlock'); await page.pause(60);
    page.equal(await page.saved(), '```\nLine aa\n```\n\nline bb ![pic](img/a.png)\n\nLast.', 'the line above a picture');
    await open('Note^[foot bb] here.\n\n' + D + '\n\nLast.'); await page.caret('here'); await page.command('fmtCodeBlock'); await page.pause(60);
    page.equal(await page.saved(), '```\nNote^[foot bb] here.\n```\n\n' + D + '\n\nLast.', 'a line with a footnote');
    await open('- [ ] task aa\n\nLast.'); await page.caret('task'); await page.command('fmtCodeBlock'); await page.pause(60);
    page.equal(await page.saved(), '```\ntask aa\n```\n\nLast.', 'a task');
  });

  await test('Code Block says when it leaves out the address of a link', async () => {
    const said = 'Code holds plain text only, so the address of a link was left out.', link = '[link](https://example.com/x)';
    for (const [name, text, from, to, wanted, line] of [
      ['a line with a link', 'Words ' + link + ' end\n\nLast.', 'Words', null, 'Words link end', said],
      ['a link in the middle of several lines', 'one aa\n\ntwo ' + link + '\n\nthree\n\nLast.', 'one', 'thr', 'one aa\ntwo link\nthree', said],
      ['a list item', '- item ' + link + '\n\nLast.', 'item', null, 'item link', said],
      ['an address as it is', 'See https://example.com/x and me' + '@example.com\n\nLast.', 'example', null, 'See https://example.com/x and me' + '@example.com', 'Ready'],
      ['a footnote', 'Words^[foot] end\n\nLast.', 'end', null, 'Words^[foot] end', 'Ready'],
    ]) {
      await open(text); await ready(); if (to) await page.through(from, to); else await page.caret(from);
      await page.command('fmtCodeBlock'); await page.pause(60);
      page.equal(await page.saved(), '```\n' + wanted + '\n```\n\nLast.', name); page.equal(await status(), line, name + ': the status line');
    }
    // The save of the draft, which follows at once, does not write over it.
    await open('Words ' + link + ' end'); await page.caret('Words'); await page.command('fmtCodeBlock'); await page.pause(1500); page.equal(await status(), said, 'after the draft was saved');
    // A link in another line of the paragraph is not touched, so nothing is said.
    await open('one aa  \ntwo ' + link + '\n\nLast.'); await ready(); await page.caret('one'); await page.command('fmtCodeBlock'); await page.pause(60);
    page.equal([await page.saved(), await status()], ['```\none aa\n```\n\ntwo ' + link + '\n\nLast.', 'Ready'], 'a link in another line');
  });
});
