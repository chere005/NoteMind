// Cut, copy and paste of what the visible text does not hold: footnotes, attachments, pictures with a title and pictures in table cells.
// The clipboard of this computer is not used. Run: electron test/hidden-runner.cjs output-fixes-clipboard-app
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
// One line written on page 2 of that PDF.
const graphics = require('../src/shared/graphics-pane.js'), HASH = 'ab'.repeat(32), INK = Buffer.from(graphics.encode({name: 'Page 2', aspect: 1, paper: {kind: 'blank', spacing: 'medium', colour: 'white', pdfReference: {version: 1, sourceHash: HASH, page: 2, aspect: .75}}, backdrop: null, strokes: [{colorHex: '#AA00bb', width: 2, points: [{x: .2, y: .3}, {x: .4, y: .6}]}]})).toString('base64');
const PDF = Buffer.from('%PDF-1.4\n% an offer\n').toString('base64');
require('./helpers/editor-page.cjs')('output-fixes-clipboard-app', async (page, test) => {
  const note = async (text, assets = {}, meta = {}) => { await page.js(`addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify(assets)},meta:${JSON.stringify(meta)}});switchMode(true);rich.focus();void 0`); await page.pause(150); };
  // Selects what `pick` gives (an element of the page, or nothing for what is selected already) and cuts or copies it. Where the app
  // leaves the clipboard to the browser, the browser's part is played: the page's HTML, the text read on it, and for a cut the removal.
  const take = async (type, pick = 'null') => {
    await page.js(`(()=>{const node=${pick};if(node){const r=document.createRange();r.selectNodeContents(node);getSelection().removeAllRanges();getSelection().addRange(r);}
      const data=window.__clip=new DataTransfer(),event=new ClipboardEvent('${type}',{clipboardData:data,bubbles:true,cancelable:true});rich.dispatchEvent(event);
      if(!event.defaultPrevented){const s=getSelection(),box=document.createElement('div');box.append(s.getRangeAt(0).cloneContents());data.setData('text/html',box.innerHTML);data.setData('text/plain',s.toString());if('${type}'==='cut')document.execCommand('delete');}})()`);
    await page.pause(120);
  };
  const paste = async () => { await page.js(`rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true}));void 0`); await page.pause(300); };
  const end = `(()=>{const r=document.createRange();r.selectNodeContents(rich);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);})()`;
  const cell = (text, then = '') => `(()=>{const td=[...rich.querySelectorAll('td,th')].find(td=>td.textContent.trim()===${JSON.stringify(text)});NoteMindTables.focus(td);${then}})()`;
  const row = text => cell(text, `NoteMindTables.select('row',[...td.closest('table').rows].indexOf(td.parentElement));`);
  const files = () => page.js(`Object.keys(doc.assets).filter(name=>!name.endsWith('.json'))`);
  // The caret goes behind `text`, or to the start of the page without one.
  const behind = text => page.js(`(()=>{const w=document.createTreeWalker(rich,4);rich.focus();while(w.nextNode()){const n=w.currentNode,i=n.data.indexOf(${JSON.stringify(text)});if(i>=0){getSelection().collapse(n,i+${text.length});return;}}throw Error('no such text');})()`);
  // Where the browser splits or joins a line it can leave a non-breaking space for a space.
  const seen = async () => (await page.saved()).replace(/\u00a0/g, ' ');
  const undo = async () => { await page.key('z', null, ['control']); await page.pause(100); }, redo = async () => { await page.key('z', null, ['control', 'shift']); await page.pause(150); };

  await test('a cut sentence keeps the text of its footnote, in the same note and in another', async () => {
    const line = 'Tighten to 12 Nm^[Not for the old frame, it cracks at 9 Nm.] and **check**.';
    await note('Intro\n\n' + line + '\n\nTail\n');
    await take('cut', `rich.querySelectorAll('p')[1]`);
    page.ok(!(await page.saved()).includes('Tighten'), 'the sentence is cut: ' + await page.saved());
    page.equal(await page.js(`window.__clip.getData('text/plain').replace(/\\s+/g,' ').trim()`), 'Tighten to 12 Nm1 and check.', 'what other programs get');
    await page.caret('Tail', 'start'); await paste();
    page.ok((await page.redrawn()).endsWith(line + 'Tail'), 'pasted lower: ' + await page.saved());
    await page.open(''); await paste(); await page.keeps(line);
    page.equal(await page.js(`rich.querySelectorAll('sup[data-notemind-footnote]').length`), 1, 'the footnote mark');
    // The cut is one step that Undo takes back.
    await note('Intro\n\n' + line + '\n\nTail\n'); await take('cut', `rich.querySelectorAll('p')[1]`); page.ok(!(await page.saved()).includes('Tighten'), 'cut again');
    await page.key('z', null, ['control']); await page.pause(80); page.equal(await page.saved(), 'Intro\n\n' + line + '\n\nTail', 'after Undo');
  });
  await test('text without pictures, attachments or footnotes is cut and pasted as before', async () => {
    await note('One **bold** [link](https://example.com/a) line\n\nTail\n');
    await take('cut', `rich.querySelector('p')`); page.equal(await page.js(`window.__clip.getData('application/x-notemind-clip')`), '', 'no record');
    await page.js(end); await paste(); page.equal(await page.saved(), 'TailOne bold link line');
  });
  // A note as Word import makes it: the text of a footnote stands at the end, under the label of its mark.
  const labelled = 'Intro[^1]\n\nTighten[^2] and **check**.\n\nTail\n\n[^1]: Old frame.\n\n[^2]: To 12 Nm[^1].';
  await test('a cut sentence keeps a footnote written at the end of the note, in the same note and in another', async () => {
    await note(labelled); await take('cut', `rich.querySelectorAll('p')[1]`);
    await page.caret('Tail', 'start'); await paste();
    // The line it was cut from stays, empty.
    page.equal(await page.saved(), 'Intro[^1]\n\n  \n\nTighten[^2] and **check**.Tail\n\n[^1]: Old frame.\n\n[^2]: To 12 Nm[^1].', 'lower in the same note');
    page.equal(await page.js(`[...rich.querySelectorAll(':scope > p sup')].map(n=>n.textContent)`), ['[1]', '[2]'], 'the numbers');
    // The other note has a footnote 1 of its own: each mark still opens its own text there, now and after the note is opened again.
    await note('Other[^1]\n\n[^1]: Mine.\n'); await page.js(end); await paste();
    // Undo takes it back in one step.
    await page.key('z', null, ['control']); await page.pause(100); page.equal(await page.saved(), 'Other[^1]\n\n[^1]: Mine.', 'one Undo'); await page.key('z', null, ['control', 'shift']); await page.pause(100);
    await page.keeps('Other[^1]\n\n[^1]: Mine.\n\nTighten[^2] and **check**.\n\n[^2]: To 12 Nm[^3].\n\n[^3]: Old frame.', 'in another note');
    page.equal(await page.js(`[...rich.querySelectorAll('.footnotes li')].map(n=>n.textContent.replace(/[^\\w .]/g,'').trim())`), ['Mine.', 'To 12 Nm3.', 'Old frame.'], 'the list');
    // The list under a note still shows a footnote whose mark was just deleted: its label is not used for another one.
    await note('Gone[^2]\n\nStays\n\n[^2]: Old text.\n'); await page.js(`(()=>{const p=rich.querySelector('p');for(let n=p.nextSibling;n;n=n.nextSibling)if(n.nodeType===8){n.remove();break;}p.remove();richChanged=true;markDirty();})()`);
    page.equal(await page.saved(), 'Stays'); await page.js(end); await paste(); page.equal((await page.saved()).match(/^\[\^.\]: .*$/gm), ['[^1]: To 12 Nm[^3].', '[^3]: Old frame.'], 'after a deleted footnote 2');
    // A second paste of the same sentence uses the same two footnotes.
    await page.open(''); await paste(); await page.js(end); await paste();
    page.equal((await page.saved()).match(/^\[\^\d\]:.*$/gm), ['[^2]: To 12 Nm[^1].', '[^1]: Old frame.'], 'pasted twice');
    // A definition that lies between the lines that are cut stays with the marks that need it.
    await note('One[^a]\n\nTwo[^b]\n\n[^a]: First.\n[^b]: Second.\n\nThree\n\nFour'); await take('cut', `(()=>{const p=[...rich.querySelectorAll('p')],r=document.createRange();r.setStart(p[1].firstChild,0);r.setEnd(p.find(p=>p.textContent==='Three').firstChild,5);getSelection().removeAllRanges();getSelection().addRange(r);return null;})()`);
    const kept = await page.saved(); page.ok(/^One\[\^a\][^]*Four\n\n\[\^a\]: First\.$/.test(kept) && !/Two|Second|Three/.test(kept), 'what stays: ' + kept); await page.js(end); await paste();
    page.ok((await page.saved()).endsWith('Two[^b]\n\nThree'), 'back again: ' + await page.saved()); page.equal((await page.saved()).match(/^\[\^.\]: .*$/gm).sort(), ['[^a]: First.', '[^b]: Second.'], 'each definition once');
    await note(labelled); await take('copy', `rich.querySelectorAll('p')[1]`);
    // In the Markdown view the same text goes in.
    await page.open('Start '); await page.js(`switchMode(false);source.focus();source.setSelectionRange(6,6);source.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true}));void 0`); await page.pause(100);
    page.equal(await page.saved(), 'Start Tighten[^2] and **check**.\n\n[^2]: To 12 Nm[^1].\n\n[^1]: Old frame.', 'in the Markdown view'); await page.js('switchMode(true);void 0');
  });
  await test('what is put in after its place is gone stands below the footnotes', async () => {
    // A picture or a page that took a while to read goes to the end when the text changed meanwhile.
    await note('One[^1]\n\nTwo\n\n[^1]: First.'); await page.js(`window.__place=NoteMindNotes.captureInsertion();rich.querySelectorAll('p')[1].textContent='Changed';richChanged=true;NoteMindNotes.insertMarkdownFor(window.__place,'New line\\n\\nand another');void 0`);
    page.equal(await page.saved(), 'One[^1]\n\nChanged\n\n[^1]: First.\n\nNew line\n\nand another');
  });
  await test('the footnotes, lists and cells of a selection arrive as what they are', async () => {
    await note('- one\n- two^[Second.]\n- three\n\n3. c\n4. d^[Fourth.]\n\n## Head^[Of it.]\n\nA line^[Its note.] more'); const across = (from, to) => `(()=>{const at=text=>{const w=document.createTreeWalker(rich,4);while(w.nextNode())if(w.currentNode.data.includes(text))return w.currentNode;},r=document.createRange();r.setStart(at('${from}'),0);r.setEnd(at('${to}'),at('${to}').length);getSelection().removeAllRanges();getSelection().addRange(r);return null;})()`;
    const moved = async selection => { await take('copy', selection); const tab = await page.js('activeTab.id'); await page.open(''); await paste(); const text = await page.saved(); await page.js(`activateTab(tabs.find(t=>t.id===${JSON.stringify(tab)}));void 0`); await page.pause(80); return text; };
    page.equal(await moved(across('two', 'three')), '-   two^[Second.]\n-   three'); page.equal(await moved(`rich.querySelector('ol')`), '3.  c\n4.  d^[Fourth.]');
    page.equal(await moved(`rich.querySelector('h2')`), 'Head^[Of it.]');
    // The spaces around a piece of a line stay.
    await take('copy', `(()=>{const p=[...rich.querySelectorAll('p')].find(p=>p.textContent.startsWith('A line')),r=document.createRange();r.setStart(p.firstChild,1);r.setEnd(p.lastChild,3);getSelection().removeAllRanges();getSelection().addRange(r);return null;})()`);
    await page.open('XY'); await page.caret('X', 'end'); await page.js(`(()=>{const n=rich.querySelector('p').firstChild;getSelection().collapse(n,1);})()`); await paste(); page.equal(await page.saved(), 'X line^[Its note.] moY');
    await note('| A | B |\n| --- | --- |\n| c^[Of c.] | d |'); await take('copy', across('c', 'd')); await page.open('Start\n'); await page.js(end); await paste();
    page.equal(await page.saved(), 'Start\n\n| c^[Of c.] | d |\n| --- | --- |');
  });
  await test('several lines with a footnote are complete wherever in a line they go in', async () => {
    const wrong = [];
    for (const [first, last, end = ''] of [['Alpha^[Of it.] one.', 'Beta two.'], ['Alpha one.', 'Beta^[Of it.] two.'], ['Alpha one^[Of it.]', 'Beta two^[And this.]'], ['Alpha[^1] one.', 'Beta two.', '\n\n[^1]: Of it.'], ['Alpha one.', 'Beta two[^1]', '\n\n[^1]: Of it.'], ['Alpha ![web](https://example.com/x.png) one.', 'Beta^[Of it.] two.']]) {
      await note(first + '\n\n' + last + end); await take('copy', 'rich');
      for (const [place, before, after] of [['Start here', 'Start here', ' now'], ['Start here now', 'Start here now', ''], ['', '', 'Start here now']]) {
        await page.open('Start here now\n\nEnd'); await behind(place); await paste();
        const got = [await seen(), (await page.redrawn()).replace(/\u00a0/g, ' ')], wanted = before + first + '\n\n' + last + after + '\n\nEnd' + end;
        for (const text of got) if (text !== wanted) wrong.push(JSON.stringify(text) + ', wanted ' + JSON.stringify(wanted));
      }
    }
    page.equal(wrong, []);
    // The same in a cell and in an item of a list.
    await note('Alpha^[Of it.] one.\n\nBeta^[Of that.] two.'); await take('copy', 'rich');
    await page.open('| A | B |\n| --- | --- |\n| here | 2 |'); await behind('here'); await paste(); page.equal(await page.saved(), '| A | B |\n| --- | --- |\n| hereAlpha^[Of it.] one.<br><br>Beta^[Of that.] two. | 2 |');
    await page.open('- here\n- there'); await behind('here'); await paste(); page.equal((await page.saved()).replace(/ +$/gm, ''), '-   hereAlpha^[Of it.] one.\n\n    Beta^[Of that.] two.\n\n-   there');
  });
  await test('a cut from one paragraph into the next goes back in complete, and typing goes on behind it', async () => {
    await note('First words^[Note A.] here and more.\n\nSecond line with[^1] a mark.\n\nEnd of it\n\n[^1]: Note B.');
    await take('cut', `(()=>{const at=text=>{const w=document.createTreeWalker(rich,4);while(w.nextNode())if(w.currentNode.data.includes(text))return [w.currentNode,w.currentNode.data.indexOf(text)];},r=document.createRange(),[a,from]=at('words'),[b,to]=at('a mark');r.setStart(a,from);r.setEnd(b,to+6);getSelection().removeAllRanges();getSelection().addRange(r);return null;})()`);
    page.equal(await seen(), 'First .\n\nEnd of it\n\n[^1]: Note B.', 'the cut');
    await behind('End of'); await paste(); page.equal(await seen(), 'First .\n\nEnd ofwords^[Note A.] here and more.\n\nSecond line with[^1] a mark it\n\n[^1]: Note B.', 'back in');
    // A footnote at the end: what is typed next stands behind it, and one Undo takes the pasted lines back.
    for (const text of ['Alpha one.\n\nBeta two^[Of it.]', 'Alpha one.\n\nBeta two[^1]\n\n[^1]: Of it.']) {
      const [lines, mark, end = ''] = /^([^]*two)(\^\[Of it\.\]|\[\^1\])([^]*)$/.exec(text).slice(1);
      await note(text); await take('copy', 'rich'); await page.open('Start here now'); await behind('here'); await paste(); await page.type('x');
      page.equal(await seen(), 'Start here' + lines + mark + 'x now' + end, 'typed behind it');
      await undo(); page.equal(await seen(), 'Start here' + lines + mark + ' now' + end, 'the typing undone'); await undo(); page.equal(await page.saved(), 'Start here now', 'the paste undone');
      await redo(); page.equal(await seen(), 'Start here' + lines + mark + ' now' + end, 'and done again');
    }
  });
  await test('a footnote pasted into a Markdown file is written as such files write it', async () => {
    const dir = page.report.root, file = require('node:path').join(dir, 'plain.md'), code = require('node:path').join(dir, 'list.txt');
    await note('Tighten^[To [12] Nm | cold.] and <u>check</u> ==now==.'); await take('cut', `rich.querySelector('p')`);
    await page.open('Start[^1]\n\n[^1]: First.\n', file); await page.js(end); await paste();
    // The underline and the highlight cannot come along: that is asked before, and Cancel is the button Return presses.
    page.equal(await page.js(`[document.querySelector('dialog.ask-before').textContent.includes('Underline, highlight and colour'),document.activeElement.textContent,currentText()]`), [true, 'Cancel', 'Start[^1]\n\n[^1]: First.\n']);
    await page.js(`[...document.querySelectorAll('dialog.ask-before button')].at(-1).click();void 0`); await page.pause(300);
    page.equal(await page.js('currentText()'), 'Start[^1]\n\nTighten[^2] and check now.\n\n[^1]: First.\n\n[^2]: To [12] Nm | cold.\n');
    page.equal(await page.js(`rich.querySelectorAll('.footnotes li').length`), 2, 'the list');
    // Any other text file gets the words, once it is said that the footnote stays behind.
    await page.js(`addTab({path:${JSON.stringify(code)},text:'a',assets:{},meta:{}});switchMode(false);source.focus();window.__left=0;source.addEventListener('paste',e=>{window.__left=e.defaultPrevented?1:2;},{once:true});source.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true}));void 0`);
    page.equal(await page.js(`[window.__left,source.value,document.querySelector('dialog.ask-before').textContent.includes('cannot hold 1 footnote')]`), [1, 'a', true], 'asked first');
    await page.js(`[...document.querySelectorAll('dialog.ask-before button')].at(-1).click();void 0`); await page.pause(200); page.ok(/^a?Tighten.* and check now\.a?$/s.test(await page.js('source.value')), 'the words: ' + await page.js('source.value'));
  });
  await test('raised and lowered digits of a web page stay raised and lowered', async () => {
    const put = async (text, html) => { await page.js(`(()=>{const data=window.__clip=new DataTransfer();data.setData('text/plain',${JSON.stringify(text)});data.setData('text/html',${JSON.stringify(html)});})()`); await paste(); };
    await page.open(''); await put('A2 has 105 m2 of H2O, 1st at x2+a.\n\n\u2022 Cl- 2 x2', '<p>A2 has 10<sup>5</sup> m<sup>2</sup> of H<sub>2</sub>O, 1<sup>st</sup> at x<sup>2+a</sup>.</p><ul><li>Cl<sup>-</sup> 2 x<span style="vertical-align:super">2</span></li></ul><script>1</script>');
    const got = await page.saved(); page.ok(got.startsWith('A2 has 10\u2075 m\u00b2 of H\u2082O, 1st at x^(2+a).'), got); page.ok(got.endsWith('Cl\u207b 2 x\u00b2'), got);
    // The number of a reference is a link, and text that differs from its HTML stays as it is.
    await page.open(''); await put('See[1] 105', '<p>See<sup><a href="https://example.com/1">[1]</a></sup> TEN<sup>5</sup></p>'); page.equal(await page.saved(), 'See\\[1\\] 105');
  });
  await test('an attachment moves inside its note and goes along to another note with its file', async () => {
    const meta = {attachments: {'assets/offer.pdf': {title: 'Offer', pages: 2, thumbnail: 'assets/offer.preview.png', reference: {version: 1, id: 'marks', ownerId: 'someone', sourceHash: HASH, pages: {2: {asset: 'assets/pdf-ink-1.json', revision: 'r1'}}}}}};
    await note('Intro\n\n[Offer](assets/offer.pdf)\n\nTail\n', {'assets/offer.pdf': PDF, 'assets/offer.preview.png': PNG, 'assets/pdf-ink-1.json': INK}, meta);
    page.equal(await page.js(`rich.querySelectorAll('.attachment-card').length`), 1, 'the card at the start');
    await take('cut', `rich.querySelector('.attachment-card').closest('p')`); page.ok(!(await page.saved()).includes('Offer'), 'the card is cut');
    await page.js(end); await paste();
    page.equal(await page.saved(), 'Intro\n\nTail\n\n[Offer](assets/offer.pdf)'); page.equal(await files(), ['assets/offer.pdf', 'assets/offer.preview.png'], 'the same file');
    page.equal(await page.js(`doc.meta.attachments['assets/offer.pdf'].reference.id`), 'marks', 'its marks');
    await page.open(''); await paste();
    const names = await files(), file = names.find(name => name.endsWith('-offer.pdf')), preview = names.find(name => name.endsWith('.png'));
    page.equal(names.length, 2, 'the file and its preview: ' + names); page.equal(await page.saved(), '[Offer](' + file + ')');
    page.equal(await page.js(`[doc.assets[${JSON.stringify(file)}],doc.assets[${JSON.stringify(preview)}]]`), [PDF, PNG], 'their contents');
    // What was written on its pages goes along, and is the other note's own from then on.
    const {reference, ...details} = await page.js(`doc.meta.attachments[${JSON.stringify(file)}]`), ink = reference?.pages?.[2]?.asset;
    page.equal(details, {title: 'Offer', pages: 2, thumbnail: preview}, 'its details'); page.ok(reference && reference.id !== 'marks' && !reference.ownerId && ink !== 'assets/pdf-ink-1.json', 'its own marks: ' + JSON.stringify(reference));
    page.equal(await page.js(`doc.assets[${JSON.stringify(ink)}]`), INK, 'the marks themselves');
    const saved = require('node:path').join(page.report.root, 'Offer.nm'), nm = require('../src/archive/nm-document.cjs'); await nm.write(await page.js(`({id:'offer',text:currentText(),assets:{...doc.assets},meta:doc.meta})`), saved, {workRoot: page.report.root});
    const back = await nm.read(saved, {assets: 'inline'}), kept = Object.values(back.meta.attachments)[0].reference; page.equal(graphics.decode(Buffer.from(back.assets[kept.pages[2].asset], 'base64')).strokes[0].colorHex, '#AA00bb', 'the marks in the saved file');
    page.equal(await page.js(`rich.querySelectorAll('.attachment-card[data-attachment]').length`), 1, 'the card');
  });
  // The first file in the list of attachments is taken out of the note.
  const remove = async () => { await page.js(`window.confirm=()=>true;void NoteMindAttachments.browser()`); await page.pause(200); await page.js(`[...document.querySelectorAll('dialog button')].find(b=>b.textContent==='Remove').click()`); await page.pause(200); await page.js(`document.querySelectorAll('dialog[open]').forEach(d=>d.close());rich.focus();void 0`); };
  await test('Undo and Redo of a pasted PDF bring it back with what was written on it', async () => {
    const meta = {attachments: {'assets/offer.pdf': {title: 'Offer', pages: 2, reference: {version: 1, id: 'marks', sourceHash: HASH, pages: {2: {asset: 'assets/pdf-ink-1.json', revision: 'r1'}}}}}};
    const marks = () => page.js(`(()=>{const all=Object.values(doc.meta?.attachments||{}),{asset,revision}=all[0]?.reference?.pages?.[2]||{};return [all.length,all[0]?.reference?.id,revision,doc.assets[asset],Object.keys(doc.assets).sort()];})()`);
    await note('[Offer](assets/offer.pdf)', {'assets/offer.pdf': PDF, 'assets/pdf-ink-1.json': INK}, meta); await take('copy', `rich.querySelector('.attachment-card').closest('p')`);
    await page.open(''); await paste(); const pasted = await marks(); page.equal([pasted[0], pasted[2], pasted[3], pasted[4].length], [1, 'r1', INK, 2], 'pasted');
    for (const time of ['once', 'twice']) { await undo(); page.equal(await marks(), [0, null, null, null, []], 'undone ' + time); await redo(); page.equal(await marks(), pasted, 'done again ' + time); }
    // An attachment taken out of the note in the list of attachments comes back the same way.
    await remove(); page.equal([(await marks())[0], await page.saved()], [0, ''], 'removed'); await undo(); page.equal(await marks(), pasted, 'after the removal');
  });
  await test('the marks of a PDF from a note that is open from its file come back with Undo and Redo', async () => {
    // Such a note holds larger files, here a page full of writing, only as references, which the app lets go when nothing uses them.
    const {writeNotepadFile} = require('../src/archive/notepad-file.cjs'), path = require('node:path'), fs = require('node:fs'), {createHash} = require('node:crypto');
    const sha = bytes => createHash('sha256').update(bytes).digest('hex'), sourceHash = sha(Buffer.from(PDF, 'base64')), many = Buffer.from(require('../src/pdf/pdf-ink-codec.cjs').encode({sourceHash, page: 2, aspect: .75, strokes: Array.from({length: 90}, (_, n) => ({colorHex: '#AA00bb', width: 2, points: Array.from({length: 900}, (_, at) => ({x: (at * 37 + n) % 997 / 997, y: (at * 91 + n) % 991 / 991}))}))}));
    const revision = sha(many), whole = [1, revision, many.length], none = [0, null, null], file = path.join(page.report.root, 'Marked.nm').replace(/\\/g, '/');
    await writeNotepadFile({text: '[Offer](assets/offer.pdf)', assets: {'assets/offer.pdf': PDF, 'assets/pdf-ink-1.json': many.toString('base64')}, meta: {attachments: {'assets/offer.pdf': {title: 'Offer', pages: 2, reference: {version: 1, id: 'marks', sourceHash, pages: {2: {asset: 'assets/pdf-ink-1.json', revision}}}}}}}, {}, {file, expected: null});
    const open = async () => { await page.js(`(async()=>{await addTab(await window.notemind.openPath(${JSON.stringify(file)}));switchMode(true);rich.focus();})()`); await page.pause(300); };
    const state = () => page.js(`(async()=>{const all=Object.values(doc.meta?.attachments||{}),{asset,revision}=all[0]?.reference?.pages?.[2]||{};return [all.length,revision,asset&&await NoteMindDocumentSync.withAssetBytes(doc.assets,asset,{},bytes=>bytes.length).catch(error=>error.message)];})()`);
    const save = async () => { const before = fs.statSync(file).mtimeMs; await page.js('NoteMindNotes.saveActive(false)'); for (let n = 0; n < 1200 && fs.statSync(file).mtimeMs === before; n++) await page.pause(50); await page.pause(200); };
    // Taken out of the note, which is saved without it, and put back.
    await open(); page.equal([await page.js(`NoteMindDocumentSync.isRef(doc.assets['assets/pdf-ink-1.json'])`), await state()], [true, whole], 'opened');
    for (const time of ['first', 'second']) {
      await remove(); page.equal([await state(), await page.js(`Object.keys(doc.assets)`)], [none, []], 'removed, ' + time); await save(); await undo(); page.equal(await state(), whole, 'after Undo, ' + time); await save();
      await page.js('closeTab(activeTab)'); await open(); page.equal(await state(), whole, 'in the file, ' + time);
    }
    // Pasted into another note. Between Undo and Redo the first note is closed and the clipboard has gone on to other copies.
    await take('copy', `rich.querySelector('.attachment-card').closest('p')`); await page.js(`window.__from=activeTab;void 0`); await page.open('Goal'); await page.js(`window.__to=activeTab;${end}`); await paste(); page.equal(await state(), whole, 'pasted'); await undo(); page.equal(await state(), none, 'undone');
    for (let n = 0; n < 9; n++) { await note('Other ' + n + '^[Note.]'); await take('copy', `rich.querySelector('p')`); }
    await page.js(`(async()=>{await closeTab(window.__from);activateTab(window.__to);rich.focus();})()`); await page.pause(300); await redo(); page.equal(await state(), whole, 'after Redo');
  });
  await test('the annotated copy of a pasted PDF holds what is written on it', async () => {
    const {dialog} = require('electron'), {PDFDocument} = require('pdf-lib'), fs = require('node:fs'), {createHash} = require('node:crypto'), codec = require('../src/pdf/pdf-ink-codec.cjs'), out = require('node:path').join(page.report.root, 'annotated.pdf');
    const book = await PDFDocument.create(); book.addPage([300, 400]); book.addPage([300, 400]); const bytes = Buffer.from(await book.save()), sourceHash = createHash('sha256').update(bytes).digest('hex');
    const ink = Buffer.from(codec.encode({sourceHash, page: 2, aspect: .75, strokes: [{colorHex: '#AA00bb', width: 2, points: [{x: .2, y: .3}, {x: .4, y: .6}]}]}));
    await note('[Offer](assets/offer.pdf)', {'assets/offer.pdf': bytes.toString('base64'), 'assets/pdf-ink-1.json': ink.toString('base64')}, {attachments: {'assets/offer.pdf': {title: 'Offer', pages: 2, reference: {version: 1, id: 'marks', sourceHash, pages: {2: {asset: 'assets/pdf-ink-1.json', revision: createHash('sha256').update(ink).digest('hex')}}}}}});
    await take('copy', `rich.querySelector('.attachment-card').closest('p')`); await page.open(''); await paste();
    // Its command in the menu of the pane, with an answer for the file dialog.
    dialog.showSaveDialog = async () => ({canceled: false, filePath: out});
    const wait = async (what, look) => { for (let n = 0; n < 600; n++) { const found = await look(); if (found) return found; await page.pause(100); } throw Error('waited for ' + what + ': ' + await page.js(`document.querySelector('.pdf-reference')?.innerText`)); };
    const press = (what, pick) => wait(what, () => page.js(`(()=>{const b=${pick};if(!b||b.disabled||b.getAttribute('aria-disabled')==='true')return false;b.click();return true;})()`));
    await page.js(`void NoteMindAttachments.preview(Object.keys(doc.meta.attachments)[0])`);
    await wait('the page', () => page.js(`!document.querySelector('.camera-head [aria-label="Redo PDF ink"]')?false:!!document.querySelector('.pdf-reference canvas')`));
    for (const time of ['first', 'second']) {
      await press('the menu', `document.querySelector('.camera-head [aria-label="PDF actions"]')`); await press('the command', `[...document.querySelectorAll('[role=menuitem]')].find(b=>b.textContent.includes('Export annotated PDF'))`);
      const saved = await wait('the file', () => fs.existsSync(out) && fs.readFileSync(out)); await page.pause(300);
      page.ok(!saved.equals(bytes), 'the ' + time + ' copy is not the plain PDF'); const [one, two] = (await PDFDocument.load(saved)).getPages().map(p => p.node.Contents()?.size?.() || 0); page.ok(two > one, 'the marks are on page 2: ' + [one, two]); fs.rmSync(out);
    }
    await page.js(`document.querySelector('[aria-label="Close PDF"]').click()`); await page.pause(200);
  });
  await test('a picture with a title is shown in the note it is pasted into', async () => {
    for (const text of ['a ![cat](img/cat.png "My cat") b', 'a ![cat](img/cat.png) b ![cat](img/cat.png "Again \\"so\\"")']) {
      await note(text, {'img/cat.png': PNG}); await take('copy', 'rich'); await page.open(''); await paste();
      const names = await files(); page.equal(names.length, 1, 'one file: ' + names); await page.keeps(text.replaceAll('img/cat.png', names[0]));
      page.equal(await page.js(`[rich.querySelectorAll('img[data-asset]').length,rich.querySelectorAll('.missing-image').length]`), [text.split('![').length - 1, 0], 'pictures shown');
    }
  });
  await test('a table row cut with its picture arrives with it in another note', async () => {
    await note('| Part | Photo |\n| --- | --- |\n| Bolt | ![bolt](img/bolt.png) |\n| Nut | none |', {'img/bolt.png': PNG});
    await page.js(row('Bolt')); await take('cut');
    page.equal(await page.saved(), '| Part | Photo |\n| --- | --- |\n|  |  |\n| Nut | none |', 'the row is emptied');
    await note('| A | B |\n| --- | --- |\n| here | 2 |'); await page.js(cell('here')); await paste();
    const names = await files(); page.equal(names.length, 1, 'the picture came along: ' + names); page.ok(/-bolt\.png$/.test(names[0]), names[0]);
    await page.keeps('| A | B |\n| --- | --- |\n| Bolt | ![bolt](' + names[0] + ') |');
    page.equal(await page.js(`[rich.querySelectorAll('td img[data-asset]').length,rich.querySelectorAll('.missing-image').length]`), [1, 0], 'the picture is shown');
    // Outside a table the cells arrive as a table, with the picture.
    await page.open('Start\n'); await page.js(end); await paste();
    const [name, ...more] = await files(); page.equal(more, []); page.equal(await page.saved(), 'Start\n\n| Bolt | ![bolt](' + name + ') |\n| --- | --- |');
  });
  await test('a table column copied with a picture shows it where it is pasted in the same note', async () => {
    await note('| Part | Photo |\n| --- | --- |\n| Bolt | ![bolt](img/bolt.png) |', {'img/bolt.png': PNG});
    await page.js(cell('Bolt', `NoteMindTables.select('column',1);`)); await take('copy'); await page.js(cell('Part')); await paste();
    const names = await files(), added = names.find(name => name !== 'img/bolt.png');
    page.equal(await page.saved(), '| Photo | Photo |\n| --- | --- |\n| ![bolt](' + added + ') | ![bolt](img/bolt.png) |'); page.equal(await page.js(`[rich.querySelectorAll('td img[data-asset]').length,rich.querySelectorAll('.missing-image').length]`), [2, 0], 'both shown');
  });
  await test('of a copied part only the files of its table go into a table', async () => {
    await note('![cat](img/cat.png)\n\n| Bolt | ![bolt](img/bolt.png) |\n| --- | --- |', {'img/cat.png': PNG, 'img/bolt.png': PNG}); await take('copy', 'rich');
    await note('| A | B |\n| --- | --- |\n| here | 2 |'); await page.js(cell('here')); await paste();
    const names = await files(); page.equal(names.length, 1, 'files: ' + names); page.equal(await page.saved(), '| A | B |\n| --- | --- |\n| Bolt | ![bolt](' + names[0] + ') |');
  });
  await test('a table that is too large for a cell leaves no file behind', async () => {
    await note('| P | Q |\n| --- | --- |\n' + Array.from({length: 1001}, (_, n) => '| ' + n + ' | ' + (n ? 'x' : '![bolt](img/bolt.png)') + ' |').join('\n'), {'img/bolt.png': PNG});
    await page.js(cell('0', `NoteMindTables.select('column',1);`)); await take('copy');
    const text = '| A | B |\n| --- | --- |\n| here | ![cat](img/cat.png) |'; await note(text, {'img/cat.png': PNG}); await page.js(cell('here')); await paste();
    page.equal([await page.saved(), await files(), await page.js(`$('status').textContent`)], [text, ['img/cat.png'], 'Paste a table with at most 1,000 rows and 100 columns.']);
  });
  await test('cells that go into a table complete leave no message about text around them', async () => {
    await note('| A | B |\n| --- | --- |\n| Nut^[Zinc.] | 2 |\n| x | y |'); await page.js(row('2')); await take('copy');
    await page.js(cell('x') + `;$('status').textContent='Ready';void 0`); await paste();
    page.equal(/Only the table/.test(await page.js(`$('status').textContent`)), false, 'a message');
    await page.keeps('| A | B |\n| --- | --- |\n| Nut^[Zinc.] | 2 |\n| Nut^[Zinc.] | 2 |');
  });
  await test('footnotes in a moved table row stay footnotes', async () => {
    const tail = '\n\n[^1]: Zinc plated.';
    await note('| Part | Size |\n| --- | --- |\n| Bolt | big |\n| Nut[^1] | small^[Under 5 mm.] |' + tail + '\n');
    const before = await page.js(`rich.querySelectorAll('td sup').length`); page.equal(before, 2, 'the marks at the start');
    await page.js(`(()=>{NoteMindTables.focus(rich.querySelector('table').rows[2].cells[0]);NoteMindTables.select('row',2);})()`); await take('cut'); await page.js(cell('Bolt')); await paste();
    page.equal(await page.js(`rich.querySelectorAll('td sup').length`), before, 'both marks');
    await page.keeps('| Part | Size |\n| --- | --- |\n| Nut[^1] | small^[Under 5 mm.] |\n|  |  |' + tail);
    // In a note with a footnote 1 of its own the row brings its text along.
    await note('| A | B |\n| --- | --- |\n| here[^1] | 2 |\n| x | y |\n\n[^1]: Mine.'); await page.js(cell('x')); await paste();
    await page.keeps('| A | B |\n| --- | --- |\n| here[^1] | 2 |\n| Nut[^2] | small^[Under 5 mm.] |\n\n[^1]: Mine.\n\n[^2]: Zinc plated.');
  });
});
