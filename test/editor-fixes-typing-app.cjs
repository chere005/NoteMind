// Typing and inserting in the real editor: a brand-new note, shortcuts for bold and code, footnotes and citations, line breaks in headings,
// tables, Replace All and code blocks. Run: electron test/hidden-runner.cjs editor-fixes-typing-app
require('./helpers/editor-page.cjs')('editor-fixes-typing-app', async (page, test) => {
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(80); };
  const footnote = async (text, label = 'Footnote…', button = 'Insert Footnote') => {
    await page.menu('insertMenu', label);
    await page.js(`(()=>{const d=[...document.querySelectorAll('dialog[open]')].at(-1),a=d.querySelector('textarea');a.value=${JSON.stringify(text)};[...d.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(button)}).click();})()`);
    await page.pause(120);
  };
  const noHidden = async what => page.ok(!/[\u200b\ufeff]/.test(await page.saved()), 'an invisible character is saved' + (what ? ' ' + what : ''));

  await test('typing shortcuts work from the first key of a new note', async () => {
    await page.fresh(); await page.type('# Title'); await page.enter(); await page.enter(); await page.type('- one'); await page.enter(); await page.type('two');
    await page.keeps('# Title\n\n-   one\n-   two');
    for (const [typed, saved] of [['- one', '-   one'], ['1. one', '1.  one'], ['> one', '> one'], ['- [ ] one', '-   [ ]  one']]) {
      await page.fresh(); await page.type(typed);
      // How many spaces follow a bullet or a box says nothing.
      for (const read of ['saved', 'redrawn']) page.equal((await page[read]()).replace(/ +/g, ' '), saved.replace(/ +/g, ' '), typed + ' ' + read);
    }
  });

  await test('typing shortcuts work on later lines of a new note', async () => {
    await page.fresh(); await page.type('plain'); await page.enter(); await page.type('- one');
    await page.keeps('plain\n\n-   one');
    await page.fresh(); await page.type('plain'); await page.enter(); await page.type('more'); await page.enter(); await page.type('## Head');
    await page.keeps('plain\n\nmore\n\n## Head', 'third line');
  });

  await test('composed text in a new note gets a line of its own', async () => {
    await page.fresh(); await page.compose('nihon'); await page.enter(); await page.type('- one');
    await page.keeps('nihon\n\n-   one');
  });

  await test('a new note that is emptied again still takes shortcuts', async () => {
    await page.fresh(); await page.type('ab'); await page.key('a', null, ['control']); await page.key('Backspace'); await page.type('# Title');
    await page.keeps('# Title');
  });

  await test('no invisible character is saved after a typing shortcut', async () => {
    for (const [typed, expected] of [
      ['a `x`', 'a `x`'], ['a `x` b', 'a `x` b'], ['a **x**', 'a **x**'], ['a **x** b', 'a **x** b'], ['a *x* b', 'a *x* b'], ['a ~~x~~ b', 'a ~~x~~ b'], ['a ==x== b', 'a ==x== b'],
      ['a **x**, b', 'a **x**, b'], ['**x** `y` z', '**x** `y` z'],
    ]) {
      await page.open('Start\n'); await page.caret('Start'); await page.enter(); await page.type(typed);
      page.equal(await page.saved(), 'Start\n\n' + expected, typed); await noHidden('after ' + typed);
      page.equal(await page.redrawn(), 'Start\n\n' + expected, typed + ', drawn again');
    }
  });

  await test('Backspace, Return, a composed word and Undo right after a typing shortcut', async () => {
    const start = async () => { await page.open('Start\n'); await page.caret('Start'); await page.enter(); await page.type('a **xy**'); };
    await start(); await page.key('Backspace'); await page.keeps('Start\n\na **x**', 'Backspace');
    await start(); await page.enter(); await page.type('next'); await page.keeps('Start\n\na **xy**\n\nnext', 'Return');
    await start(); await page.compose('nihon'); page.ok((await page.keeps()).endsWith('**nihon'), 'composed: ' + await page.saved());
    await start(); await undo(); page.equal(await page.saved(), 'Start\n\na \\*\\*xy\\*\\*', 'Undo');
    await start(); await page.key('Left'); await page.key('Right'); await page.type(' b'); await noHidden('after moving'); page.equal((await page.js('rich.innerText')).trim().split(/\n+/), ['Start', 'a xy b'], 'after moving');
  });

  await test('a typing shortcut in the middle of a line keeps the rest', async () => {
    await page.open('one two\n'); await page.caret('one '); await page.type('**x**');
    await page.keeps('one **x**two'.replace('**x**two', '**x**two')); await noHidden();
  });

  await test('== typed inside code without spaces marks nothing', async () => {
    for (const typed of ['if a==b and c==d', 'f(x)==1 or g(x)==2', 'a[0]=="p" and b=="q"']) {
      await page.open('Start\n'); await page.caret('Start'); await page.enter(); await page.type(typed);
      page.equal(await page.js(`[rich.querySelectorAll('mark').length,rich.lastElementChild.textContent.replace(/\\u00a0/g,' ')]`), [0, typed], typed);
    }
    await page.open('Start\n'); await page.caret('Start'); await page.enter(); await page.type('see ==this one== now');
    await page.keeps('Start\n\nsee ==this one== now', 'a highlight');
  });

  await test('a footnote at the end of a paragraph stays in it, and typing goes on behind it', async () => {
    await page.open('Alpha beta.\n\nTail\n');
    await page.caret('beta.'); await footnote('a note'); await page.type(' more');
    await page.keeps('Alpha beta.^[a note] more\n\nTail');
    await page.open('Alpha beta.\n'); const before = await page.saved();
    await page.caret('beta.'); await footnote('a note'); await page.enter(); await page.type('next');
    await page.keeps('Alpha beta.^[a note]\n\nnext', 'the last paragraph');
    await page.open('Alpha beta.\n'); await page.caret('beta.'); await footnote('a note'); await undo();
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('a footnote in the middle of a sentence, a heading, a list, a quote, a callout and a table cell', async () => {
    for (const [note, at, saved] of [
      ['Alpha beta gamma.\n', 'beta', 'Alpha beta^[a note]x gamma.'],
      ['# Head\n\nTail\n', 'Head', '# Head^[a note]x\n\nTail'],
      ['- one\n- two\n', 'one', '-   one^[a note]x\n-   two'],
      ['> quoted\n\nTail\n', 'quoted', '> quoted^[a note]x\n\nTail'],
      ['> [!NOTE]\n> inside\n\nTail\n', 'inside', '> [!NOTE]\n> inside^[a note]x\n\nTail'],
      ['| aa | bb |\n| --- | --- |\n| cc | dd |\n', 'cc', '| aa | bb |\n| --- | --- |\n| cc^[a note]x | dd |'],
      ['aa `code` bb\n', 'code', 'aa `code`^[a note]x bb'],
      ['aa [link](https://example.com)\n\nTail\n', null, 'aa [link](https://example.com)^[a note]x\n\nTail'],
    ]) {
      await page.open(note);
      if (at) await page.caret(at); else { await page.caret('aa'); await page.key('End'); }
      await footnote('a note'); await page.type('x');
      await page.keeps(saved, JSON.stringify(note));
    }
  });

  await test('a footnote inside the text of a link splits the link around it, and an annotated word in one stays linked', async () => {
    await page.open('aa [link here](https://example.com) bb\n');
    await page.js(`getSelection().collapse(rich.querySelector('a').firstChild,4);void 0`); await footnote('a note'); await page.type('x');
    await page.keeps('aa [link](https://example.com)^[a note]x [here](https://example.com) bb');
    await page.open('aa [link here now](https://example.com) bb\n');
    await page.js(`getSelection().setBaseAndExtent(rich.querySelector('a').firstChild,5,rich.querySelector('a').firstChild,9);void 0`); await footnote('why', 'Annotate Selection…', 'Add Annotation');
    await page.keeps('aa [link ==here==](https://example.com) ^[Annotation: why] [now](https://example.com) bb', 'annotated');
  });

  await test('a footnote beside bold text, inside coloured text and an annotation that ends in bold text', async () => {
    const at = async (query, from, to = from) => { await page.js(`(()=>{const n=document.createTreeWalker(rich.querySelector('${query}'),4).nextNode();getSelection().setBaseAndExtent(n,${from},n,${to});})()`); };
    await page.open('aa **bold**next bb\n'); await at('strong', 4); await footnote('a note');
    await page.keeps('aa **bold**^[a note]next bb', 'end of bold');
    await page.open('aa [red one]{color=red} bb\n'); await at('.nm-color', 3); await footnote('a note');
    await page.keeps('aa [red]{color=red}^[a note] [one]{color=red} bb', 'coloured');
    // The format has no way to write a footnote right before coloured text, so the number stands at the end of a word.
    for (const offset of [2, 4]) {
      await page.open('aa [red one]{color=red} bb\n'); await at('.nm-color', offset); await footnote('a note');
      await page.keeps('aa [red]{color=red}^[a note] [one]{color=red} bb', 'coloured, at ' + offset);
    }
    await page.open('aa [red one]{color=red} bb\n'); await page.js(`getSelection().collapse(rich.querySelector('p').firstChild,3);void 0`); await footnote('a note');
    await page.keeps('aa^[a note] [red one]{color=red} bb', 'before coloured text');
    await page.open('aa **bold word** bb\n'); await at('strong', 5, 9); const before = await page.saved(); await footnote('why', 'Annotate Selection…', 'Add Annotation');
    await page.keeps('aa **bold** ==**word**== ^[Annotation: why] bb', 'annotated');
    await page.open('aa **bold word** bb\n'); await at('strong', 5, 9); await footnote('why', 'Annotate Selection…', 'Add Annotation'); await undo();
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('a footnote on an empty line and in a new note', async () => {
    await page.open('Top\n\nTail\n'); await page.caret('Top'); await page.enter(); await footnote('a note'); await page.type('x');
    page.equal(await page.saved(), 'Top\n\n^[a note]x\n\nTail', 'empty line');
    await page.fresh(); await page.js('rich.focus();void 0'); await footnote('a note'); await page.type('x');
    await page.keeps('^[a note]x', 'new note');
  });

  await test('a footnote asked for in a code block goes below it and leaves the code alone', async () => {
    await page.open('```\ncode here\n```\n\nTail\n'); await page.caret('code'); await footnote('a note');
    const saved = await page.saved();
    page.ok(saved.includes('```\ncode here\n```') && saved.includes('^[a note]'), saved);
  });

  await test('Annotate Selection on the last words of a paragraph, also after a triple click', async () => {
    await page.open('Alpha beta\n\nTail\n'); await page.through('beta', 'beta'); await footnote('why', 'Annotate Selection…', 'Add Annotation'); await page.type('x');
    await page.keeps('Alpha ==beta== ^[Annotation: why]x\n\nTail');
    await page.open('Alpha beta\n\nTail\n'); await page.times('Alpha beta', 3); await footnote('why', 'Annotate Selection…', 'Add Annotation'); await page.type('x');
    await page.keeps('==Alpha beta== ^[Annotation: why]x\n\nTail', 'triple click');
  });

  await test('Return next to bold text or inside inline code in a heading leaves no loose signs', async () => {
    for (const [note, at, saved] of [
      ['# Alpha **bold** tail\n', 'bold', '# Alpha **bold**<br>x tail'],
      ['# Alpha `code word` tail\n', 'code', '# Alpha `code`<br>`x word` tail'],
      ['# Alpha `code`\n', 'code', '# Alpha `code`<br>x'],
      ['# Alpha ==mark== tail\n', 'mark', '# Alpha ==mark==<br>x tail'],
      ['# Alpha ***both*** tail\n', 'both', '# Alpha ***both***<br>x tail'],
      ['# Alpha **bold** tail\n', 'bo', '# Alpha **bo<br>xld** tail'],
    ]) {
      await page.open(note); await page.caret(at); await page.enter(); await page.type('x');
      page.equal((await page.saved()).replace(/_/g, '*'), saved, note);
      const text = await page.js('rich.innerText'); await page.redrawn();
      page.equal((await page.js('rich.innerText')).replace(/\s+/g, ' ').trim(), text.replace(/\s+/g, ' ').trim(), note + ' drawn again');
    }
  });

  await test('Return and Shift+Return beside bold text in a quote and a paragraph', async () => {
    await page.open('> Alpha **bold** tail\n\nEnd\n'); await page.caret('bold'); await page.enter(); await page.type('x');
    await page.keeps('> Alpha **bold**  \n> x tail\n\nEnd');
    await page.open('> Alpha **bold**\n>\n> more\n\nEnd\n'); await page.caret('bold'); await page.enter();
    // An empty line at the end of a block draws nothing once the note is read again, so it is not saved until something stands on it.
    page.equal((await page.saved()).replace(/^>\s*$/gm, '>'), '> Alpha **bold**\n>\n> more\n\nEnd', 'nothing typed yet');
    await page.type('x'); page.equal((await page.keeps()).replace(/^>\s*$/gm, '>'), '> Alpha **bold**  \n> x\n>\n> more\n\nEnd', 'at the end of bold text');
    await page.open('Alpha **bold** tail\n\nEnd\n'); const before = await page.saved(); await page.caret('bold'); await page.enter(['shift']); await page.type('x');
    await page.keeps('Alpha **bold**  \nx tail\n\nEnd', 'Shift+Return');
    await page.open('Alpha **bold** tail\n\nEnd\n'); await page.caret('bold'); await page.enter(['shift']); await undo();
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('Return behind a highlight at the end of a paragraph or list item saves no loose = signs', async () => {
    for (const [note, saved] of [['aa ==bb==\n\nEnd\n', 'aa ==bb==\n\nx\n\nEnd'], ['- aa ==bb==\n- End\n', '-   aa ==bb==\n-   x\n-   End']]) {
      await page.open(note); await page.caret('bb'); await page.enter();
      page.ok(!/==\s*==/.test(await page.saved()), 'nothing typed yet: ' + JSON.stringify(await page.saved()));
      await page.type('x'); await page.keeps(saved);
    }
  });

  await test('a table inserted above text leaves no empty line, and one at the end still has a line below', async () => {
    for (const first of ['# Head', 'Para']) {
      await page.open(first + '\n\nBody\n'); await page.caret(first.replace('# ', '')); await page.js(`$('insertTable').click();void 0`); await page.pause(80);
      page.equal(await page.js(`[...rich.children].map(n=>n.nodeName)`), [first === 'Para' ? 'P' : 'H1', 'DIV', 'P'], first);
      await page.type('x');
      await page.keeps(first + '\n\n| x |  |\n| --- | --- |\n|  |  |\n\nBody', first);
    }
    await page.open('Para\n'); await page.caret('Para'); await page.js(`$('insertTable').click();void 0`); await page.pause(80);
    page.equal(await page.js(`[rich.lastElementChild.nodeName,rich.lastElementChild.textContent]`), ['P', ''], 'last line');
  });

  await test('Convert Table to Text keeps the columns apart after saving', async () => {
    await page.open('| aa | bb |\n| --- | --- |\n| 1 | 2 |\n|  | 3 |\n\nEnd\n'); await page.caret('aa');
    await page.js(`NoteMindTables.action('convert');void 0`); await page.pause(60);
    const rows = await page.js(`[...rich.querySelectorAll('p')].map(p=>p.innerText)`);
    await page.keeps();
    page.equal(await page.js(`[...rich.querySelectorAll('p')].map(p=>p.innerText)`), rows, 'rows drawn again');
    page.ok(/^aa[^\x21-\x7e]+bb$/.test(rows[0]) && !/^aa[ \u00a0]bb$/.test(rows[0]), 'gap: ' + JSON.stringify(rows[0]));
    await page.js(`(()=>{const p=rich.querySelectorAll('p');getSelection().setBaseAndExtent(p[0],0,p[1],p[1].childNodes.length);})()`); await page.js(`$('insertTable').click();void 0`); await page.pause(80);
    page.equal(await page.js(`[...rich.querySelectorAll('td,th')].map(n=>n.textContent)`), ['aa', 'bb', '1', '2'], 'back to a table');
  });

  await test('Replace puts text in as it is written, for every match', async () => {
    for (const text of ['*x*', '`x`', '**x**', '==x==', '- [ ]']) {
      await page.open('one two one\n\none\n\n- one\n');
      await page.command('findReplace');
      await page.js(`(()=>{const [find,put]=document.querySelectorAll('.find-row input, .find-replace input');find.value='one';find.dispatchEvent(new Event('input'));put.value=${JSON.stringify(text)};document.querySelector('[data-all]').click();})()`);
      await page.pause(100);
      page.equal(await page.js(`[...rich.querySelectorAll('p,li')].map(n=>n.textContent.trim())`), [text + ' two ' + text, text, text], text);
      page.equal(await page.js(`rich.querySelectorAll('em,strong,code,mark,input').length`), 0, 'formatting for ' + text);
    }
  });

  await test('bold, italic, underline and strikethrough in a code block change nothing', async () => {
    await page.open('Up\n\n```\ncode here\n```\n\nDown\n'); const before = await page.saved();
    for (const id of ['fmtBold', 'fmtItalic', 'fmtUnderline', 'fmtStrike', 'fmtHighlight', 'fmtCode']) {
      await page.through('here', 'here'); await page.command(id);
      page.equal(await page.js(`[rich.querySelectorAll('pre :is(b,strong,i,em,u,s,strike,del,mark,code code)').length,getSelection().toString()]`), [0, 'here'], id);
    }
    await page.caret('code'); await page.key('b', null, ['control']); await page.type('x');
    page.equal(await page.js(`[rich.querySelectorAll('pre :is(b,strong)').length,rich.querySelector('pre code').textContent.trim()]`), [0, 'codex here'], 'typed after Ctrl+B');
    await page.through('Up', 'Down'); await page.command('fmtBold');
    await page.keeps('**Up**\n\n```\ncodex here\n```\n\n**Down**', 'over a code block');
    page.ok(before.includes('code here'), before);
  });
});
