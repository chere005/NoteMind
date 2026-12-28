// A PDF with marks of a newer NoteMind on page 2, in a real file: what is made of the note or the PDF names them before it leaves them out.
// The clipboard of this computer is not used. Run: electron test/hidden-runner.cjs keep-not-shown-app
const path = require('node:path'), fs = require('node:fs/promises'), {createHash} = require('node:crypto'), {dialog} = require('electron');
const ink = require('./helpers/keep-ink.cjs'), nm = require('../src/archive/nm-document.cjs');
// The system's dialogs: every message box is kept in `boxes` and answered with `press`; a Save panel gives `target`.
let boxes = [], press = 1, target = null;
dialog.showMessageBox = async (...args) => { const {title, message, detail, buttons, defaultId} = args.at(-1); boxes.push({title, text: message + '\n' + detail, default: buttons?.[defaultId]}); return {response: press}; };
dialog.showSaveDialog = async () => ({canceled: !target, filePath: target});
require('./helpers/editor-page.cjs')('keep-not-shown-app', async (page, test) => {
  const lib = require('pdf-lib'), made = await lib.PDFDocument.create(); for (const n of [1, 2]) made.addPage([300, 400]).drawText('Page ' + n, {x: 40, y: 300});
  const bytes = Buffer.from(await made.save()), HASH = createHash('sha256').update(bytes).digest('hex'), dir = page.report.root, slashes = file => file.replace(/\\/g, '/');
  const NEWER = "INSERT INTO strokes(page_id,order_index,tool,color,width,format,point_count,points,x0,y0,x1,y1) SELECT id,50,4,'#123456',2,9,1,x'0102',0,0,1,1 FROM pages WHERE page=2";
  // `pages`: the pages written on; `change`: what a newer version did to the ink.
  const seed = async (name, pages, change) => { const doc = ink.pdfNote(pages, {hash: HASH}), file = path.join(dir, name + '.nm'); doc.id = name; doc.assets['assets/r.pdf'] = bytes.toString('base64'); doc.meta.attachments['assets/r.pdf'].pageCount = 2; await nm.write(doc, file, {workRoot: path.join(dir, 'seed')}); if (change) await ink.changeInk(dir, file, change); return slashes(file); };
  const newer = await seed('newer', {1: [.1], 2: [.2]}, NEWER), only = await seed('only', {2: [.2]}, NEWER), whole = await seed('whole', {1: [.1]}, 'PRAGMA user_version=2'), plain = await seed('known', {1: [.1], 2: [.2]});
  const open = async file => { await page.js(`openPathRequest(${JSON.stringify(file)})`); await page.pause(400); await page.js('switchMode(true);rich.focus();void 0'); boxes = []; };
  const empty = async file => { await page.js(`addTab({path:${JSON.stringify(file)},text:'Start',assets:{},meta:{}});switchMode(true);rich.focus();getSelection().selectAllChildren(rich);getSelection().collapseToEnd();void 0`); await page.pause(150); };
  await page.js(`window.__asked=[];new MutationObserver(list=>{for(const d of list.flatMap(change=>[...change.addedNodes]))if(d.matches?.('dialog.ask-before')){window.__asked.push([...d.querySelectorAll('p')].map(p=>p.textContent).join(' ')+' ['+document.activeElement?.textContent+']');setTimeout(()=>[...d.querySelectorAll('button')].find(b=>(b.textContent!=='Cancel')===window.__answer)?.click());}}).observe(document.body,{childList:true});void 0`);
  const answer = value => page.js(`window.__answer=${value};window.__asked=[];void 0`), asked = () => page.js('window.__asked');
  const copy = async () => { await page.js(`(()=>{const r=document.createRange();r.selectNodeContents(rich);getSelection().removeAllRanges();getSelection().addRange(r);window.__clip=new DataTransfer();rich.dispatchEvent(new ClipboardEvent('copy',{clipboardData:window.__clip,bubbles:true,cancelable:true}));})()`); await page.pause(150); };
  const paste = async () => { await page.js(`rich.dispatchEvent(new ClipboardEvent('paste',{clipboardData:window.__clip,bubbles:true,cancelable:true}));void 0`); await page.pause(900); };
  const exists = file => fs.access(file).then(() => true, () => false);

  await test('what is not shown reaches the page, and stays there through the Markdown view', async () => {
    await open(newer); const shown = () => page.js(`doc.meta.attachments['assets/r.pdf'].notShown?.pages`); page.equal(await shown(), [2]);
    await page.js(`switchMode(false);source.setRangeText('x',source.value.length,source.value.length);source.dispatchEvent(new Event('input',{bubbles:true}));void 0`); await page.pause(80); await page.js('switchMode(true);void 0'); await page.pause(80); page.equal(await shown(), [2], 'after the Markdown view');
  });
  for (const [format, file, says] of [['pdf', newer, /cannot show: page 2 of r\.pdf\./], ['docx', newer, /cannot show: page 2 of r\.pdf\./], ['pdf', whole, /cannot show: r\.pdf\./]]) await test(format + ' of ' + path.basename(file) + ': the export names the marks, and Cancel writes nothing', async () => {
    await open(file); press = 1; target = path.join(dir, 'Out-' + path.basename(file, '.nm') + '.' + format);
    const result = await page.js(`NoteMindDocumentSync.call('exportDocument',{...doc,text:currentText()},'${format}',{})`);
    page.equal([result, boxes.length, boxes[0]?.default, await exists(target)], [null, 1, 'Cancel', false]); page.ok(says.test(boxes[0].text), boxes[0].text);
  });
  await test('an export of a note whose marks are all shown does not speak of any', async () => {
    await open(plain); press = 1; target = path.join(dir, 'Known.pdf'); await page.js(`NoteMindDocumentSync.call('exportDocument',{...doc,text:currentText()},'pdf',{})`); page.ok(boxes.every(box => !/cannot show/.test(box.text)), JSON.stringify(boxes));
  });
  const saveAs = async label => { await page.js(`(()=>{window.__saved=null;void NoteMindAttachmentCopy.saveAs(activeTab,'assets/r.pdf',{save:async name=>window.__saved=name});})()`); await page.pause(300); const seen = await page.js(`(()=>{const d=document.querySelector('dialog[open]:not(.ask-before)');return d&&[d.textContent,document.activeElement?.textContent];})()`); if (label) { await page.js(`[...document.querySelectorAll('dialog[open] button')].find(b=>b.textContent===${JSON.stringify(label)}).click()`); await page.pause(1200); } return {seen, saved: await page.js('window.__saved')}; };
  await test('With My Marks says which marks the copy will not have, and Return saves nothing', async () => {
    await answer(false); await open(newer); const first = await saveAs(null); page.ok(/cannot show the marks on page 2\. They are in neither copy/.test(first.seen?.[0] || ''), first.seen?.[0]); page.equal(first.seen[1], 'Close');
    await page.js(`document.querySelector('dialog[open]').close()`); page.equal((await saveAs('With My Marks…')).saved, 'r annotated.pdf');
    await open(plain); const known = await saveAs(null); page.ok(/You wrote on 2 pages/.test(known.seen[0]) && !/cannot show/.test(known.seen[0]), known.seen[0]); await page.js(`document.querySelector('dialog[open]').close()`);
  });
  await test('the original PDF is saved only after a question when its marks cannot be shown', async () => {
    for (const [file, says] of [[only, /cannot show the marks on page 2\. They are not in the copy\. \[Cancel\]/], [whole, /cannot show the marks that were on it before\. They are not in the copy\. \[Cancel\]/]]) {
      await answer(false); await open(file); page.equal((await saveAs(null)).saved, null, file); page.ok(says.test((await asked())[0] || ''), file + ' ' + await asked()); await answer(true); page.equal((await saveAs(null)).saved, 'r.pdf');
    }
  });
  await test('a paste into a Markdown file names the marks before it, and Cancel pastes nothing', async () => {
    for (const [file, says] of [[newer, /cannot show are not in the PDF: page 2 of r\.pdf\./], [only, /cannot show are not in the PDF: page 2 of r\.pdf\./], [whole, /cannot show are not in the PDF: r\.pdf\./]]) {
      await answer(false); await open(file); await copy(); await empty(slashes(path.join(dir, path.basename(file, '.nm') + '.md'))); await paste();
      page.equal([(await asked()).length, await page.saved()], [1, 'Start'], file); page.ok(says.test((await asked())[0]) && /\[Cancel\]$/.test((await asked())[0]), '' + await asked());
      await answer(true); await paste(); page.ok(/r\.pdf\]\((?:\w+\.)?assets\//.test(await page.saved()), await page.saved());   // in the folder beside the file once it is saved
    }
    await answer(false); await open(plain); await copy(); await empty(slashes(path.join(dir, 'p.md'))); await paste(); page.ok(!/cannot show/.test((await asked()).join()), '' + await asked());
  });
  await test('a paste into another Notepad takes the marks along, in its file too, without a question', async () => {
    for (const file of [newer, only, whole]) {
      await answer(false); await open(file); await copy(); await empty(null); await paste(); page.equal(await asked(), [], 'no question'); page.ok(/r\.pdf\]\(assets\//.test(await page.saved()), await page.saved());
      target = path.join(dir, 'Pasted-' + path.basename(file)); await page.js(`NoteMindDocumentSync.save({...doc,text:currentText()},true).then(()=>true)`);
      const held = await ink.inkEntries(target); page.equal(held.length, 1, 'one database');
      const at = path.join(dir, 'rows.sqlite'); await fs.writeFile(at, held[0][1]); const {DatabaseSync} = require('node:sqlite'), db = new DatabaseSync(at, {readOnly: true});
      try { page.equal(db.prepare('SELECT p.page,s.format FROM strokes s JOIN pages p ON p.id=s.page_id ORDER BY p.page,s.order_index').all().map(row => [row.page, row.format]), file === newer ? [[1, 1], [2, 1], [2, 9]] : file === only ? [[2, 1], [2, 9]] : [[1, 1]], file); } finally { db.close(); await fs.rm(at); }
    }
  });
});
