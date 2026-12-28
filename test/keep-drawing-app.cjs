// Strokes that are only on an open drawing sheet are in the note, and in the export, before a Word or PDF file is made of it.
// Run: electron test/hidden-runner.cjs keep-drawing-app
const {dialog, ipcMain} = require('electron'), path = require('node:path'), fs = require('node:fs'), {createHash} = require('node:crypto');
const graphics = require('../src/shared/graphics-pane.js'), format = require('../src/archive/notepad-format.cjs'), zip = require('../src/archive/zip.cjs');
const IMAGE = 'assets/sketch.svg', svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 220" width="400" height="220"><path d="M45 35L135 70" stroke="#d32f2f" stroke-width="3" fill="none"/></svg>';
const stroke = {colorHex: '#d32f2f', width: 8, points: [{x: .1125, y: .1591}, {x: .3375, y: .3182}]};
require('./helpers/editor-page.cjs')('keep-drawing-app', async (page, test) => {
  const {js, pause, contents} = page, dir = page.report.root, cdp = contents.debugger; cdp.attach('1.3');
  const until = async (what, read) => { for (let n = 0; n < 600; n++) { const value = await read(); if (value) return value; await pause(50); } throw Error('timed out: ' + what); };
  const surface = '#pane [data-tablet=surface]', asked = [];
  let target; dialog.showSaveDialog = async () => ({canceled: false, filePath: target}); dialog.showMessageBox = async (...args) => { asked.push(args.at(-1)); return {response: 0}; };
  const drag = async (from, to) => { const box = await js(`(()=>{const r=document.querySelector('${surface}').getBoundingClientRect();return{x:r.left,y:r.top,w:r.width,h:r.height};})()`), at = ([x, y]) => ({x: box.x + box.w * x, y: box.y + box.h * y}), send = (type, point, buttons) => cdp.sendCommand('Input.dispatchMouseEvent', {type, ...point, pointerType: 'mouse', button: buttons || type === 'mouseReleased' ? 'left' : 'none', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, force: .6});
    await send('mouseMoved', at(from), 0); await send('mousePressed', at(from), 1); for (let n = 1; n <= 5; n++) { await send('mouseMoved', at([from[0] + (to[0] - from[0]) * n / 5, from[1] + (to[1] - from[1]) * n / 5]), 1); await pause(20); } await send('mouseReleased', at(to), 0); };
  const strokes = () => js(`(async()=>{const name=rich.querySelector('.graphics-pane img').dataset.asset+'.json',data=doc.assets[name];return typeof data==='string'?NoteMindGraphics.decodeBase64(data).strokes.length:NoteMindDocumentSync.withAssetBytes(doc.assets,name,{},bytes=>NoteMindGraphics.decode(bytes).strokes.length);})()`);
  const word = async name => { target = path.join(dir, name); await js(`window.dispatchEvent(new CustomEvent('notemind-command',{detail:'exportWord'}));void 0`); await until('the options', () => js(`!!document.querySelector('.shell-dialog [data-go]')`)); await js(`document.querySelector('.shell-dialog [data-go]').click()`); await until('the Word file', () => fs.existsSync(target)); await pause(300); const files = zip.unpack(fs.readFileSync(target)); return Object.keys(files).filter(entry => entry.startsWith('word/media/')).map(entry => createHash('sha256').update(files[entry]).digest('hex')).join(); };
  const file = path.join(dir, 'Sketch.nm').replace(/\\/g, '/');
  fs.writeFileSync(file, format.encode({id: 'sketch', text: 'Before\n\n![Sketch](' + IMAGE + ')\n\nAfter', assets: {[IMAGE]: Buffer.from(svg).toString('base64'), [IMAGE + '.json']: graphics.encodeBase64({name: 'Sketch', aspect: 400 / 220, backdrop: null, strokes: [stroke]})}, meta: {graphicsPanes: {[IMAGE]: {version: 1, inkOnly: true}}}}));
  await js(`(async()=>{await addTab(await window.notemind.openPath(${JSON.stringify(file)}));switchMode(true);rich.focus();})()`); await pause(500);
  await test('L15: a stroke made just before the export is in the Word file', async () => {
    const without = await word('Before.docx'); page.ok(without, 'a picture'); page.equal(await strokes(), 1);
    await js(`document.querySelector('#rich .graphics-pane [data-edit-graphics]').click()`); await until('the sheet', () => js(`!document.getElementById('pane').hidden&&document.querySelector('${surface}')?.getBoundingClientRect().width>0&&document.querySelector('#pane [role=tab][aria-selected=true] .name')?.textContent==='Sketch'`)); await pause(600);
    await drag([.25, .45], [.7, .6]); const now = await word('After.docx');
    page.equal(await strokes(), 2, 'the strokes in the note'); page.ok(now && now !== without, 'the picture in the Word file has the new stroke');
    page.equal(await word('Again.docx'), now, 'nothing was still on its way');
  });
  await test('L14: pasted strokes say that the picture behind them stayed behind', async () => {
    const ink = {name: 'Copied', aspect: 1, backdrop: null, strokes: [stroke]}; ipcMain.removeHandler('read-drawing-clipboard'); ipcMain.handle('read-drawing-clipboard', () => ({ink, backdropLeft: true}));
    await js(`document.querySelector('${surface}').focus()`); await js(`document.querySelector('${surface}').dispatchEvent(new KeyboardEvent('keydown',{key:'v',code:'KeyV',ctrlKey:!/Mac/.test(navigator.platform),metaKey:/Mac/.test(navigator.platform),bubbles:true,cancelable:true}))`);
    await until('the message', () => js(`/picture behind them stays/.test(document.body.innerText)`));
  });
  await test('L2: a drawing added to a Markdown file is a picture there and says so', async () => {
    const md = path.join(dir, 'plain.md').replace(/\\/g, '/'); await js(`addTab({path:${JSON.stringify(md)},text:'Start',assets:{},meta:{}});switchMode(true);rich.focus();void 0`); await pause(200);
    await js(`window.dispatchEvent(new CustomEvent('tablet-insert',{detail:{name:'assets/new.png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',sheet:null,sidecar:${JSON.stringify(graphics.encodeBase64({name: 'New', aspect: 1, backdrop: null, strokes: [stroke]}))}}}));void 0`); await pause(600);
    page.equal(await js('Object.keys(doc.assets).filter(name=>name.endsWith(".json"))'), [], 'no strokes a save would drop'); page.ok(await js('Object.keys(doc.assets).length'), 'the picture'); page.ok(/strokes stay on the drawing sheet/.test(await js('document.body.innerText')), 'said');
  });
});
