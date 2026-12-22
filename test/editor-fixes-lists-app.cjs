// Lists and checklists with sub-items in the real editor: Backspace, Return, Delete, Indent and Outdent. Lists are opened from saved text, where
// line breaks stand around the nested lists. Run: electron test/hidden-runner.cjs editor-fixes-lists-app
require('./helpers/editor-page.cjs')('editor-fixes-lists-app', async (page, test) => {
  // Item by item: its level, its box and its text. How many spaces follow a bullet or a box, and empty lines between items, say nothing.
  const items = text => text.split('\n').filter(line => line.trim()).map(line => ' '.repeat(Math.floor(/^ */.exec(line)[0].length / 4)) + line.replace(/[\s\u00a0]+/g, ' ').trim());
  const lines = async (expected, what) => { page.equal(items(await page.saved()), expected, what || 'lines'); page.equal(items(await page.redrawn()), expected, (what || 'lines') + ', drawn again'); };
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(80); };
  const backspace = async (text, note) => { await page.open(note); await page.caret(text); await page.key('Home'); await page.key('Backspace'); };

  await test('Backspace at the start of an item keeps its sub-items', async () => {
    const note = '- alpha\n- beta\n    - child one\n    - child two\n- gamma\n';
    await page.open(note); const before = await page.saved();
    await backspace('beta', note);
    page.equal(await page.js(`[...rich.querySelectorAll('li')].filter(n=>!n.querySelector('li')).map(n=>n.textContent.trim())`), ['alpha', 'child one', 'child two', 'gamma'], 'items');
    await undo();
    page.equal(await page.saved(), before, 'after one Undo');
    await backspace('beta', note);
    await page.keeps('-   alpha\n\nbeta\n\n-   -   child one\n    -   child two\n-   gamma');
  });

  await test('Backspace keeps sub-items in checklists, numbered lists, the first item and deeper levels', async () => {
    for (const [text, note, words] of [
      ['beta', '- [ ] alpha\n- [x] beta\n    - [ ] child\n        - [ ] deep\n- [ ] gamma\n', ['alpha', 'beta', 'child', 'deep', 'gamma']],
      ['beta', '1. alpha\n2. beta\n    1. child\n3. gamma\n', ['alpha', 'beta', 'child', 'gamma']],
      ['alpha', '- alpha\n    - child\n- gamma\n', ['alpha', 'child', 'gamma']],
      ['beta', '- alpha\n\n- beta\n\n    - child\n\n- gamma\n', ['alpha', 'beta', 'child', 'gamma']],
      ['beta', '- alpha\n- beta\n    - child\n\n    more words\n- gamma\n', ['alpha', 'beta', 'child', 'more', 'words', 'gamma']],
    ]) {
      await backspace(text, note);
      const read = saved => saved.replace(/\[x\]/g, '').match(/[a-z]+/g);
      page.ok(await page.js('richChanged'), 'nothing happened in ' + JSON.stringify(note) + await page.html());
      page.equal(read(await page.saved()), words, 'words of ' + JSON.stringify(note));
      page.equal(read(await page.redrawn()), words, 'words drawn again of ' + JSON.stringify(note));
    }
  });

  await test('Return at the end of a checklist item with sub-items types into the new item', async () => {
    const note = '- [x] alpha\n    - [ ] child\n- [ ] beta\n';
    await page.open(note); const before = await page.saved();
    await page.caret('alpha'); await page.enter(); await page.type('z');
    await lines(['- [x] alpha', '- [ ] z', ' - [ ] child', '- [ ] beta']);
    page.equal(await page.js(`rich.querySelectorAll('input[type=checkbox]').length`), 4, 'checkboxes');
    await page.open(note); await page.caret('alpha'); await page.enter(); await undo();
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('Return at the end of a checklist item that ends in bold text or code', async () => {
    for (const mark of ['**', '`']) {
      await page.open('- [ ] al ' + mark + 'pha' + mark + '\n    - [ ] child\n- [ ] beta\n');
      await page.caret('pha'); await page.enter(); await page.type('z');
      await lines(['- [ ] al ' + mark + 'pha' + mark, '- [ ] z', ' - [ ] child', '- [ ] beta'], mark);
    }
  });

  await test('Return in the middle of a checklist item with sub-items', async () => {
    await page.open('- [ ] one two\n    - [ ] child\n');
    await page.caret('one '); await page.enter(); await page.type('z');
    await lines(['- [ ] one', '- [ ] ztwo', ' - [ ] child']);
  });

  await test('Return in a spaced checklist types beside the checkbox', async () => {
    await page.open('- [ ] alpha\n\n- [ ] beta\n\n- [ ] gamma\n');
    await page.caret('beta'); await page.enter(); await page.type('z');
    await lines(['- [ ] alpha', '- [ ] beta', '- [ ] z', '- [ ] gamma']);
  });

  await test('Return in a plain sub-item of a checklist item makes another plain sub-item', async () => {
    await page.open('- [ ] alpha\n    - child\n    - other\n- [ ] beta\n');
    await page.caret('child'); await page.enter(); await page.type('z');
    await page.keeps('-   [ ]  alpha\n    -   child\n    -   z\n    -   other\n-   [ ]  beta');
  });

  await test('Delete at the end of a checklist item joins the next one without its box', async () => {
    const note = '- [ ] one\n- [x] two\n- [ ] three\n';
    await page.open(note); const before = await page.saved();
    await page.caret('one'); await page.key('Delete');
    page.equal(await page.js(`[...rich.querySelectorAll('li')].map(n=>[n.querySelectorAll('input').length,n.textContent.trim()])`), [[1, 'onetwo'], [1, 'three']], 'items');
    await page.type('x');
    await lines(['- [ ] onextwo', '- [ ] three']);
    await page.open(note); await page.caret('one'); await page.key('Delete'); await undo();
    page.equal(await page.saved(), before, 'after one Undo');
  });

  await test('Delete at the end of a line above a checklist', async () => {
    await page.open('Alpha\n\n- [ ] one\n- [x] two\n');
    await page.caret('Alpha'); await page.key('Delete');
    page.equal((await page.keeps()).replace(/ +/g, ' '), 'Alphaone\n\n- [x] two', 'saved');
    await page.open('# Alpha\n\n- [ ] one\n- [x] two\n');
    await page.caret('Alpha'); await page.key('Delete');
    page.equal((await page.keeps()).replace(/ +/g, ' '), '# Alphaone\n\n- [x] two', 'below a heading');
  });

  await test('Delete on an empty line above a checklist removes the line only', async () => {
    await page.open('Alpha\n\n- [x] one\n- [ ] two\n');
    await page.caret('Alpha'); await page.enter(); await page.key('Delete');
    page.equal((await page.keeps()).replace(/ +/g, ' '), 'Alpha\n\n- [x] one\n- [ ] two', 'saved');
  });

  await test('Delete before an item with sub-items keeps them', async () => {
    await page.open('- [ ] one\n- [ ] two\n    - [ ] sub\n- [ ] three\n');
    await page.caret('one'); await page.key('Delete');
    const saved = await page.keeps();
    page.equal(saved.match(/[a-z]+/g), ['onetwo', 'sub', 'three'], 'words');
    page.ok(!/\S+\[[ x]\]/.test(saved.replace(/^[\s-]*\[[ x]\]/gm, '')), 'a box became text: ' + JSON.stringify(saved));
  });

  await test('Delete at the end of an item joins its own first sub-item', async () => {
    await page.open('- [ ] one\n    - [ ] sub\n- [ ] three\n');
    await page.caret('one'); await page.key('Delete');
    page.equal((await page.keeps()).replace(/ +/g, ' '), '- [ ] onesub\n- [ ] three', 'saved');
  });

  await test('Indent moves every selected item, and Outdent brings them back in order', async () => {
    const note = '- one\n- two\n- three\n- four\n- five\n';
    const moved = ['- one', ' - two', ' - three', ' - four', '- five'];
    await page.open(note);
    await page.through('two', 'four'); await page.key('Tab');
    page.equal(items(await page.saved()), moved, 'indented');
    page.equal(await page.js('getSelection().toString().split(/\\s+/).filter(Boolean)'), ['two', 'three', 'four'], 'selection');
    await page.key('Tab', null, ['shift']);
    page.equal(items(await page.saved()), items(note), 'outdented');
    await undo();
    await lines(moved, 'after one Undo');
  });

  await test('Indent takes sub-items along and leaves a list alone that has nothing above it', async () => {
    await page.open('- one\n- two\n    - sub\n- three\n');
    await page.through('two', 'three'); await page.command('fmtIndent');
    await page.keeps('-   one\n    -   two\n        -   sub\n    -   three');
    await page.open('- one\n- two\n');
    await page.through('one', 'two'); await page.command('fmtIndent');
    await lines(['- one', '- two'], 'first item selected');
  });

  await test('Indent after a triple click moves only that item', async () => {
    await page.open('- one\n- two\n- three\n');
    await page.times('two', 3); await page.key('Tab');
    await page.keeps('-   one\n    -   two\n-   three');
  });

  await test('Indent with only a caret keeps the caret in its place', async () => {
    await page.open('- one\n- two words\n    - sub\n- three\n');
    await page.caret('two'); await page.key('Tab'); await page.type('x');
    await page.keeps('-   one\n    -   twox words\n        -   sub\n-   three');
  });

  await test('Outdent keeps the items below in order', async () => {
    await page.open('- one\n    - a\n    - b\n    - c\n- two\n');
    await page.caret('a'); await page.key('Tab', null, ['shift']);
    await page.keeps('-   one\n-   a\n    -   b\n    -   c\n-   two');
  });
});
