// Found when the editor fixes were reviewed: a note that starts with a callout, callouts deleted whole, marks taken off again, pictures in a
// line, and the time a long note takes. Run: electron test/hidden-runner.cjs review-fixes-editor-app
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
// A hidden window draws about once a second, and after a note was emptied Chromium can hold the page until it does: in some starts every step
// then took two seconds, in 3.3.0 too.
require('electron').app.commandLine.appendSwitch('disable-frame-rate-limit');
require('./helpers/editor-page.cjs')('review-fixes-editor-app', async (page, test) => {
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(80); };
  // From one place in the text to another, in either direction.
  const select = async (from, edge, to = from, end = edge) => {
    await page.js(`(()=>{const find=(text,edge)=>{const walk=document.createTreeWalker(rich,NodeFilter.SHOW_TEXT);for(let n=walk.nextNode();n;n=walk.nextNode()){const at=n.data.indexOf(text);if(at>=0&&!n.parentElement.closest('[data-editor-control]'))return [n,at+(edge==='end'?text.length:0)];}throw Error('no text '+text);};
      rich.focus();getSelection().setBaseAndExtent(...find(${JSON.stringify(from)},'${edge}'),...find(${JSON.stringify(to)},'${end}'));})()`);
    await page.pause(30);
  };
  const all = async how => { if (how === 'keys') { await page.key('End', null, ['control']); await page.key('a', null, ['control']); } else await page.command('selectAll'); await page.pause(30); };
  // What Cut does to the page, without the clipboard of this computer.
  const cut = async () => { await page.js(`rich.dispatchEvent(new InputEvent('beforeinput',{inputType:'deleteByCut',bubbles:true,cancelable:true}));document.execCommand('delete');void 0`); await page.pause(60); };
  const pictures = async text => {
    await page.js(`addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify({'img/a.png': PNG})},meta:{}});switchMode(true);rich.focus();void 0`);
    await page.pause(120);
  };
  const clipboard = async (type, data) => page.js(`(()=>{const dt=${data || 'new DataTransfer()'};window.__clip=dt;rich.dispatchEvent(new ClipboardEvent('${type}',{clipboardData:dt,bubbles:true,cancelable:true}));})()`).then(() => page.pause(120));
  const annotate = async text => {
    await page.js('NoteMindReferences.annotate();void 0'); await page.pause(60);
    await page.js(`(()=>{const d=[...document.querySelectorAll('dialog[open]')].at(-1);d.querySelector('textarea').value=${JSON.stringify(text)};[...d.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add Annotation').click();})()`); await page.pause(100);
  };
  const first = '> [!NOTE]\n> First\n>\n> Second\n\nTail\n', whole = [first, '> [!NOTE]\n> Only\n', '> [!TIP]\n> - one\n> - two\n\nTail\n', '> [!TIP]\n> # Head\n>\n> text\n', '- > [!NOTE]\n  > First\n\nTail\n'];

  await test('Select All in a note that starts with a callout, then Backspace, Delete, Cut or Return, clears the note', async () => {
    for (const [how, notes] of [['command', whole], ['keys', whole.slice(0, 1)]]) for (const note of notes) for (const [name, act] of [['Backspace', () => page.key('Backspace')], ['Delete', () => page.key('Delete')], ['Return', () => page.enter()],
      ['Cut', cut]]) {
      await page.open(note); const before = await page.saved(); await all(how); await act();
      page.equal([await page.saved(), await page.js(`rich.querySelectorAll('blockquote').length`)], ['', 0], how + ', ' + name + ' ' + JSON.stringify(note));
      await undo(); page.equal(await page.saved(), before, 'after one Undo, ' + name);
      await all(how); await act(); await page.type('xy'); await page.keeps('xy', 'typed after ' + name);
    }
  });

  await test('typing, composing and pasting over Select All replaces a note that starts with a callout', async () => {
    for (const [name, act] of [['typed', () => page.type('xy')], ['composed', () => page.compose('xy')], ['inserted', async () => {
      page.contents.insertText('xy'); await page.pause(60);
    }], ['pasted', () => clipboard('paste', "(()=>{const d=new DataTransfer();d.setData('text/plain','xy');return d;})()")]]) for (const how of ['command', 'keys']) {
      await page.open(first); await all(how); await act();
      page.equal((await page.saved()).replace(/^> \[!NOTE\]\n> /, ''), 'xy', name + ', ' + how); await page.keeps();
    }
  });

  await test('the start of a note that starts with a callout can be reached and selected to', async () => {
    for (const note of [first, '> > [!NOTE]\n> > First\n\nTail\n']) {
      await page.open(note); const before = await page.saved(); await page.caret('Tail'); await page.key('Home', null, ['control']); await page.type('x');
      page.equal(await page.saved(), before.replace('First', 'xFirst'), 'Ctrl+Home');
      await page.open(note); await page.caret('Tail'); await page.key('Home', null, ['control', 'shift']);
      page.equal((await page.js('getSelection().toString()')).replace(/\s+/g, ' ').trim(), (note === first ? 'First Second' : 'First') + ' Tail', 'Ctrl+Shift+Home');
      await page.type('x'); page.equal(await page.saved(), before.replace(/First[^]*$/, 'x'), 'typed over it');
    }
    // Any other note is left to the browser.
    await page.open('Head\n\n' + first); await page.caret('Tail'); await page.key('Home', null, ['control']); await page.type('x');
    page.ok((await page.saved()).startsWith('xHead\n\n> [!NOTE]\n> First'), 'text first: ' + await page.saved());
  });

  await test('text selected inside the only callout of a note is replaced in the callout', async () => {
    await page.open('> [!NOTE]\n> Only\n'); await select('Only', 'start', 'Only', 'end'); await page.key('Backspace'); await page.type('xy');
    await page.keeps('> [!NOTE]\n> xy');
  });

  await test('a callout deleted together with the text before it does not come back empty', async () => {
    for (const [note, end, tail] of [['Before\n\n> [!NOTE]\n> First\n\nTail\n', 'First', 'Tail'], ['Before\n\n' + first, 'Second', 'Tail'], ['Before\n\n> [!TIP]\n> - one\n> - two\n', 'two', ''], ['Before\n\n> [!TIP]\n> one\n\n> [!NOTE]\n> two\n\nTail\n', 'two', 'Tail']]) {
      await page.open(note); const before = await page.saved(); await select('Before', 'start', end, 'end'); await page.key('Backspace');
      page.equal([await page.saved(), await page.js(`rich.querySelectorAll('blockquote').length`)], [tail, 0], 'Backspace ' + JSON.stringify(note));
      await undo(); page.equal(await page.saved(), before, 'after one Undo');
      await select('Before', 'start', end, 'end'); await page.type('xy'); await page.keeps(tail ? 'xy\n\n' + tail : 'xy', 'typed over');
    }
    await page.open('Before\n\n> [!NOTE]\n> Only\n'); await all('command'); await page.key('Backspace'); page.equal(await page.saved(), '', 'Select All');
  });

  await test('Highlight and Inline Code come off again over checklist items, lines, callouts, bold text and pictures', async () => {
    for (const [note, from, to] of [
      ['- [ ] one\n- [x] two\n- [ ] three\n', 'one', 'three'], ['- [ ] one\n- [x] two\n', 'two', 'two'], ['one  \ntwo  \nthree\n', 'one', 'three'], ['Before\n\n> [!NOTE]\n> First line\n', 'Before', 'First line'],
      ['aa **bb cc** dd\n', 'bb', 'dd'], ['see [link here](https://e.com) now\n', 'see', 'now'], ['aa ![](img/a.png) bb cc\n', 'aa', 'bb cc'],
    ]) for (const id of ['fmtHighlight', 'fmtCode']) {
      await pictures(note); await page.js('richChanged=true;void 0'); const before = await page.saved();
      await select(from, 'start', to, 'end'); await page.command(id);
      page.ok(await page.saved() !== before, id + ' did nothing: ' + note);
      page.equal((await page.js('getSelection().toString()')).trim().endsWith(to.split(' ').at(-1)), true, 'selected after ' + id + ' ' + JSON.stringify(note));
      await page.command(id); page.equal(await page.saved(), before, id + ' twice ' + JSON.stringify(note));
    }
    for (const id of ['fmtHighlight', 'fmtCode']) {
      await page.open('- [ ] one\n- [x] two\n- [ ] three\n'); await page.js('richChanged=true;void 0'); const before = await page.saved(); await page.times('two', 3);
      await page.command(id); await page.command(id); page.equal(await page.saved(), before, id + ' after a triple click');
    }
  });

  await test('Bold and typing after Highlight reach the last selected item', async () => {
    await page.open('- [ ] one\n- [x] two\n'); await select('one', 'start', 'two', 'end'); await page.command('fmtHighlight'); await page.command('fmtBold');
    page.equal(await page.js(`[...rich.querySelectorAll('li')].map(li=>li.querySelector('b,strong')?.textContent.trim())`), ['one', 'two'], 'bold');
    await page.open('- [ ] one\n- [x] two\n'); await select('one', 'start', 'two', 'end'); await page.command('fmtHighlight'); await page.type('Z');
    page.equal((await page.js('rich.textContent')).trim(), 'Z', 'typed over');
  });

  await test('Annotate Selection puts the number behind the passage in a checklist, after bold text and after a picture', async () => {
    for (const [note, from, to, saved] of [
      ['- [x] buy milk\n- [ ] end\n', 'buy', 'milk', '-   [x]  ==buy milk== ^[Annotation: why]\n-   [ ]  end'], ['aa **bb** cc\n\nEnd\n', 'bb', 'cc', 'aa ==**bb** cc== ^[Annotation: why]\n\nEnd'],
      ['aa ![](img/a.png) bb cc\n', 'aa', 'bb cc', '==aa== ![](img/a.png) ==bb cc== ^[Annotation: why]'],
    ]) {
      await pictures(note); if (from === 'buy') await page.times('buy milk', 3); else await select(from, 'start', to, 'end'); await annotate('why'); await page.keeps(saved, JSON.stringify(note));
    }
  });

  await test('taking text out of a callout is one Undo step', async () => {
    for (const note of ['> [!TIP]\n> one\n>\n> two\n\nend\n', 'before\n\n> [!NOTE]\n> only one\n\nend\n', '> quote\n>\n> > [!NOTE]\n> > one\n\nend\n']) for (const act of [() => page.key('Tab', null, ['shift']), () => page.command('fmtOutdent')]) {
      await page.open(note); const before = await page.saved(); await page.caret('one'); await act();
      const after = await page.keeps(); page.ok(after !== before && !after.includes('[!'), 'taken out: ' + after);
      await page.open(note); await page.caret('one'); await act(); await undo(); page.equal(await page.saved(), before, 'after one Undo ' + JSON.stringify(note));
    }
  });

  await test('a pasted line with a picture shows the picture', async () => {
    for (const [note, from, to] of [['src ![pic](img/a.png) more\n\nTarget\n', 'src', 'more'], ['- see ![pic](img/a.png) it\n\nTarget\n', 'see', 'it'], ['| see ![pic](img/a.png) x | b |\n| --- | --- |\n| c | d |\n\nTarget\n', 'see', 'x']]) {
      await pictures(note); await select(from, 'start', to, 'end'); await clipboard('copy'); await select('Target', 'end'); await clipboard('paste', '__clip');
      page.equal(await page.js(`[rich.querySelectorAll('img[data-asset]').length,rich.querySelectorAll('.missing-image').length,[...rich.querySelectorAll('p')].find(p=>p.textContent.includes('Target')).querySelectorAll('img[data-asset]').length]`), [2, 0, 1], JSON.stringify(note));
      page.ok(/Target(?:src|see) !\[pic\]\(assets\/[^)]+\) (?:more|it|x)/.test(await page.saved()), await page.saved()); await page.keeps();
    }
  });

  await test('Return in a checklist item that holds only a picture keeps the picture', async () => {
    await pictures('- [ ] ![](img/a.png)\n- [ ] two\n'); const before = await page.js('richChanged=true;currentText().trim()');
    await page.js(`(()=>{const li=rich.querySelector('li');rich.focus();getSelection().collapse(li,li.childNodes.length);})()`); await page.enter(); await page.type('x');
    for (const read of ['saved', 'redrawn']) page.equal((await page[read]()).replace(/ +/g, ' '), '- [ ] ![](img/a.png)\n- [ ] x\n- [ ] two', read);
    await undo(); await undo(); page.equal((await page.saved()).replace(/ +/g, ' '), before.replace(/ +/g, ' '), 'undone');
    await page.open('- [ ] one\n- [ ] \n'); await page.js(`(()=>{const li=rich.querySelectorAll('li')[1];rich.focus();getSelection().collapse(li,li.childNodes.length);})()`); await page.enter(); await page.type('x');
    page.equal((await page.saved()).replace(/ +/g, ' '), '- [ ] one\n\nx', 'an empty item still ends the list');
  });

  await test('Return beside a picture alone in its callout, quote or heading keeps the picture', async () => {
    const at = edge => page.js(`(()=>{const o=rich.querySelector('img[data-asset]'),p=o.parentNode;rich.focus();getSelection().collapse(p,[...p.childNodes].indexOf(o)+${edge === 'end' ? 1 : 0});})()`);
    for (const [block, wanted] of [['> [!NOTE]\n> ![](img/a.png)', '> [!NOTE]\n> ![](img/a.png)'], ['> [!NOTE]\n> text\n>\n> ![](img/a.png)', '> [!NOTE]\n> text\n>\n> ![](img/a.png)'], ['> ![](img/a.png)', '> ![](img/a.png)'], ['## ![](img/a.png)', '## ![](img/a.png)']]) {
      await pictures('Top\n\n' + block + '\n\nEnd\n'); const before = await page.js('richChanged=true;currentText().trim()');
      await at('end'); await page.enter(); await page.enter(); await page.type('x');
      for (const read of ['saved', 'redrawn']) page.equal((await page[read]()).replace(/^>\s*$/gm, '>'), 'Top\n\n' + wanted + '\n\nx\n\nEnd', read + ' ' + block);
      await undo(); await undo(); await undo(); page.equal(await page.saved(), before, 'undone ' + block);
      await pictures('Top\n\n' + block + '\n\nEnd\n'); await at('start'); await page.enter(); page.ok((await page.saved()).includes('![](img/a.png)'), 'Return before it: ' + await page.saved());
    }
    // The caret can stand behind the button a heading ends with, too.
    await pictures('Top\n\n## ![](img/a.png)\n\nEnd\n'); const before = await page.js('richChanged=true;currentText().trim()');
    page.ok(await page.js(`(()=>{const h=rich.querySelector('h2');rich.focus();getSelection().selectAllChildren(h);getSelection().collapseToEnd();return h.lastChild.matches('button[data-editor-control]');})()`), 'the heading has its fold button');
    await page.enter(); await page.type('x'); page.equal((await page.saved()).replace(/\s*<br>\s*|  \n/g, '|'), 'Top\n\n## ![](img/a.png)|x\n\nEnd', 'behind the button');
    await undo(); await undo(); page.equal(await page.saved(), before, 'undone behind the button');
    // A line break that already stands behind the picture holds the new line; a second one would show as one more empty line.
    await pictures('Top\n\n> [!NOTE]\n> ![](img/a.png)<br>\n\nEnd\n'); await at('end'); await page.enter(); page.equal(await page.js(`rich.querySelectorAll('blockquote br').length`), 2, 'line breaks after Return');
    for (let n = 0; n < 2; n++) { await page.key('Backspace'); await page.enter(); } page.equal(await page.js(`rich.querySelectorAll('blockquote br').length`), 2, 'line breaks after Return again and again');
    await page.type('x'); page.equal(await page.saved(), 'Top\n\n> [!NOTE]\n> ![](img/a.png)  \n> x\n\nEnd', 'typed below it');
    await page.open('Top\n\n> [!NOTE]\n> \n\nEnd\n'); await page.js(`(()=>{const p=rich.querySelector('blockquote p');rich.focus();getSelection().collapse(p,p.childNodes.length);})()`); await page.enter(); await page.type('x');
    page.equal(await page.saved(), 'Top\n\nx\n\nEnd', 'an empty callout still ends');
  });

  await test('callouts and marks cost no time in the rest of a long note', async () => {
    const line = n => `Paragraph ${n} with **bold** words and a [link](https://example.com/${n}) and some more plain text to fill the line up to a usual length.`;
    await page.open(Array.from({length: 2300}, (_, n) => line(n) + (n % 115 === 5 ? '\n\n> [!NOTE]\n> A remark number ' + n : '')).join('\n\n') + '\n'); await page.pause(400); await select('Paragraph 1150', 'start', 'Paragraph 1150', 'end');
    // On the reviewed source this took 1.5 to 4 seconds each on a fast PC, and now it takes a few milliseconds.
    const [labels, parts] = await page.js(`(()=>{const time=run=>{const from=performance.now();run();return Math.round(performance.now()-from);},range=getSelection().getRangeAt(0);return [time(()=>NoteMindWriting.labels()),time(()=>{for(let n=0;n<20;n++)NoteMindWriting.parts(range);})];})()`);
    page.ok(labels < 400, 'the labels took ' + labels + ' ms'); page.ok(parts < 400, 'the selection took ' + parts + ' ms');
  });
});
