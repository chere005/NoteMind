// What is cut or copied arrives with everything it had, or the paste says before it happens what does not.
// The clipboard of this computer is not used. Run: electron test/hidden-runner.cjs keep-clipboard-app
const path = require('node:path'), fs = require('node:fs/promises'), {createHash} = require('node:crypto');
const graphics = require('../src/shared/graphics-pane.js'), codec = require('../src/pdf/pdf-ink-codec.cjs'), nm = require('../src/archive/nm-document.cjs');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
const line = colorHex => ({colorHex, width: 2, points: [{x: .2, y: .3}, {x: .4, y: .6}]});
const SHEET = graphics.encodeBase64({name: 'Sketch', aspect: 1, backdrop: null, strokes: [line('#11AA22')]});
require('./helpers/editor-page.cjs')('keep-clipboard-app', async (page, test) => {
  const lib = require('pdf-lib'), made = await lib.PDFDocument.create(); for (const n of [1, 2]) made.addPage([300, 400]).drawText('Page ' + n, {x: 40, y: 300});
  const bytes = Buffer.from(await made.save()), PDF = bytes.toString('base64'), HASH = createHash('sha256').update(bytes).digest('hex');
  const INK = Buffer.from(codec.encode({sourceHash: HASH, page: 2, aspect: .75, strokes: [line('#aa00bb')]})).toString('base64');
  const dir = page.report.root, md = path.join(dir, 'plain.md').replace(/\\/g, '/'), txt = path.join(dir, 'list.txt').replace(/\\/g, '/');
  const note = async (text, assets = {}, meta = {}, file = null) => { await page.js(`addTab({path:${JSON.stringify(file)},text:${JSON.stringify(text)},assets:${JSON.stringify(assets)},meta:${JSON.stringify(meta)}});switchMode(true);rich.focus();void 0`); await page.pause(150); };
  // Every question of the page is kept in `asked` and answered with `answer`: its named button, or Cancel. `focus` is the button Return presses.
  await page.js(`window.__asked=[];window.__focus=[];window.__names=[];new MutationObserver(list=>{for(const d of list.flatMap(change=>[...change.addedNodes]))if(d.matches?.('dialog.ask-before')){window.__asked.push([...d.querySelectorAll('p')].map(p=>p.textContent).join('\\n'));window.__focus.push(document.activeElement?.textContent);window.__names.push([...d.querySelectorAll('button')].map(b=>b.textContent).join());setTimeout(()=>[...d.querySelectorAll('button')].find(b=>(b.textContent!=='Cancel')===window.__answer)?.click());}}).observe(document.body,{childList:true});void 0`);
  const answer = value => page.js(`window.__answer=${value};window.__asked=[];window.__focus=[];window.__names=[];window.confirm=text=>{window.__asked.push(text);window.__focus.push('OK');return ${value};};void 0`), asked = () => page.js('window.__asked');
  const take = async (type, node = 'rich', target = 'rich') => {
    await page.js(`(()=>{if('${target}'==='rich'){const r=document.createRange();r.selectNodeContents(${node});getSelection().removeAllRanges();getSelection().addRange(r);}
      const data=window.__clip=new DataTransfer(),event=new ClipboardEvent('${type}',{clipboardData:data,bubbles:true,cancelable:true});${target}.dispatchEvent(event);
      if(!event.defaultPrevented){if('${target}'==='source'){data.setData('text/plain',source.value.slice(source.selectionStart,source.selectionEnd));if('${type}'==='cut')source.setRangeText('');}
        else{const s=getSelection(),box=document.createElement('div');box.append(s.getRangeAt(0).cloneContents());data.setData('text/html',box.innerHTML);data.setData('text/plain',s.toString());if('${type}'==='cut')document.execCommand('delete');}}})()`);
    await page.pause(120);
  };
  // The browser's own part, the plain text, is played for a paste the app leaves alone.
  const paste = async (target = 'rich') => { await page.js(`(()=>{const e=new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true});${target}.dispatchEvent(e);if(!e.defaultPrevented)document.execCommand('insertText',false,window.__clip.getData('text/plain'));})()`); await page.pause(500); };
  // A larger or new file is held as a reference, so every one is read.
  const state = () => page.js(`(async()=>{const assets={};for(const name of Object.keys(doc.assets))assets[name]=await window.__read(doc.assets,name);return{text:currentText(),assets,meta:doc.meta};})()`);
  await page.js(`window.__read=(assets,name)=>typeof assets[name]==='string'?assets[name]:NoteMindDocumentSync.withAssetBytes(assets,name,{},bytes=>btoa(Array.from(new Uint8Array(bytes),c=>String.fromCharCode(c)).join('')));void 0`);
  const status = () => page.js(`document.body.innerText`);
  // What is on the disk once the note of the page is saved as a Notepad.
  const reopened = async () => { const file = path.join(dir, 'Saved-' + Date.now() + '.nm'); await nm.write({id: 'kept', ...await state()}, file, {workRoot: dir}); return nm.read(file, {assets: 'inline'}); };
  // The drawing commands of a page, its form objects included.
  const contents = async (pdf, at) => { const {decodePDFRawStream, PDFArray, PDFRawStream} = lib, out = [], add = stream => { if (stream instanceof PDFRawStream) out.push(Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1')); }; const node = pdf.getPage(at).node, found = node.Contents(); if (found instanceof PDFArray) for (let n = 0; n < found.size(); n++) add(found.lookup(n)); else add(found); for (const [, ref] of node.Resources().lookupMaybe(lib.PDFName.of('XObject'), lib.PDFDict)?.entries() || []) add(pdf.context.lookup(ref)); return out.join('\n'); };
  const offer = {attachments: {'assets/offer.pdf': {title: 'offer.pdf', pages: 2, reference: {version: 1, id: 'marks', sourceHash: HASH, pages: {2: {asset: 'assets/pdf-ink-1.json', revision: 'r1'}}}}}};
  const rich = {text: 'Intro\n\n![Sketch](assets/sketch.png)\n\n[offer.pdf](assets/offer.pdf)\n\nTail', assets: {'assets/sketch.png': PNG, 'assets/sketch.png.json': SHEET, 'assets/offer.pdf': PDF, 'assets/pdf-ink-1.json': INK}, meta: {...offer, graphicsPanes: {'assets/sketch.png': {version: 1}}}};

  await test('L2: a drawing and a marked PDF go into a Markdown file only after a question, and with their files', async () => {
    await note(rich.text, rich.assets, rich.meta); await take('copy');
    await answer(false); await note('Start', {}, {}, md); await page.js(`getSelection().selectAllChildren(rich);getSelection().collapseToEnd();void 0`); await paste();
    page.equal((await asked()).length, 1, 'one question'); page.ok(/drawing/.test((await asked())[0]) && /1 page of offer\.pdf/.test((await asked())[0]), 'names both: ' + await asked());
    page.equal([await page.saved(), Object.keys((await state()).assets)], ['Start', []], 'Cancel pastes nothing');
    // Read at the insertion: what a save makes of the files is test/keep-everything's matter.
    await page.js(`(()=>{const N=NoteMindNotes,insert=N.insertMarkdownFor;window.__got=null;N.insertMarkdownFor=(...args)=>{const done=insert(...args),held=NoteMindDocumentSync.copyAssets(doc.assets);window.__got=(async()=>{const assets={};for(const name of Object.keys(held))assets[name]=await window.__read(held,name);return{text:args[1],assets,meta:structuredClone(doc.meta)};})();N.insertMarkdownFor=insert;return done;};})()`);
    await answer(true); await paste(); for (let n = 0; n < 100 && !await page.js('!!window.__got'); n++) await page.pause(50);
    const {text, assets, meta} = await page.js('window.__got'), names = Object.keys(assets), pdf = names.find(name => name.endsWith('.pdf')), picture = names.find(name => name.endsWith('.png'));
    page.equal(names.length, 2, 'the picture and the PDF: ' + text); page.equal(assets[picture], PNG, 'the picture'); page.ok(text.includes('](' + pdf + ')') && text.includes('](' + picture + ')'), text);
    page.equal([Object.keys(meta?.graphicsPanes || {}), Object.values(meta?.attachments || {}).filter(info => info.reference || info.inkId)], [[], []], 'nothing that points at strokes');
    // The marks are part of the PDF's second page now: its content is longer, the first page is as it was.
    const drawn = await lib.PDFDocument.load(Buffer.from(assets[pdf], 'base64')); page.equal(drawn.getPageCount(), 2); page.ok(assets[pdf] !== PDF, 'the PDF with the marks');
    page.ok(/\.6\d* 0 \.7\d*|0\.66\d* 0 0\.73\d*/.test(await contents(drawn, 1)) && !/0\.66\d* 0 0\.73/.test(await contents(drawn, 0)), 'the line on page 2: ' + (await contents(drawn, 1)).slice(-200));
  });
  await test('L2: a text file or a code block takes the text only after saying which files stay behind', async () => {
    await note(rich.text, rich.assets, rich.meta); await take('copy');
    await answer(false); await page.js(`addTab({path:${JSON.stringify(txt)},text:'a',assets:{},meta:{}});switchMode(false);source.focus();void 0`); await page.pause(120); await paste('source');
    page.equal(await page.js('source.value'), 'a', 'nothing pasted'); page.ok(/cannot hold 1 picture, offer\.pdf/.test((await asked())[0] || ''), 'names them: ' + await asked());
    await answer(false); await note('```\ncode here\n```'); await page.js(`(()=>{const code=rich.querySelector('pre code,pre'),w=document.createTreeWalker(code,4);w.nextNode();getSelection().collapse(w.currentNode,4);})()`); await paste();
    page.equal([(await asked()).length, await page.saved()], [1, '```\ncode here\n```'], 'the code block');
  });
  await test('L2: files, drawings and marks arrive whole in another Notepad and in its file', async () => {
    await answer(true); await note(rich.text, rich.assets, rich.meta); await take('cut'); await note(''); await paste(); page.equal(await asked(), [], 'no question');
    const back = await reopened(), info = Object.values(back.meta.attachments)[0], sheet = Object.keys(back.assets).find(name => name.endsWith('.png.json'));
    page.equal(back.assets[Object.keys(back.meta.attachments)[0]], PDF); page.equal(codec.decode(Buffer.from(back.assets[info.reference.pages[2].asset], 'base64')).strokes[0].colorHex, '#aa00bb'); page.equal(graphics.decode(Buffer.from(back.assets[sheet], 'base64')).strokes[0].colorHex, '#11AA22');
  });
  await test('L6: a picture that is attached as a link goes along', async () => {
    await answer(true); await note('See [photo.png](assets/photo.png) here', {'assets/photo.png': PNG}); await take('copy'); await note(''); await paste();
    const back = await reopened(), name = Object.keys(back.assets)[0]; page.equal(back.assets[name], PNG, 'the file'); page.ok(back.text.includes('[photo.png](' + name + ')'), back.text);
  });
  await test('L10: a copy whose files are gone says so and pastes no dead link', async () => {
    await answer(false); await note(rich.text, rich.assets, rich.meta); await take('copy'); await page.js('window.__old=window.__clip;void 0');
    await note('![a](assets/a.png)', {'assets/a.png': PNG}); for (let n = 0; n < 9; n++) await take('copy');
    await page.js('window.__clip=window.__old;void 0'); await note('Here'); await paste();
    page.ok(/no longer available/.test((await asked())[0] || ''), 'the question: ' + await asked()); page.equal(await page.saved(), 'Here', 'nothing pasted');
    await answer(true); await paste(); const text = await page.saved(); page.ok(/Intro/.test(text), text); page.equal(await page.js(`rich.querySelectorAll('img,a,.attachment-card,.missing-image').length`), 0, 'nothing that points at a file: ' + text);
    // A picture by itself has no text to paste instead.
    await answer(true); await note('![a](assets/a.png)', {'assets/a.png': PNG}); await take('copy'); await page.js('window.__old=window.__clip;void 0'); await note('![b](assets/b.png)', {'assets/b.png': PNG}); for (let n = 0; n < 9; n++) await take('copy');
    await page.js('window.__clip=window.__old;void 0'); await note('Here'); await paste(); page.equal(await page.saved(), 'Here'); page.ok(/no longer available/.test(await status()), 'said in the footer');
  });
  await test('L11: a cut or copy in the Markdown view keeps the pictures, drawings and files it names', async () => {
    await answer(true);
    for (const type of ['copy', 'cut']) {
      await note(rich.text, rich.assets, rich.meta); await page.js(`switchMode(false);source.focus();source.setSelectionRange(0,source.value.length);void 0`); await take(type, '', 'source');
      if (type === 'cut') page.equal((await page.js('source.value')).trim(), '', 'cut from the text');
      page.ok(/Intro[^]*Tail/.test(await page.js(`window.__clip.getData('text/plain')`)), 'the text for other programs'); await page.js('switchMode(true);void 0');
      await note(''); await paste(); const back = await reopened(), sheet = Object.keys(back.assets).find(name => name.endsWith('.png.json')), info = Object.values(back.meta.attachments || {})[0];
      page.ok(sheet && graphics.decode(Buffer.from(back.assets[sheet], 'base64')).strokes[0].colorHex === '#11AA22', type + ': the strokes'); page.equal(codec.decode(Buffer.from(back.assets[info.reference.pages[2].asset], 'base64')).strokes[0].colorHex, '#aa00bb', type + ': the marks');
    }
    await note('Only words here'); await page.js(`switchMode(false);source.focus();source.setSelectionRange(0,4);void 0`); await take('copy', '', 'source'); page.equal(await page.js(`[window.__clip.getData('application/x-notemind-clip'),window.__clip.getData('text/plain')]`), ['', 'Only'], 'text without files is left to the browser'); await page.js('switchMode(true);void 0');
  });
  await test('L12: marks made a moment before the copy go along', async () => {
    await answer(true); await note(rich.text, rich.assets, rich.meta);
    await page.js(`(()=>{const refs=NoteMindPDFReferences,b=refs.captureAttachment(activeTab,'assets/offer.pdf');refs.register(b.bindingId,{id:'service',sourceHash:${JSON.stringify(HASH)},pageCount:2,index:null});window.__binding=b.bindingId;refs.edited(b.bindingId,1,[${JSON.stringify(line('#0055ff'))}],.75);window.__pending=refs.hasPending(activeTab);})()`);
    // The copy comes in the same moment, before the marks are in the note.
    await page.js(`(()=>{const refs=NoteMindPDFReferences;refs.edited(window.__binding,1,[${JSON.stringify(line('#0055ff'))}],.75);const r=document.createRange();r.selectNodeContents(rich);getSelection().removeAllRanges();getSelection().addRange(r);rich.dispatchEvent(new ClipboardEvent('copy',{clipboardData:window.__clip=new DataTransfer(),bubbles:true,cancelable:true}));})()`);
    page.ok(await page.js('window.__pending'), 'the marks are not in the note yet'); await note(''); await paste(); await page.pause(600);
    const info = Object.values((await state()).meta.attachments || {})[0]; page.equal(Object.keys(info?.reference?.pages || {}), ['1', '2'], 'both pages'); const back = await reopened(), pages = Object.values(back.meta.attachments)[0].reference.pages;
    page.equal([1, 2].map(n => codec.decode(Buffer.from(back.assets[pages[n].asset], 'base64')).strokes[0].colorHex), ['#0055ff', '#aa00bb']);
  });
  await test('L13: strokes this version could not read are named before a paste into another note, and stay in their own', async () => {
    const meta = {graphicsPanes: {'assets/sketch.png': {version: 1, ink: 'ink/new.ink'}}, attachments: {'assets/offer.pdf': {title: 'offer.pdf', inkId: '0b7c2d1e-1111-4111-8111-111111111111'}}}, assets = {'assets/sketch.png': PNG, 'assets/offer.pdf': PDF};
    await answer(false); await note(rich.text, assets, meta); await take('copy'); await note('Here'); await paste();
    page.ok(/a drawing, offer\.pdf could not be read/.test((await asked())[0] || ''), 'the question: ' + await asked()); page.equal(await page.saved(), 'Here');
    // In its own note the paste of a cut keeps the reference to them.
    await answer(false); await note(rich.text, assets, meta); await take('cut'); await paste(); page.equal(await asked(), []); const after = (await state()).meta; page.equal([after.attachments['assets/offer.pdf']?.inkId, Object.values(after.graphicsPanes || {})[0]?.ink], ['0b7c2d1e-1111-4111-8111-111111111111', 'ink/new.ink']);
  });
  await test('markdown L13: a size or colour that a Markdown file cannot hold is named', async () => {
    await answer(false); await note('![p](assets/p.png)\n\n<u>under</u>', {'assets/p.png': PNG}, {imageWidths: {'assets/p.png': 300}}); await take('copy'); await note('Start', {}, {}, md.replace('plain', 'sizes')); await paste();
    page.ok(/The size of the picture and underline, highlight and colour cannot be kept/.test((await asked())[0]), 'before anything is written: ' + await asked()); page.equal([await page.saved(), await page.js('window.__focus'), await page.js('window.__names')], ['Start', ['Cancel'], ['Cancel,Paste Anyway']], 'Cancel is the default and changes nothing');
    await answer(true); await paste(); page.equal(Object.values((await state()).assets), [PNG], 'the picture');
    // Only a footnote written in the text is no loss: it becomes a numbered one.
    await answer(false); await note('A fact^[Its source] here'); await take('copy'); await note('', {}, {}, md.replace('plain', 'note')); await paste(); page.equal(await asked(), [], 'no question'); page.ok(/Its source/.test(await page.saved()), await page.saved());
  });
  await test('L20: dropped files of other kinds and the pictures of a web page are named', async () => {
    await note('Here'); await page.js(`(()=>{const data=new DataTransfer();data.items.add(new File(['zip'],'plans.zip'));rich.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true,clientX:300,clientY:200}));})()`); await page.pause(200);
    page.ok(/Not added: plans\.zip/.test(await status()), 'the file is named'); page.equal(await page.saved(), 'Here');
    await note(''); await page.js(`(()=>{const data=window.__clip=new DataTransfer();data.setData('text/plain','Words here');data.setData('text/html','<p>Words <b>here</b></p><img src="https://example.com/a.png"><img src="https://example.com/b.png">');})()`); await paste();
    page.ok(/without 2 pictures of the page/.test(await status()), 'the pictures are named'); page.ok(/Words/.test(await page.saved()));
  });
  await test('L4: Save As of a PDF somebody wrote on offers it with the marks or as it was', async () => {
    await note(rich.text, rich.assets, rich.meta);
    const save = async label => { await page.js(`(()=>{window.__saved=null;const api=NoteMindNotes.api;window.__result=NoteMindAttachmentCopy.saveAs(activeTab,'assets/offer.pdf',{save:async(name,data,value)=>{window.__saved={name,data:await window.__read(value.assets,value.assetName)};return name;}});window.__result.catch(e=>window.__saved={error:e.message});})()`); await page.pause(250); const buttons = await page.js(`[...document.querySelectorAll('dialog[open] button')].map(b=>b.textContent)`); if (label) await page.js(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); else await page.js(`document.querySelector('dialog[open]').close()`); await page.pause(1500); return {buttons, saved: await page.js('window.__saved')}; };
    const original = await save('Original PDF…'); page.ok(original.buttons.includes('With My Marks…'), original.buttons.join()); page.equal(original.saved, {name: 'offer.pdf', data: PDF}, 'the original');
    const marked = await save('With My Marks…'); page.equal(marked.saved?.name, 'offer annotated.pdf'); const drawn = await lib.PDFDocument.load(Buffer.from(marked.saved.data, 'base64')); page.ok(/0\.66\d* 0 0\.73/.test(await contents(drawn, 1)), 'the line is drawn');
    page.equal((await save(null)).saved, null, 'closing the question saves nothing'); page.equal((await state()).assets['assets/offer.pdf'], PDF, 'the note keeps the original');
    // Marks this version cannot read: only a yes saves the PDF without them.
    await answer(false); await note('[offer.pdf](assets/offer.pdf)', {'assets/offer.pdf': PDF}, {attachments: {'assets/offer.pdf': {title: 'offer.pdf', inkId: '0b7c2d1e-1111-4111-8111-111111111111'}}});
    page.equal((await save(null).catch(() => ({saved: null}))).saved, null, 'Cancel saves nothing'); page.ok(/could not be read/.test((await asked())[0] || ''), 'asked'); page.equal([await page.js('window.__focus'), await page.js('window.__names')], [['Cancel'], ['Cancel,Save Original PDF…']]);
  });

  // Nine newer copies push the record of the one in `window.__clip` out, as another window or a restart does.
  const forget = async () => { await page.js('window.__old=window.__clip;void 0'); await note('![a](assets/a.png)', {'assets/a.png': PNG}); for (let n = 0; n < 9; n++) await take('copy'); await page.js('window.__clip=window.__old;void 0'); };
  await test('a table whose files are gone is asked about outside a table too, and leaves no dead link', async () => {
    const table = '| Leaf | Use |\n| --- | --- |\n| ![p](assets/p.png) mint | [offer.pdf](assets/offer.pdf) |';
    for (const [text, around] of [[table, false], ['Before\n\n' + table + '\n\nAfter[^a]\n\n[^a]: Its source', true]]) {
      await answer(false); await note(text, {'assets/p.png': PNG, 'assets/offer.pdf': PDF}, {attachments: {'assets/offer.pdf': {title: 'offer.pdf'}}});
      if (around) await take('copy'); else { await page.js(`rich.querySelector('td').focus?.();getSelection().collapse(rich.querySelector('td'),0);void 0`); await page.js(`(()=>{const copy=window.notemind.copyTable;const cell=rich.querySelector('td'),holder=rich.querySelector('table').cloneNode(true),box=document.createElement('div');box.append(holder);const token=NoteMindClipboard.keep(box);window.__clip=new DataTransfer();window.__clip.setData('text/plain','Leaf\\tUse');window.__clip.setData('text/html',NoteMindClipboard.marker(token)+box.innerHTML+'</div>');})()`); }
      await forget(); await note('Here'); await paste(); page.ok(/no longer available/.test((await asked())[0] || ''), 'asked: ' + await asked()); page.equal(await page.saved(), 'Here', 'Cancel pastes nothing');
      await answer(true); await paste(); const now = await page.saved(); page.ok(/mint/.test(now) && /offer\.pdf/.test(now) && /\|/.test(now), 'the table: ' + now); page.ok(!/assets\//.test(now) && !/\[\^/.test(now), 'no dead link: ' + now);
      page.equal((await asked()).length, 1, 'one question'); if (around) page.ok(/Before/.test(now) && /After/.test(now), now);
      await answer(false); await note('| x | y |\n| --- | --- |\n| one | two |'); await page.js(`getSelection().collapse(rich.querySelector('tbody td').firstChild,1);void 0`); const was = await page.saved(); await paste(); page.equal([(await asked()).length, await page.saved()], [1, was], 'in a cell'); await answer(true); await paste(); page.ok(/mint/.test(await page.saved()) && !/assets\//.test(await page.saved()), await page.saved());
    }
  });
  await test('text with a tab and a picture goes into a cell with its picture', async () => {
    await answer(false); await note('one\ttwo ![p](assets/p.png)', {'assets/p.png': PNG}); await take('copy'); await page.js(`window.__clip.setData('text/plain','one\\ttwo');void 0`); await note('| x | y |\n| --- | --- |\n| a | b |'); await page.js(`getSelection().collapse(rich.querySelector('tbody td').firstChild,1);void 0`); await paste(); page.equal(Object.values((await state()).assets), [PNG], await page.saved());
  });
  await test('footnotes of a copy whose record is gone are asked about', async () => {
    await answer(false); await note('A fact[^a] here\n\n[^a]: Its source'); await page.js(`(()=>{const r=document.createRange();r.selectNodeContents(rich.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(r);window.__clip=new DataTransfer();rich.dispatchEvent(new ClipboardEvent('copy',{clipboardData:window.__clip,bubbles:true,cancelable:true}));})()`);
    await forget(); await note('Here'); await paste(); page.ok(/footnotes of this copy are no longer available/.test((await asked())[0] || ''), 'asked: ' + await asked()); page.equal(await page.saved(), 'Here');
  });
  await test('text of a copy whose files are gone names an attachment by its title only, in the Markdown view too', async () => {
    const files = {'assets/p.png': PNG, 'assets/offer.pdf': PDF}, meta = {attachments: {'assets/offer.pdf': {title: 'offer.pdf'}}}, text = 'See [offer.pdf](assets/offer.pdf) and [site](https://example.com)\n\n![p](assets/p.png)\n\nTail';
    for (const from of ['rich', 'source']) {
      await answer(true); await note(text, files, meta);
      if (from === 'rich') await take('copy'); else { await page.js(`switchMode(false);source.focus();source.setSelectionRange(0,source.value.length);void 0`); await page.pause(80); await take('copy', 'rich', 'source'); }
      await forget(); await note('Here'); await page.js('switchMode(false);source.focus();source.setSelectionRange(4,4);void 0'); await page.pause(80); await answer(true); await paste('source');
      const now = await page.js('source.value'); page.equal((await asked()).length, 1, 'one question'); page.ok(/See offer\.pdf and \[site\]\(https:\/\/example\.com\)/.test(now) && /Tail/.test(now), from + ': ' + now); page.ok(!/assets\//.test(now), from + ', no dead link: ' + now);
    }
  });
  await test('text dragged in from a page says which pictures it left', async () => {
    await note('Here'); await page.js(`(()=>{const data=new DataTransfer();data.setData('text/plain','Words');data.setData('text/html','<p>Words</p><img src="https://example.com/a.png">');rich.dispatchEvent(new DragEvent('drop',{dataTransfer:data,bubbles:true,cancelable:true,clientX:300,clientY:200}));})()`); await page.pause(150);
    page.ok(/without 1 picture of the page/.test(await status()), 'named'); page.ok(/Words/.test(await page.saved()));
  });

  // A copy or cut of a note with a PDF whose newest marks are not in it yet. They arrive when `gate` opens; `fail` is how many times that fails.
  await page.js(`(()=>{const codec=window.NoteMindPDFInkCodec,encode=codec.encodeAsync.bind(codec);window.__gate=Promise.resolve();window.__fail=0;window.NoteMindPDFInkCodec={...codec,encodeAsync:async(...args)=>{await window.__gate;if(window.__fail-->0)throw Error('no space');return encode(...args);}};})()`);
  const hold = () => page.js(`window.__gate=new Promise(resolve=>window.__open=resolve);void 0`), open = async () => { await page.js(`window.__open?.();window.__gate=Promise.resolve();void 0`); await page.pause(700); };
  const late = async (type, text, {fail = 0} = {}) => {
    await note(text, rich.assets, rich.meta); await page.js(`window.__fail=${fail};void 0`);
    await page.js(`(()=>{const refs=NoteMindPDFReferences,b=refs.captureAttachment(activeTab,'assets/offer.pdf');refs.register(b.bindingId,{id:'service-'+Math.random(),sourceHash:${JSON.stringify(HASH)},pageCount:2,index:null});refs.edited(b.bindingId,1,[${JSON.stringify(line('#0055ff'))}],.75);})()`);
    await take(type);
  };
  // The status line itself also shows that the marks of these tests have no file to go into.
  await page.js(`(()=>{const footer=window.NoteMindFooter,tell=footer.tell;window.__told=[];window.NoteMindFooter=Object.defineProperties({},{...Object.getOwnPropertyDescriptors(footer),tell:{value:text=>{window.__told.push(text);return tell(text);}}});})()`);
  const told = async () => (await page.js('window.__told.splice(0)')).join('\n');
  const tabNow = () => page.js(`(window.__tabs||=new Map(),window.__tabs.set(activeTab.id,activeTab),activeTab.id)`), show = async id => { await page.js(`activateTab(window.__tabs.get(${JSON.stringify(id)}));void 0`); await page.pause(120); };
  const pagesNow = async () => { const back = await reopened(), info = Object.values(back.meta.attachments || {})[0]; return Object.fromEntries(Object.entries(info?.reference?.pages || {}).map(([n, value]) => [n, codec.decode(Buffer.from(back.assets[value.asset], 'base64')).strokes[0].colorHex])); };
  const LATE = 'Fact[^a] and [offer.pdf](assets/offer.pdf)\n\n[^a]: Its source';
  await test('a paste that waits goes into the note it was made in, with its footnotes, and Undo takes it back there', async () => {
    await answer(true); await hold(); await late('copy', LATE); await note('Mine'); await page.js(`getSelection().selectAllChildren(rich);getSelection().collapseToEnd();void 0`); const mine = await tabNow(); await paste();
    await note('Other\n\n[^a]: Of the other'); const other = await tabNow(); await open();
    page.equal(await page.saved(), 'Other\n\n[^a]: Of the other', 'the note that is shown'); page.equal(Object.keys((await state()).assets), []); { const said = await told(); page.ok(/Pasted into “Mine” at its end/.test(said), 'said where it went: ' + said); }
    await show(mine); const text = await page.saved(); page.ok(/^Mine/.test(text) && /Fact\[\^/.test(text) && /\]: Its source/.test(text) && /offer\.pdf\]\(assets\//.test(text), text); page.equal(await pagesNow(), {1: '#0055ff', 2: '#aa00bb'}, 'the marks');
    await page.command('undoText'); page.equal(await page.saved(), 'Mine', 'Undo'); await page.command('redoText'); page.equal(await page.saved(), text, 'Redo'); page.equal(await pagesNow(), {1: '#0055ff', 2: '#aa00bb'}, 'the marks after Redo');
    await show(other); page.equal(await page.saved(), 'Other\n\n[^a]: Of the other');
  });
  await test('a paste that waits for a note that is closed stops and says so', async () => {
    await answer(true); await hold(); await late('copy', LATE); await note('Mine'); await paste(); await page.js(`(()=>{const tab=activeTab;tab.dirty=false;dirty=false;removeTrashedTabs([tab]);})()`); await page.pause(100); await note('Other'); await open();
    page.equal(await page.saved(), 'Other'); { const said = await told(); page.ok(/Nothing was pasted\. The Notepad it was pasted into is closed/.test(said), 'said: ' + said); }
  });
  await test('two pastes that wait and what is typed meanwhile all stay, in their order', async () => {
    await answer(true); await hold(); await late('copy', 'One [offer.pdf](assets/offer.pdf)'); await page.js('window.__one=window.__clip;void 0'); await late('copy', 'Two [offer.pdf](assets/offer.pdf)'); await page.js('window.__two=window.__clip;void 0');
    await note('Start\n\nLast'); await page.js(`getSelection().collapse(rich.querySelector('p').firstChild,5);window.__clip=window.__one;void 0`); await paste(); await page.js('window.__clip=window.__two;void 0'); await paste();
    await page.js(`getSelection().collapse(rich.querySelectorAll('p')[1].firstChild,4);document.execCommand('insertText',false,' typed');void 0`); await open(); await page.pause(500);
    const text = await page.saved(); page.ok(/^Start[^]*One[^]*Two[^]*Last typed$/.test(text), text); page.equal((text.match(/offer\.pdf\]\(assets/g) || []).length, 2);
    await page.command('undoText'); page.ok(/One/.test(await page.saved()) && !/Two/.test(await page.saved()), 'one step back: ' + await page.saved()); await page.command('undoText'); page.equal(await page.saved(), 'Start\n\nLast typed');
  });
  await test('marks that fail to be taken along are tried again, and named when they fail again', async () => {
    await answer(true); await late('cut', LATE, {fail: 1}); await page.pause(50); await note(''); await paste(); await page.pause(500); page.equal(await asked(), [], 'no question'); page.equal(await pagesNow(), {1: '#0055ff', 2: '#aa00bb'});
    await answer(false); await late('cut', LATE, {fail: 1000}); await note('Here'); await paste(); await page.pause(300); page.ok(/The newest marks on offer\.pdf could not be copied/.test((await asked())[0] || ''), 'asked: ' + await asked()); page.equal([await page.saved(), await page.js('window.__focus')], ['Here', ['Cancel']]);
    await answer(true); await paste(); await page.pause(300); page.ok(/Fact/.test(await page.saved()), await page.saved()); page.equal(await pagesNow(), {2: '#aa00bb'}, 'the marks that were there'); await page.js('window.__fail=0;void 0');
  });
  await test('a note that becomes a Markdown file while the question is open is asked about again', async () => {
    const become = cell => page.js(`(()=>{const ask=window.NoteMindAsk;let n=0;window.__lines=[];window.NoteMindAsk=async value=>{window.__lines.push(value.lines.join(' '));if(!n++)activeTab.doc.path=doc.path=${JSON.stringify(md)}.replace('plain',${cell}?'cell':'became');else window.NoteMindAsk=ask;return window.__yes[n-1];};})()`);
    // The first question names a drawing this version cannot read; the second what a Markdown file cannot hold.
    for (const cell of [false, true]) for (const yes of [[true, false], [true, true]]) {
      await answer(true); await note(cell ? '| a | b |\n| --- | --- |\n| ![Sketch](assets/sketch.png) | <u>under</u> |' : '![Sketch](assets/sketch.png) <u>under</u>', {'assets/sketch.png': PNG}, {graphicsPanes: {'assets/sketch.png': {version: 1, ink: '0b7c2d1e-1111-4111-8111-111111111111'}}}); await take('copy');
      const start = cell ? '| x | y |\n| --- | --- |\n| a | b |' : 'Start'; await note(start); if (cell) await page.js(`getSelection().collapse(rich.querySelector('tbody td').firstChild,1);void 0`);
      await page.js(`window.__yes=${JSON.stringify(yes)};window.__real||=window.NoteMindAsk;void 0`); await become(cell); await paste(); await page.pause(300); const lines = await page.js('window.__lines'); await page.js('window.NoteMindAsk=window.__real;void 0');
      page.equal(lines.length, 2, 'two questions: ' + lines); page.ok(!/[Uu]nderline/.test(lines[0]) && /[Uu]nderline, highlight and colour cannot be kept/.test(lines[1]), lines.join(' | '));
      if (yes[1]) page.ok(/assets\//.test(await page.saved()), await page.saved()); else page.equal(await page.saved(), start, 'Cancel pastes nothing');
    }
  });
  await test('marks drawn into a copy stand where they were written, on turned and cropped pages', async () => {
    const pdf = await lib.PDFDocument.create(), at = {x: .2, y: .3}, to = {x: .4, y: .3}, kinds = [[0, null], [90, null], [180, null], [270, null], [0, [60, 90, 200, 150]], [90, [60, 90, 200, 150]], [270, [60, 90, 200, 150]]];
    for (const [turn, crop] of kinds) { const leaf = pdf.addPage([300, 400]); if (crop) leaf.setCropBox(...crop); leaf.setRotation(lib.degrees(turn)); }
    const source = Buffer.from(await pdf.save()), hash = createHash('sha256').update(source).digest('hex'), assets = {'assets/turned.pdf': source.toString('base64')}, pages = {};
    kinds.forEach((_, n) => { const name = 'assets/pdf-ink-t' + n + '.json'; assets[name] = Buffer.from(codec.encode({sourceHash: hash, page: n + 1, aspect: .75, strokes: [{colorHex: '#ff0000', width: 8, points: [at, to]}]})).toString('base64'); pages[n + 1] = {asset: name, revision: 'r' + n}; });
    await note('[turned.pdf](assets/turned.pdf)', assets, {attachments: {'assets/turned.pdf': {title: 'turned.pdf', reference: {version: 1, id: 'turned', sourceHash: hash, pages}}}});
    const drawn = await page.js(`NoteMindAttachmentCopy.annotated(doc.assets,'assets/turned.pdf',doc.meta.attachments['assets/turned.pdf']).then(copy=>window.__read(copy.assets,'assets/turned.pdf'))`);
    // The pages as the app itself shows them, and the red in them.
    const shown = await require('../src/document/document-io.cjs').call('pdf', drawn); page.equal(shown.length, kinds.length);
    for (const [n, leaf] of shown.entries()) {
      const image = require('electron').nativeImage.createFromBuffer(Buffer.isBuffer(leaf.image) ? leaf.image : Buffer.from(leaf.image, 'base64')), {width, height} = image.getSize(), bits = image.toBitmap(); let left = width, right = 0, top = height, bottom = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const i = (y * width + x) * 4; if (bits[i + 2] > 200 && bits[i] < 60 && bits[i + 1] < 60) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } }
      const box = [left / width, right / width, (top + bottom) / 2 / height], near = [at.x, to.x, at.y].every((value, k) => Math.abs(value - box[k]) < .012); page.ok(near, 'page ' + (n + 1) + ' turned ' + kinds[n][0] + (kinds[n][1] ? ' cropped' : '') + ' ' + width + 'x' + height + ': ' + box.map(value => value.toFixed(3)));
    }
  });
});
