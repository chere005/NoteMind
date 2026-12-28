// Found in the second review of the editor fixes: items that hold only a picture, hidden lines of a note, the place before a checkbox, and
// what is left of code blocks and callouts after a deletion; and in the third: the front matter of a .md file, and what stands behind a
// selection or a typed ```. Run: electron test/hidden-runner.cjs review-fixes-lines-app
const fs = require('node:fs'), path = require('node:path');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
require('electron').app.commandLine.appendSwitch('disable-frame-rate-limit');
require('./helpers/editor-page.cjs')('review-fixes-lines-app', async (page, test) => {
  const open = async text => {
    await page.js(`addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify({'img/a.png': PNG, 'assets/s.txt': 'c3BlYw=='})},meta:{}});switchMode(true);rich.focus();void 0`);
    await page.pause(100);
  };
  // From one place in the text to another, in either direction; one place alone puts the caret there.
  const select = async (from, edge, to = from, end = edge) => {
    await page.js(`(()=>{const find=(text,edge)=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){const at=n.data.indexOf(text);if(at>=0&&!n.parentElement.closest('[data-editor-control]'))return [n,at+(edge==='end'?text.length:0)];}throw Error('no text '+text);};
      rich.focus();getSelection().setBaseAndExtent(...find(${JSON.stringify(from)},'${edge}'),...find(${JSON.stringify(to)},'${end}'));})()`);
    await page.pause(30);
  };
  const paste = text => page.js(`(()=>{const d=new DataTransfer();d.setData('text/plain',${JSON.stringify(text)});rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()`).then(() => page.pause(60));
  const style = id => page.js(`NoteMindStyles.apply('${id}');void 0`).then(() => page.pause(40));
  const table = () => page.js('NoteMindTables.add();void 0').then(() => page.pause(40));
  const count = what => page.js(`rich.querySelectorAll(${JSON.stringify(what)}).length`);
  // Spaces that only line up the text of an item do not matter here; the first saved text and the one after drawing it again are the same.
  const saves = async (expected, what) => {
    const plain = text => text.replace(/^((?:[> ] ?)*)([-*+]|\d+\.) +(?:(\[[ x]\]) *)?/gm, (all, lead, sign, box) => lead + sign + ' ' + (box ? box + ' ' : '')).replace(/[^\S\n]+$/gm, '');
    page.equal(plain(await page.saved()), expected, what);
    page.equal(plain(await page.redrawn()), expected, what + ', drawn again');
  };
  const undone = async (before, what) => { await page.key('z', null, ['control']); await page.pause(80); page.equal(await page.saved(), before, 'after one Undo, ' + what); };

  // part: pictures
  await test('a list item or checkbox that holds only a picture keeps it when something else is edited', async () => {
    const note = 'Top\n\n- one\n- ![P](img/a.png)\n\nMid\n\n- [ ] ![P](img/a.png)\n- [x] two\n\nMid\n\n1. ![P](img/a.png)\n2. two';
    await open(note); await select('Top', 'end'); await page.type('x'); await saves(note.replace('Top', 'Topx'));
    await open('Top\n\n![P](img/a.png)\n\nEnd\n'); await select('Top', 'start', 'End', 'end'); await style('task');
    await saves('- [ ] Top\n- [ ] ![P](img/a.png)\n- [ ] End', 'made a checklist');
  });

  // part: hidden
  const hidden = '[//]: # (hidden)', address = '[r]: https://example.com/r';
  await test('moving a section keeps the hidden lines of the note', async () => {
    const parts = ['Top\n\n' + address, '# A\n\none\n\n' + hidden, '# B\n\ntwo'];
    await open(parts.join('\n\n') + '\n'); const before = await page.saved();
    await select('one', 'end'); await page.command('moveSectionDown'); await saves([parts[0], parts[2], parts[1]].join('\n\n'), 'down');
    await open(parts.join('\n\n') + '\n'); await select('two', 'end'); await page.command('moveSectionUp');
    page.equal(await page.saved(), [parts[0], parts[2], parts[1]].join('\n\n'), 'up'); await undone(before, 'up');
  });
  await test('a style over lines with a hidden line between them makes one block', async () => {
    for (const [id, block] of [['blockquote', '> one\n>\n> two'], ['pre', '```\none\ntwo\n```'], ['ul', '- one\n- two'], ['ol', '1. one\n2. two'], ['task', '- [ ] one\n- [ ] two']]) {
      await open('one\n\n' + hidden + '\n\ntwo\n\nEnd\n'); const before = await page.saved();
      await select('one', 'start', 'two', 'end'); await style(id); await saves(block + '\n\n' + hidden + '\n\nEnd', id);
      await open('one\n\n' + hidden + '\n\ntwo\n\nEnd\n'); await select('one', 'start', 'two', 'end'); await style(id); await undone(before, id);
    }
    // A list that was there before stays apart from one made below the hidden line.
    await open('- one\n\n' + hidden + '\n\ntwo\n'); await select('two', 'end'); await style('ul'); await saves('- one\n\n' + hidden + '\n\n- two', 'a list above');
  });

  // part: styles
  await test('a style after a typing shortcut in an item with sub-items changes the line with the caret', async () => {
    for (const box of ['', '[ ] ']) for (const [id, line] of [['h2', '## one *hi*'], ['blockquote', '> one *hi*'], ['p', 'one *hi*']]) {
      await open(`- ${box}one\n    - child\n- two\n`); await select('one', 'end'); await page.type(' *hi*'); await style(id);
      await saves(line + '\n\n- child\n- two', id + ' ' + box);
    }
    await open('- one\n    - child\n- two\n'); await select('one', 'end'); await page.type(' *hi*'); await style('ul'); await page.type('x');
    await saves('- one *hi*x\n    - child\n- two', 'list');
    // The next letter is not italic, and code gets no invisible character.
    for (const [id, line] of [['h2', '## one *hi*x'], ['pre', '```\none hix\n```']]) { await open('one\n\nEnd\n'); await select('one', 'end'); await page.type(' *hi*'); await style(id); await page.type('x'); await saves(line + '\n\nEnd', 'typed on in ' + id); }
  });

  await test('words typed right behind text that a shortcut formatted stay on the line', async () => {
    for (const [note, head, rest] of [['- one\n    - child\n- two', '- one', '\n    - child\n- two'], ['- [ ] one\n    - [ ] child', '- [ ] one', '\n    - [ ] child'], ['# one\n\nEnd', '# one', '\n\nEnd'], ['one\n\nEnd', 'one', '\n\nEnd']]) for (const [typed, sign] of [[' *hi*', ' *hi*'], [' `hi`', ' `hi`']]) {
      await open(note + '\n'); await select('one', 'end'); await page.type(typed + ' xy'); await saves(head + sign + ' xy' + rest, JSON.stringify(note));
      await open(note + '\n'); await select('one', 'end'); await page.type(typed); await saves(head + sign + rest, 'nothing more, ' + JSON.stringify(note));
    }
    await open('- one\n    - child\n'); await select('one', 'end'); await page.type(' *hi*'); await page.enter(); await page.type('x'); await saves('- one *hi*\n- x\n    - child', 'Return');
  });

  // part: checkboxes
  await test('what is typed, composed or pasted before a checkbox goes behind it', async () => {
    const note = 'Top\n\n- [ ] one\n- [x] two\n', wanted = text => 'Top\n\n- [ ] one\n- [x] ' + text + 'two';
    for (const [name, act, text] of [['typed', () => page.type('new '), 'new '], ['composed', () => page.compose('ab'), 'ab'], ['pasted', () => paste('new '), 'new ']]) {
      await open(note); await select('two', 'end'); await page.key('Home'); await act(); await saves(wanted(text), name);
    }
    await open(note); await select('two', 'end'); await page.key('Home'); await page.enter(); await page.type('x');
    await saves('Top\n\n- [ ] one\n- [x] <br>\n- [ ] xtwo', 'Return');
    await open(note); await select('Top', 'end'); await page.key('Right'); await page.type('x'); await saves('Top\n\n- [ ] xone\n- [x] two', 'Right from the line above');
    await open('- [ ] one\n'); await page.type('x'); await saves('- [ ] xone', 'a note that starts with one');
    await open('- [ ] one\n\n  more\n- [x] two\n'); await select('two', 'end'); await page.key('Home'); await page.type('x');
    page.ok(/\[x\]\s+xtwo$/.test(await page.saved()), 'an item with paragraphs: ' + await page.saved());
    // The caret can still pass the box, and other lines are left alone.
    await open(note); await select('two', 'end'); await page.key('Home'); await page.key('Left'); await page.type('x'); await saves('Top\n\n- [ ] onex\n- [x] two', 'Left past the box');
    await open('Top\n\n- one\n'); await select('one', 'end'); await page.key('Home'); await page.type('x'); await saves('Top\n\n- xone', 'a bullet');
  });
  await test('Return over a selection that spans checklist items splits the line that is left', async () => {
    const note = '- [ ] todo\n- [x] done\n- [ ] later\n';
    for (const [from, to] of [['odo', 'one'], ['one', 'odo']]) {
      await open(note); await select(from, 'start', to, 'start'); await page.enter();
      page.equal([await count('li'), await count('li > input')], [3, 3], 'items and boxes'); await page.type('x'); await saves('- [ ] t\n- [ ] xone\n- [ ] later', from);
      await open(note); const before = await page.saved(); await select(from, 'start', to, 'start'); await page.enter(); await undone(before, from);
    }
    await open('para words\n\n' + note); await select('done', 'end', 'words', 'start'); await page.enter(); await page.type('x'); await saves('para\n\nx\n\n- [ ] later', 'up to a paragraph');
    await open(note); await select('todo', 'start', 'done', 'end'); await page.enter(); await page.type('x'); await saves('- [ ] <br>\n- [ ] x\n- [ ] later', 'whole items');
    await open('Top\n\n' + note); await select('done', 'end'); await page.key('Home'); await page.key('End', null, ['shift']); await page.enter(); await page.type('x');
    await saves('Top\n\n- [ ] todo\n- [x] <br>\n- [ ] x\n- [ ] later', 'a whole line with its box');
  });

  // part: code
  await test('new lines over a selection that starts in code and ends below it are lines of the code', async () => {
    const note = '```js\nlet a = 1;\nlet b = 2;\n```\n\nAlpha beta gamma.\n', wanted = text => '```js\nlet a = 1;\nlet ' + text + 'beta gamma.\n```';
    for (const [name, act, text] of [['Return', () => page.enter(), '\n'], ['Shift+Return', () => page.enter(['shift']), '\n'], ['paste', () => paste('P1\nP2'), 'P1\nP2']]) for (const ends of [['b = ', 'beta'], ['beta', 'b = ']]) {
      await open(note); const before = await page.saved(); await select(ends[0], 'start', ends[1], 'start'); await act(); await undone(before, name);
      await select(ends[0], 'start', ends[1], 'start'); await act(); await page.type('q'); await page.keeps(wanted(text + 'q'), name);
      page.equal(await count('pre br'), 0, 'breaks in the code');
    }
    await open('```\none\n```\n\nmid\n\n```\ntwo\n```\n'); await select('ne', 'start', 'wo', 'start'); await page.enter(); await page.type('q');
    await page.keeps('```\no\nqwo\n```', 'into other code'); page.equal(await count('pre'), 1, 'code blocks');
  });
  await test('Return at the very end of a code block starts a new line', async () => {
    await page.fresh(); await page.type('```'); await page.type('a'); await page.enter(); await page.type('b'); await page.enter(); await page.type('c'); await page.keeps('```\na\nb\nc\n```', 'typed');
    await select('c', 'end'); for (let n = 0; n < 3; n++) await page.enter();
    await page.type('d'); await page.keeps('```\na\nb\nc\n```\n\nd', 'after three times Return');
    await open('one\n\nEnd\n'); await select('one', 'end'); await style('pre'); await page.enter(); await page.type('two'); await page.keeps('```\none\ntwo\n```\n\nEnd', 'made from a paragraph');
  });
  await test('a table inserted with the caret in code goes below the block', async () => {
    const code = '```js\nlet a = 1;\nlet b = 2;\n```', cells = '| cell |  |\n| --- | --- |\n|  |  |';
    for (const [to, edge] of [['b = ', 'start'], ['2', 'end']]) {
      await open(code + '\n\nEnd\n'); const before = await page.saved(); await select('b = ', 'start', to, edge); await table(); await undone(before, 'insert');
      await select('b = ', 'start', to, edge); await table(); await page.type('cell'); await page.keeps(code + '\n\n' + cells + '\n\nEnd', to);
    }
  });
  await test('text that takes the place of a code block looks as it is saved', async () => {
    const note = '```js\nlet a=1;\n```\n\nafter words\n';
    for (const [name, choose] of [['Select All', () => page.key('a', null, ['control'])], ['from the first letter', () => select('let', 'start', 'words', 'end')]]) for (const first of [null, 'Backspace']) {
      await open(note); await choose(); if (first) await page.key(first); await page.type('one'); page.equal(await count('pre'), 0, name + ' ' + first); await page.keeps('one', name);
    }
    await open('```\nabc\n```\n\nafter\n'); await select('abc', 'start', 'abc', 'end'); await page.key('Backspace'); await page.type('z'); await page.keeps('```\nz\n```\n\nafter', 'inside one block');
  });
  await test('a callout or code block deleted to its end together with the text before it goes as a whole', async () => {
    const code = '```\nabc\n```', cells = '| ca | cb |\n| --- | --- |\n| cc | cd |', tip = text => '> [!TIP]\n' + text.split('\n').map(line => '> ' + line).join('\n');
    for (const [last, block] of [['abc', code], ['abc', tip(code)], ['cd', tip(cells)], ['abc', tip('text\n\n' + code)], ['text', tip('text')]]) for (const keep of ['', 'keep ']) {
      await open(keep + 'before\n\n' + block + '\n\nafter\n'); const before = await page.saved();
      await select('before', 'start', last, 'end'); await page.key('Backspace'); page.equal(await count('pre,blockquote,table'), 0, 'frames left of ' + JSON.stringify(block));
      await undone(before, JSON.stringify(block));
      await select('before', 'start', last, 'end'); await page.key('Backspace'); await page.type('z'); await page.keeps(keep + 'z\n\nafter', JSON.stringify(block));
    }
    await open('before\n\n' + tip('one\n\ntwo') + '\n'); await select('before', 'start', 'one', 'end'); await page.key('Backspace'); await page.keeps('> [!TIP]\n> two', 'a callout with more in it');
  });

  // part: front matter
  await test('the front matter of a .md file stays as it is while the text below it is edited', async () => {
    const front = '---\r\ntitle: My post\r\ntags: [one, two]\r\ndraft: false\r\n---\r\n', body = '\r\n# Head\r\n\r\nAlpha beta\r\n\r\n- item\r\n';
    let n = 0;
    for (const [name, act, wanted] of [
      ['a letter', async () => { await select('beta', 'end'); await page.type('x'); }, body.replace('beta', 'betax')],
      ['Return', async () => { await select('beta', 'end'); await page.enter(); await page.type('new'); }, body.replace('beta', 'beta\r\n\r\nnew')],
      ['Bold', async () => { await select('beta', 'start', 'beta', 'end'); await page.command('fmtBold'); }, body.replace('beta', '**beta**')],
      ['a heading style', async () => { await select('beta', 'end'); await style('h2'); }, body.replace('Alpha', '## Alpha')],
      ['Backspace between two blocks', async () => { await select('Alpha', 'start'); await page.key('Backspace'); }, '\r\n# HeadAlpha beta\r\n\r\n- item\r\n'],
      ['Return in the front matter', async () => { await select('My post', 'end'); await page.enter(); await page.type('date: 1'); }, body],
    ]) {
      const file = path.join(page.report.root, 'post' + ++n + '.md').replace(/\\/g, '/'); fs.writeFileSync(file, front + body);
      await page.js(`(async()=>{await addTab(await window.notemind.openPath(${JSON.stringify(file)}));switchMode(true);})()`); await page.pause(200);
      await act(); page.equal(await count('pre[data-md-front]'), 1, 'front matter on the page, ' + name);
      await page.js('NoteMindNotes.saveActive(false)'); for (let n = 0; n < 1200 && fs.readFileSync(file, 'utf8') === front + body; n++) await page.pause(50);
      page.equal(fs.readFileSync(file, 'utf8'), (name === 'Return in the front matter' ? front.replace('My post', 'My post\r\ndate: 1') : front) + wanted, name);
    }
  });

  // The caret can stand beside a table, in the box it scrolls in.
  await test('text typed or joined beside a table of a .md file is saved', async () => {
    const table = '| Left | Right |\n|:-----|------:|\n| a    | b     |\n', typed = async () => { await page.type('new'); };
    let n = 0;
    for (const [name, text, act, wanted] of [
      ['Ctrl+End below a last table', 'Intro\n\n' + table, async () => { await page.key('End', null, ['control']); await typed(); }, 'Intro\n\n' + table + '\nnew\n'],
      ['Ctrl+Home above a first table', table + '\nEnd\n', async () => { await page.key('Home', null, ['control']); await typed(); }, 'new\n\n' + table + '\nEnd\n'],
      ['the arrow out of the last cell', table + '\nEnd\n', async () => { await select('b', 'end'); await page.key('Right'); await typed(); }, table + '\nnew\n\nEnd\n'],
      ['Delete Table with text beside it', table + '\nEnd\n', async () => { await select('b', 'end'); await page.key('Right'); await typed(); await page.js(`NoteMindTables.action('deleteTable',rich.querySelector('td,th'))`); }, 'new\n\nEnd\n'],
      ['Convert to Text with text beside it', table + '\nEnd\n', async () => { await select('b', 'end'); await page.key('Right'); await typed(); await page.js(`NoteMindTables.action('convert',rich.querySelector('td,th'))`); }, 'Left Right\n\na b\n\nnew\n\nEnd\n'],
      ['Backspace at the start of the line below', table + '\nAlpha **beta**\n\nEnd\n', async () => { await select('Alpha', 'start'); await page.key('Backspace'); await page.type('x'); },
        // On a Mac, Backspace below a table moves the line into the last cell, as in every Mac text view.
        process.platform === 'darwin' ? '| Left | Right |\n| :--- | ---: |\n| a | bxAlpha **beta** |\n\nEnd\n' : table + '\nxAlpha **beta**\n\nEnd\n'],
    ]) {
      const file = path.join(page.report.root, 'table' + ++n + '.md').replace(/\\/g, '/'); fs.writeFileSync(file, text);
      await page.js(`(async()=>{await addTab(await window.notemind.openPath(${JSON.stringify(file)}));switchMode(true);rich.focus();})()`); await page.pause(200);
      await act(); await page.js('NoteMindNotes.saveActive(false)'); for (let n = 0; n < 1200 && fs.readFileSync(file, 'utf8') === text; n++) await page.pause(50);
      page.equal(fs.readFileSync(file, 'utf8').replace(/[\u00a0\u2003]/g, ' '), wanted, name);
    }
  });

  // part: behind a selection
  await test('a table over a selection from code into the text below leaves the rest of that text as it is', async () => {
    const rest = '**beta** ![p](img/a.png) [Spec](assets/s.txt) tail', note = '```\ncode one\ncode two\n```\n\nAlpha ' + rest + '\n\nEnd\n';
    const cells = '<table><tr><td>k1</td><td>k2</td></tr></table>', pasted = '| k1 | k2 |\n| --- | --- |', made = first => '| ' + first + ' |  |\n| --- | --- |\n| Alpha |  |';
    const pastePage = (html, text) => page.js(`(()=>{const d=new DataTransfer();d.setData('text/html',${JSON.stringify(html)});d.setData('text/plain',${JSON.stringify(text)});rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()`).then(() => page.pause(80));
    for (const [from, code] of [['two', '```\ncode one\ncode \n```\n\n'], ['code one', '']]) for (const [name, act, wanted] of [
      ['Insert Table', table, code + made(from === 'two' ? 'two' : 'code one code two') + '\n\n ' + rest],
      ['a pasted table', () => pastePage(cells, 'k1\tk2'), code + pasted + '\n\n ' + rest],
      ['a pasted page', () => pastePage('<p>P1</p>' + cells + '<p>P2</p>', 'P1\nk1\tk2\nP2'), (code ? '```\ncode one\ncode P1\n```' : 'P1') + '\n\n' + pasted + '\n\nP2 ' + rest],
    ]) {
      await open(note); const before = await page.saved();
      await select(from, 'start', 'Alpha', 'end'); await act(); page.equal([await count('img[data-asset]'), await count('.attachment-card')], [1, 1], 'picture and attachment, ' + name);
      await undone(before, name); await select(from, 'start', 'Alpha', 'end'); await act();
      page.equal((await page.keeps()).replace(/\u00a0/g, ' '), wanted + '\n\nEnd', name + ' from ' + from);
      page.equal(await count('pre > code + [data-code-language]'), code ? 1 : 0, 'the language button of the code');
    }
    // Text still joins the code, and bold text that takes the place of the whole block stays bold.
    await open(note); await select('code one', 'start', 'Alpha', 'end'); await page.type('Q'); page.equal((await page.keeps()).replace(/\u00a0/g, ' '), 'Q ' + rest + '\n\nEnd', 'typed over the whole block');
  });
  await test('``` typed in front of text or a picture deletes nothing', async () => {
    const line = 'Alpha ![p](img/a.png) [Spec](assets/s.txt) beta', signs = '\\`\\`\\`';
    for (const [note, wanted] of [[line + '\n\nEnd', signs + line + '\n\nEnd'], ['> [!NOTE]\n> ' + line + '\n>\n> second', '> [!NOTE]\n> ' + signs + line + '\n>\n> second']]) {
      await open(note + '\n'); await select('Alpha', 'start'); await page.type('```'); await page.keeps(wanted, JSON.stringify(note));
    }
    await open('> [!NOTE]\n> Alpha\n>\n> second\n'); await select('Alpha', 'start', 'Alpha', 'end'); await page.key('Backspace'); await page.type('```'); await page.type('q');
    await page.keeps('> [!NOTE]\n> ```\n> q\n> ```\n>\n> second', 'an empty line still becomes code');
  });
});
