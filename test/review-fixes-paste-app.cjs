// Pasting a page that holds a table: what stands around the table comes along. The clipboard of this computer is not used.
// Run: electron test/hidden-runner.cjs review-fixes-paste-app
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
require('./helpers/editor-page.cjs')('review-fixes-paste-app', async (page, test) => {
  const paste = async (html, text) => {
    await page.js(`(()=>{const d=new DataTransfer();d.setData('text/html',${JSON.stringify(html)});if(${JSON.stringify(text || '')})d.setData('text/plain',${JSON.stringify(text || '')});rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}));})()`);
    await page.pause(150);
  };
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(80); };
  const selectAll = `rich.focus();const s=getSelection(),r=document.createRange();r.selectNodeContents(rich);s.removeAllRanges();s.addRange(r);`;
  const table = '| a | b |\n| --- | --- |\n| c | d |', small = '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></table>';

  await test('a whole note with a table is cut and pasted back complete', async () => {
    const note = '# Head\n\nBefore **bold** text\n\n' + table + '\n\n> quote\n\nAfter text';
    await page.open(note + '\n');
    const copied = await page.js(`(()=>{${selectAll}const box=document.createElement('div');box.append(r.cloneContents());return {html:box.innerHTML,text:s.toString()};})()`);
    await page.js(`document.execCommand('delete');void 0`); await page.pause(60); page.equal(await page.saved(), '');
    await paste(copied.html, copied.text); await page.keeps(note);
    page.equal(await page.js(`rich.querySelectorAll('.notepad-table-scroll>table').length`), 1, 'an ordinary table');
  });
  await test('text and further tables around a table are pasted, in one step', async () => {
    await page.open('Start\n\nTail\n'); await page.caret('Tail', 'start');
    await paste('<div>Hi Ann,</div><div>please check:</div>' + small + '<div>Until Friday.</div>' + small, 'Hi Ann,\nplease check:\na\tb\nc\td\nUntil Friday.\na\tb\nc\td');
    const text = await page.saved(); page.equal(text.replace(/\n+Tail$/, ''), 'Start\n\nHi Ann,\n\nplease check:\n\n' + table + '\n\nUntil Friday.\n\n' + table);
    await undo(); page.equal(await page.saved(), 'Start\n\nTail', 'after one Undo');
  });
  await test('a page from Google Docs does not turn bold as a whole', async () => {
    await page.open('');
    await paste('<b style="font-weight:normal;" id="docs-internal-guid-1"><p><span>First</span></p>' + small + '<p><span>Last</span></p></b>', 'First\na\tb\nc\td\nLast');
    await page.keeps('First\n\n' + table + '\n\nLast');
  });
  await test('a table on its own is pasted as before', async () => {
    for (const html of [small, '<style>td{color:red}</style>' + small + '<p>&nbsp;</p><br>']) {
      await page.open('Start\n\nTail\n'); await page.caret('Start'); await paste(html, 'a\tb\nc\td');
      page.equal(await page.saved(), 'Start\n\n' + table + '\n\nTail'); page.equal(await page.js(`getSelection().anchorNode.parentElement.closest('td,th')?.textContent??getSelection().anchorNode.textContent`), 'a', 'the caret');
    }
  });
  await test('in a cell the table fills the cells, and the status line says that the text stayed out', async () => {
    for (const [html, says] of [['<p>Before</p>' + small, /^Only the table was pasted/], [small, /^(?!Only)/]]) {
      await page.open('| 1 | 2 |\n| --- | --- |\n| 3 | 4 |\n\nTail\n'); await page.js(`$('status').textContent='Ready';void 0`); await page.caret('1'); await paste(html, 'a\tb\nc\td');
      const status = await page.js(`$('status').textContent`); page.equal(await page.saved(), table + '\n\nTail'); page.ok(says.test(status), status);
    }
  });
  await test('pictures beside a table and in its cells come along to another note', async () => {
    const cells = '| a | b |\n| --- | --- |\n| c | ![p](img/a.png) |';
    for (const note of ['Before\n\n![p](img/a.png)\n\n' + table + '\n\nAfter', cells]) {
      await page.js(`addTab({path:null,text:${JSON.stringify(note)},assets:${JSON.stringify({'img/a.png': PNG})},meta:{}});switchMode(true);void 0`); await page.pause(150);
      await page.js(`(()=>{${selectAll}window.__clip=new DataTransfer();rich.dispatchEvent(new ClipboardEvent('copy',{clipboardData:window.__clip,bubbles:true,cancelable:true}));})()`);
      await page.open(''); await page.js(`rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true}));void 0`); await page.pause(300);
      const [name, ...more] = await page.js('Object.keys(doc.assets)'); page.equal(more, []); page.equal(await page.saved(), note.replace('img/a.png', name));
      page.equal(await page.js(`rich.querySelectorAll('img[data-asset]').length`), 1, 'the picture');
    }
  });
  await test('code shown in a <pre> without a <code> keeps its lines', async () => {
    const code = '```\nif x:\n    run()\n```';
    for (const [pre, wanted] of [
      ['<div class="highlight"><pre><span class="k">if</span> x:\n    <span>run</span>()\n</pre></div>', code], ['<pre>if x:<br>    run()</pre>', code], ['<pre><code>if x:\n    run()\n</code></pre>', code],
      // Lines that are blocks of their own, and code in a table cell, as before.
      ['<pre><div>if x:</div><div>run()</div></pre>', 'if x:\n\nrun()'], ['<table><tr><td><pre>1\n2</pre></td><td>z</td></tr></table>', '| 1<br>2 | z |\n| --- | --- |'],
    ]) for (const around of [small, '']) {
      // Without a table only a page that has no plain text beside it is read.
      await page.open(''); await paste('<p>Usage</p>' + pre + around + '<p>End</p>', around ? 'Usage\nif x:\n    run()\na\tb\nc\td\nEnd' : '');
      await page.keeps(['Usage', wanted, ...around ? [table] : [], 'End'].join('\n\n'), pre);
    }
  });
});
