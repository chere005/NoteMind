// Backspace and Delete between two blocks with a definition or a comment of the note between them, with real keys.
// Run: node_modules/.bin/electron test/hidden-runner.cjs review-fixes-join-app
require('./helpers/editor-page.cjs')('review-fixes-join-app', async (page, test) => {
  const COMMENT = '[x]: # (nobody sees this)', LINK = '[r]: https://x.y';
  const note = 'One\n\n' + COMMENT + '\n\nTwo\n\n' + LINK + '\n\nThree\n\nFour';
  await test('Backspace joins two paragraphs and keeps the comment between them', async () => {
    await page.open(note);
    await page.caret('Two', 'start'); await page.key('Home'); await page.key('Backspace');
    const text = await page.saved();
    page.ok(/^OneTwo\n/.test(text), 'joined: ' + text);
    page.ok(text.includes(COMMENT) && text.includes(LINK), 'both kept: ' + text);
    page.ok(text.indexOf(COMMENT) < text.indexOf('Three'), 'where it was: ' + text);
    await page.key('z', null, ['control']); await page.pause(80);
    page.equal(await page.saved(), note, 'undone');
    await page.command('redoText'); await page.pause(80);
    page.equal(await page.saved(), text, 'done again');
    await page.keeps();
  });
  await test('Delete joins two paragraphs and keeps the definition between them', async () => {
    await page.open(note);
    await page.caret('Two', 'start'); await page.key('End'); await page.key('Delete');
    const text = await page.saved();
    page.ok(/TwoThree/.test(text), 'joined: ' + text);
    page.ok(text.includes(COMMENT) && text.includes(LINK), 'both kept: ' + text);
  });
  await test('an empty line, a list and a heading keep it as well', async () => {
    for (const [text, at, keys] of [['One\n\n' + COMMENT + '\n\n- item\n- more', 'One', ['End', 'Delete']], ['- item\n\n' + COMMENT + '\n\nEnd', 'End', ['Home', 'Backspace']], ['One\n\n' + COMMENT + '\n\n## Head\n\nEnd', 'Head', ['Home', 'Backspace', 'Backspace']], ['One\n\n' + COMMENT + '\n\nTwo', 'Two', ['Home', 'Enter', 'ArrowUp', 'Backspace', 'Delete']], ['> One\n>\n> ' + COMMENT + '\n\nEnd', 'End', ['Home', 'Backspace']]]) {
      await page.open(text);
      await page.caret(at, 'start');
      for (const key of keys) await page.key(key, key === 'Enter' ? '\r' : undefined);
      const saved = await page.saved();
      page.ok(saved !== text, 'something was joined: ' + saved);
      page.ok(saved.includes(COMMENT), 'kept: ' + saved);
      page.report.joined = [...page.report.joined || [], saved];
      await page.keeps();
    }
  });
  await test('typing and deleting inside a line leaves it where it is', async () => {
    await page.open(note);
    await page.caret('Two', 'start'); await page.key('Home'); await page.key('Delete'); await page.type('T');
    page.equal(await page.saved(), note, 'unchanged');
  });
});
