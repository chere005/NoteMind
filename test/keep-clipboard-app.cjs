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
  // Every question of the page is kept in `asked` and answered with `answer`.
  const answer = value => page.js(`window.__asked=[];window.confirm=text=>{window.__asked.push(text);return ${value};};void 0`), asked = () => page.js('window.__asked');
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
    await answer(true); await note('![p](assets/p.png)\n\n<u>under</u>', {'assets/p.png': PNG}, {imageWidths: {'assets/p.png': 300}}); await take('copy'); await note('Start', {}, {}, md.replace('plain', 'sizes')); await paste();
    page.ok(/Pasted without the size of the picture and without underline/.test(await status()), 'in the footer'); page.equal(Object.values((await state()).assets), [PNG], 'the picture');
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
  });
});
