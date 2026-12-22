// Hidden check: a page that cannot be drawn never passes for the note before it, and a shortcut typed against existing code (page-guards.test.cjs).
module.exports = require('./helpers/editor-page.cjs')('page-guards-app', async (page, test) => {
  const {js} = page;

  await test('a footnote holding only a line break opens, and the notes keep their own text', async () => {
    await page.open('Alpha'); await page.caret('Alpha'); await page.type(' typed');
    await page.open('Beta ^[<br>] end\n');
    page.ok(await js('visual'), 'it is drawn'); page.equal(await page.saved(), 'Beta ^[<br>] end');
    await page.caret('end'); await page.type(' more'); page.equal(await page.saved(), 'Beta ^[<br>] end more');
    page.equal(await js(`tabs.find(t=>t.doc.text.startsWith('Alpha')).doc.text.trim()`), 'Alpha typed');
  });

  await test('a note that cannot be drawn is shown as Markdown with its own text', async () => {
    await page.open('Gamma'); await page.caret('Gamma'); await page.type(' typed');
    await js(`window.keptRender=render;render=()=>{throw Error('cannot draw')};void 0`);
    try {
      await page.open('Delta text\n');
      page.ok(!await js('visual'), 'Markdown view'); page.ok(!await js('source.hidden') && await js('rich.hidden'), 'the source is what is shown');
      page.equal(await page.saved(), 'Delta text');
      await js(`activateTab(tabs.find(t=>t.doc.text.startsWith('Gamma')));void 0`); await page.pause(80);
      page.equal((await page.saved()), 'Gamma typed');
    } finally { await js('render=window.keptRender;void 0'); }
    await js(`activateTab(tabs.find(t=>t.doc.text.startsWith('Delta')));void 0`); await page.pause(60);
    page.equal(await page.saved(), 'Delta text');
    await js('switchMode(true);void 0'); await page.pause(60); page.ok(await js('visual'), 'it can be drawn again');
    page.equal(await page.saved(), 'Delta text');
  });

  await test('code typed directly before code is saved whole before the caret moves', async () => {
    await page.open('see `x` now\n'); await page.caret('see '); await page.type('`git`');
    page.equal(await page.saved(), 'see `gitx` now');
    await page.keeps('see `gitx` now');
  });
});
