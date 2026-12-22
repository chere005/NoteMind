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
});
