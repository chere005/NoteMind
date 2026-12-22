// Callouts in the real editor: what is typed into a new one is saved, the label is never text, and Insert > Callout with the caret in a line or
// with a selection makes a callout of blocks. Run: electron test/hidden-runner.cjs editor-fixes-callouts-app
require('./helpers/editor-page.cjs')('editor-fixes-callouts-app', async (page, test) => {
  const insert = kind => page.menu('insertMenu', 'Callout', kind);
  const callouts = () => page.js(`[...rich.querySelectorAll('blockquote')].map(q=>[q.dataset.callout||'',q.querySelector('.notemind-callout-label')?.textContent||'',q.textContent.replace(/\\s+/g,' ').trim()])`);

  await test('text typed into a callout made on an empty line is saved', async () => {
    await page.open('Top\n\nEnd\n');
    await page.caret('Top'); await page.enter(); await insert('Note');
    await page.type('hello'); await page.enter(); await page.type('more');
    await page.keeps('Top\n\n> [!NOTE]\n> hello  \n> more\n\nEnd');
  });

  await test('text typed into a callout in a new note is saved', async () => {
    await page.fresh(); await page.js('rich.focus();void 0'); await insert('Tip');
    await page.type('hello');
    await page.keeps('> [!TIP]\n> hello');
  });

  await test('Return on an empty line leaves the callout', async () => {
    await page.open('Top\n'); await page.caret('Top'); await page.enter(); await insert('Warning');
    await page.type('one'); await page.enter(); await page.enter(); await page.type('after');
    await page.keeps('Top\n\n> [!WARNING]\n> one\n\nafter');
  });

  await test('the label takes no typing', async () => {
    await page.open('Top\n\n> [!NOTE]\n> inside\n\nEnd\n');
    await page.caret('Note', 'middle');
    // The caret leaves the label with the next selectionchange event, long before a hand reaches a key; a busy machine may be later than the test.
    for (let n = 0; n < 40 && await page.js(`!!getSelection().anchorNode?.parentElement?.closest('.notemind-callout-label')`); n++) await page.pause(50);
    await page.type('x');
    page.equal(await page.js(`rich.querySelector('.notemind-callout-label').textContent`), 'Note', 'label');
    const text = (await page.saved()).replace('x', '');
    page.equal(text, 'Top\n\n> [!NOTE]\n> inside\n\nEnd', 'the rest');
    page.ok((await page.saved()).includes('x'), 'the typed letter is nowhere in the saved note');
  });

  await test('an empty callout that is opened again takes text', async () => {
    await page.open('Top\n\n> [!NOTE]\n> \n\nEnd\n');
    const at = await page.js(`(()=>{const b=rich.querySelector('blockquote p').getBoundingClientRect();return{x:Math.round(b.left+30),y:Math.round(b.bottom-6)};})()`);
    await page.click(at); await page.type('hello');
    await page.keeps('Top\n\n> [!NOTE]\n> hello\n\nEnd');
  });

  await test('Backspace at the start of a callout keeps its first line', async () => {
    await page.open('> [!NOTE]\n> First line\n>\n> Second para\n\nEnd\n');
    const before = await page.saved();
    await page.caret('First', 'start'); await page.key('Home'); await page.key('Backspace');
    await page.keeps('First line\n\n> [!NOTE]\n> Second para\n\nEnd');
    await page.open('> [!NOTE]\n> First line\n>\n> Second para\n\nEnd\n');
    await page.caret('First', 'start'); await page.key('Home'); await page.key('Backspace');
    page.equal(await callouts(), [['NOTE', 'Note', 'NoteSecond para']], 'on the page');
    await page.key('z', null, ['control']); await page.pause(80);
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('Backspace takes the callout off its only line', async () => {
    await page.open('Top\n\n> [!TIP]\n> Only line\n\nEnd\n');
    await page.caret('Only', 'start'); await page.key('Home'); await page.key('Backspace'); await page.type('x');
    await page.keeps('Top\n\nxOnly line\n\nEnd');
    await page.open('Top\n\nEnd\n'); await page.caret('Top'); await page.enter(); await insert('Note');
    await page.key('Backspace'); await page.type('x');
    await page.keeps('Top\n\nx\n\nEnd', 'an empty callout');
  });

  await test('Delete before a callout pulls up its text without the label', async () => {
    await page.open('Top\n\n> [!NOTE]\n> First\n>\n> Second\n\nEnd\n');
    await page.caret('Top'); await page.key('Delete');
    page.equal((await page.js('rich.innerText')).replace(/\s+/g, ' ').trim(), 'TopFirst Note Second End', 'on the page');
    await page.keeps('TopFirst\n\n> [!NOTE]\n> Second\n\nEnd');
  });

  await test('Insert > Callout inside a line opens a callout below it', async () => {
    for (const edge of ['start', 'end']) {
      await page.open('Alpha beta gamma.\n\nEnd\n');
      await page.caret('beta', edge); await insert('Note'); await page.type('hello');
      await page.keeps('Alpha beta gamma.\n\n> [!NOTE]\n> hello\n\nEnd', edge);
    }
    await page.open('# Head\n\nEnd\n');
    await page.caret('Head'); await insert('Caution'); await page.type('hello');
    await page.keeps('# Head\n\n> [!CAUTION]\n> hello\n\nEnd', 'below a heading');
    await page.open('- one\n- two\n\nEnd\n');
    await page.caret('one'); await insert('Note'); await page.type('hello');
    await page.keeps('-   one\n-   two\n\n> [!NOTE]\n> hello\n\nEnd', 'below a list');
  });

  await test('Insert > Callout is one Undo step', async () => {
    await page.open('Alpha beta gamma.\n\nEnd\n');
    const before = await page.saved();
    await page.caret('beta'); await insert('Note'); await page.key('z', null, ['control']); await page.pause(80);
    page.equal(await page.saved(), before, 'after Undo');
  });

  await test('Insert > Callout with a word selected turns its paragraph into the callout', async () => {
    await page.open('Alpha **beta** gamma.\n\nEnd\n');
    await page.through('beta', 'beta'); await insert('Warning');
    await page.keeps('> [!WARNING]\n> Alpha **beta** gamma.\n\nEnd');
  });

  await test('Insert > Callout after a triple click takes only that paragraph', async () => {
    await page.open('Alpha\n\nGamma\n');
    await page.times('Alpha', 3); await insert('Note');
    await page.keeps('> [!NOTE]\n> Alpha\n\nGamma');
  });

  await test('Insert > Callout over several blocks takes them as they are', async () => {
    await page.open('Top\n\n# Head\n\nBody **bold**.\n\n- one\n- two\n- three\n\nEnd\n');
    await page.through('Head', 'two'); await insert('Important');
    await page.keeps('Top\n\n> [!IMPORTANT]\n> # Head\n>\n> Body **bold**.\n>\n> -   one\n> -   two\n\n-   three\n\nEnd');
  });

  await test('Insert > Callout on selected steps keeps the numbers after them', async () => {
    await page.open('1. one\n2. two\n3. three\n4. four\n\nEnd\n');
    await page.through('two', 'three'); await insert('Note');
    page.equal((await callouts()).map(c => c[0]), ['NOTE'], 'callouts');
    page.equal(await page.js(`[...rich.querySelectorAll('ol')].map(l=>[l.start,[...l.children].map(n=>n.textContent.trim())])`), [[1, ['one']], [1, ['two', 'three']], [4, ['four']]], 'lists');
    await page.keeps();
  });

  await test('Insert > Callout on a callout changes its kind', async () => {
    await page.open('> [!NOTE]\n> First line\n\nEnd\n');
    await page.through('First', 'First'); await insert('Warning');
    page.equal(await callouts(), [['WARNING', 'Warning', 'Warning First line']], 'on the page');
    await page.keeps('> [!WARNING]\n> First line\n\nEnd');
  });

  await test('a callout can still become a code block', async () => {
    await page.open('> [!NOTE]\n> First line\n\nEnd\n');
    await page.caret('First'); await page.command('fmtCodeBlock');
    await page.keeps('```\nFirst line\n```\n\nEnd');
  });

  await test('Find does not match the label of a callout', async () => {
    await page.open('Note one\n\n> [!NOTE]\n> Note two\n');
    await page.command('findNote'); await page.type('Note'); await page.pause(150);
    const text = await page.js(`(()=>{const out=[];for(const h of CSS.highlights.values())for(const r of h)out.push(r.startContainer.parentElement.closest('.notemind-callout-label')?'label':r.toString());return out;})()`);
    page.ok(text.length >= 2 && !text.includes('label'), 'matches: ' + JSON.stringify(text));
  });

  await test('in Markdown mode a callout is made the same way', async () => {
    const file = require('node:path').join(page.report.root, 'note.md');
    await page.open('Alpha beta\n\nEnd\n', file);
    await page.caret('beta'); await insert('Note'); await page.type('hello');
    await page.keeps('Alpha beta\n\n> [!NOTE]\n> hello\n\nEnd');
    await page.open('Alpha\n\n> [!TIP]\n> one\n\nEnd *x*\n', file.replace('note.md', 'other.md'));
    page.equal(await page.js('richChanged=true;currentText()'), 'Alpha\n\n> [!TIP]\n> one\n\nEnd *x*\n', 'untouched file');
  });
});
