// Highlight and Inline Code in the real editor: over existing marks, over several blocks, list items, cells and line breaks, and after a
// triple click. Each case checks what is saved, draws the note again from it and saves once more. Run: electron test/hidden-runner.cjs editor-fixes-marks-app
require('./helpers/editor-page.cjs')('editor-fixes-marks-app', async (page, test) => {
  const highlight = () => page.command('fmtHighlight'), code = () => page.command('fmtCode');
  // How many highlights or code spans the page shows, and their text.
  const shown = tag => page.js(`[...rich.querySelectorAll('${tag}')].filter(n=>!n.closest('pre')).map(n=>n.textContent)`);

  await test('Highlight twice takes the highlight off again', async () => {
    await page.open('aa bb cc\n');
    await page.through('bb', 'bb'); await highlight();
    await page.keeps('aa ==bb== cc');
    await page.through('bb', 'bb'); await highlight(); await highlight();
    await page.keeps('aa ==bb== cc', 'off and on again');
    await page.open('aa bb cc\n'); await page.through('bb', 'bb'); await highlight(); await highlight();
    await page.keeps('aa bb cc', 'taken off');
  });

  await test('a selection that is partly highlighted becomes one highlight', async () => {
    await page.open('aa ==bb cc== dd ee\n');
    await page.through('cc', 'dd'); await highlight();
    await page.keeps('aa ==bb cc dd== ee');
    page.equal(await shown('mark'), ['bb cc dd'], 'highlights');
  });

  await test('Highlight on part of a highlight takes only that part off', async () => {
    await page.open('aa ==bb cc dd== ee\n');
    await page.through('cc', 'cc'); await highlight();
    await page.keeps('aa ==bb== cc ==dd== ee');
  });

  await test('Highlight next to a highlight joins it', async () => {
    await page.open('aa==bb== cc\n');
    await page.through('aa', 'aa'); await highlight();
    await page.keeps('==aabb== cc');
  });

  await test('Highlight over a heading and paragraphs marks each of them inside', async () => {
    await page.open('# Alpha title\n\nBody **one** here.\n\nLast line.\n');
    await page.through('Alpha', 'Last'); await highlight();
    await page.keeps('# ==Alpha title==\n\n==Body **one** here.==\n\n==Last== line.');
    page.equal(await shown('mark'), ['Alpha title', 'Body one here.', 'Last'], 'highlights');
  });

  await test('Highlight over several blocks comes off again, and one Undo takes it back', async () => {
    const before = '# Alpha title\n\nBody one.\n\nLast line.';
    await page.open(before + '\n');
    const saved = await page.saved();
    await page.through('Alpha', 'Last line.'); await highlight(); await highlight();
    page.equal(await page.saved(), saved, 'on and off');
    await highlight(); await page.key('z', null, ['control']); await page.pause(100);
    page.equal(await page.saved(), saved, 'after one Undo');
  });

  await test('Highlight over list items and sub-items keeps the list', async () => {
    await page.open('- one\n    - sub\n- two\n- three\n');
    await page.through('one', 'two'); await highlight();
    await page.keeps('-   ==one==\n    -   ==sub==\n-   ==two==\n-   three');
  });

  await test('Highlight over checklist items keeps the checkboxes', async () => {
    await page.open('- [ ] one\n- [x] two\n');
    await page.through('one', 'two'); await highlight();
    await page.keeps('-   [ ]  ==one==\n-   [x]  ==two==');
  });

  await test('Highlight over table cells marks each cell', async () => {
    await page.open('| aa | bb |\n| --- | --- |\n| cc | dd |\n\nEnd\n');
    await page.js(`(()=>{const c=[...rich.querySelectorAll('th,td')];getSelection().setBaseAndExtent(c[0].firstChild,0,c[3].firstChild,2);})()`);
    await highlight();
    await page.keeps('| ==aa== | ==bb== |\n| --- | --- |\n| ==cc== | ==dd== |\n\nEnd');
  });

  await test('Highlight over a line break marks each line', async () => {
    await page.open('one two  \nthree four\n');
    await page.through('two', 'three'); await highlight();
    await page.keeps('one ==two==  \n==three== four');
  });

  await test('a triple click highlights only the paragraph that was clicked', async () => {
    await page.open('Alpha beta\n\nGamma\n');
    await page.times('Alpha beta', 3); await highlight();
    await page.keeps('==Alpha beta==\n\nGamma');
    await page.open('- one\n- two\n');
    await page.times('one', 3); await highlight();
    await page.keeps('-   ==one==\n-   two', 'list item');
  });

  await test('Highlight that crosses bold text and a link keeps both', async () => {
    await page.open('aa **bold text** bb [link](https://example.com) cc\n');
    const pick = () => page.js(`(()=>{const bold=document.createTreeWalker(rich.querySelector('strong'),4).nextNode();getSelection().setBaseAndExtent(bold,5,rich.querySelector('a').firstChild,4);})()`);
    await pick(); await highlight();
    await page.keeps('aa **bold** ==**text** bb [link](https://example.com)== cc');
    await page.open('aa **bold text** bb [link](https://example.com) cc\n');
    await pick(); await highlight(); await highlight();
    page.equal((await page.js('rich.innerText')).trim(), 'aa bold text bb link cc', 'text');
    page.equal(await shown('mark'), [], 'highlights');
  });

  await test('Highlight that starts in the middle of a word keeps bold readable', async () => {
    await page.open('foo**bar** baz\n');
    await page.through('bar', 'bar'); await highlight();
    await page.keeps('foo==**bar**== baz');
  });

  await test('Highlight over a footnote and a coloured word', async () => {
    await page.open('aa one^[note] [two]{color=red} bb\n');
    await page.through('one', 'two'); await highlight();
    await page.keeps('aa ==one^[note] [two]{color=red}== bb');
    await page.through('one', 'two'); await highlight();
    await page.keeps('aa one^[note] [two]{color=red} bb', 'taken off');
  });

  await test('Highlight does nothing in a code block and leaves one between paragraphs alone', async () => {
    await page.open('Up\n\n```\ncode here\n```\n\nDown\n');
    const before = await page.saved();
    await page.through('code', 'code'); await highlight();
    page.equal(await page.saved(), before, 'in code');
    page.equal(await page.js(`rich.querySelectorAll('mark').length`), 0, 'highlights in code');
    await page.through('Up', 'Down'); await highlight();
    await page.keeps('==Up==\n\n```\ncode here\n```\n\n==Down==');
  });

  await test('Highlight in a callout leaves its label alone', async () => {
    await page.open('Top\n\n> [!NOTE]\n> inside\n\nEnd\n');
    await page.through('Top', 'End'); await highlight();
    await page.keeps('==Top==\n\n> [!NOTE]\n> ==inside==\n\n==End==');
  });

  await test('Inline Code over several blocks keeps the blocks', async () => {
    await page.open('# Alpha title\n\nBody **one** here.\n\n- item\n');
    await page.through('Alpha', 'item'); await code();
    await page.keeps('# `Alpha title`\n\n`Body` **`one`** `here.`\n\n-   `item`');
    await page.open('# Alpha title\n\nBody **one** here.\n\n- item\n');
    await page.through('Alpha', 'item'); await code(); await code();
    await page.keeps('# Alpha title\n\nBody **one** here.\n\n-   item', 'taken off');
  });

  await test('Inline Code after a triple click and over a line break', async () => {
    await page.open('Alpha beta\n\nGamma\n');
    await page.times('Alpha beta', 3); await code();
    await page.keeps('`Alpha beta`\n\nGamma');
    await page.open('one two  \nthree four\n');
    await page.through('two', 'three'); await code();
    await page.keeps('one `two`  \n`three` four', 'line break');
  });

  await test('Inline Code over part of a code span makes one span, and the button takes it off', async () => {
    await page.open('aa `bb` cc dd\n');
    await page.through('aa', 'cc'); await code();
    await page.keeps('`aa bb cc` dd');
    await page.caret('bb'); await code();
    await page.keeps('aa bb cc dd', 'taken off');
  });
});
