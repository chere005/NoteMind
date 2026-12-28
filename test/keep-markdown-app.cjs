// A Markdown file that cannot hold what is in its tab says so for as long as that is so, and its pictures belong to whoever changed them last.
// Run: electron test/hidden-runner.cjs keep-markdown-app
const path = require('node:path'), fs = require('node:fs'), graphics = require('../src/shared/graphics-pane.js');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
const strokes = graphics.encodeBase64({name: 'New', aspect: 1, backdrop: null, strokes: [{colorHex: '#d32f2f', width: 8, points: [{x: .1, y: .1}, {x: .3, y: .3}]}]});
require('./helpers/editor-page.cjs')('keep-markdown-app', async (page, test) => {
  const {js, pause} = page, dir = page.report.root, at = (...names) => path.join(dir, ...names).replace(/\\/g, '/');
  const read = name => fs.readFileSync(at(name), 'utf8'), flush = () => js('NoteMindNotes.flush().then(()=>null,error=>String(error))');
  const open = async file => { await js(`(async()=>{await addTab(await window.notemind.openPath(${JSON.stringify(file)}));switchMode(true);rich.focus();})()`); await pause(400); };
  const type = text => js(`(()=>{const p=[...rich.querySelectorAll('p')].at(-1),s=getSelection();rich.focus();s.selectAllChildren(p);s.collapseToEnd();document.execCommand('insertText',false,${JSON.stringify(text)});})()`);
  const notice = () => js(`(()=>{const box=document.getElementById('heldBackNotice');return box&&box.getBoundingClientRect().height>10?box.textContent:null;})()`);
  await test('a pasted size does not stop the file; strokes do, and that stays in view until the file is saved', async () => {
    fs.writeFileSync(at('Held.md'), 'Start\n\nEnd\n'); await open(at('Held.md'));
    await js(`NoteMindNotes.insertAssetFor(NoteMindNotes.captureInsertion(),'assets/new.png',${JSON.stringify(PNG.toString('base64'))},null,null,null,null,false,undefined,200)`);
    page.ok(await js('Object.values(doc.meta.imageWidths||{}).length'), 'the picture has a size'); await type(' one'); await flush();
    page.ok(/ one/.test(read('Held.md')) && /\]\(Held\.assets\//.test(read('Held.md')), 'saved: ' + read('Held.md') + await js(`JSON.stringify([$('status').textContent,activeTab.saveError,activeTab.heldBack,activeTab.dirty,doc.path,doc.text,doc.meta,Object.keys(doc.assets)])`)); page.equal(await notice(), null);
    await js(`(()=>{const name=Object.keys(doc.assets).find(name=>name.endsWith('.png'));Object.defineProperty(doc.assets,name+'.json',{value:${JSON.stringify(strokes)},enumerable:true,writable:true,configurable:true});window.held=name;})()`);
    const before = read('Held.md'); await type(' two'); await flush(); page.equal(read('Held.md'), before, 'nothing is written');
    page.ok(/latest changes are not in the file.*Not saved: "Held\.md" cannot keep everything/.test(await notice()), 'notice: ' + await notice());
    await js(`window.heldTab=activeTab;newTab?.()||document.getElementById('new')?.click();void 0`).catch(() => {}); await pause(300);
    if (await js('activeTab!==heldTab')) { page.equal(await notice(), null, 'not on another tab'); await js('activateTab(heldTab)'); await pause(200); page.ok(await notice(), 'there again'); }
    page.ok(/"Held\.md" does not have your latest changes/.test(await js(`(async()=>{const promises=[];window.dispatchEvent(new CustomEvent('camera-flush',{detail:{promises,requireDurable:true}}));try{await Promise.all(promises);return '';}catch(error){return String(error);}})()`)), 'closing the window says it');
    await js('delete doc.assets[held+".json"];void 0'); await type(' three'); await flush(); page.ok(/ three/.test(read('Held.md')), 'saved again'); page.equal(await notice(), null);
  });
  await test('a picture changed or deleted in another program is left so by the next autosave', async () => {
    fs.mkdirSync(at('pics')); for (const name of ['a.png', 'b.png']) fs.writeFileSync(at('pics', name), PNG); fs.writeFileSync(at('Pics.md'), '![a](pics/a.png) ![b](pics/b.png)\n\nEnd\n'); await open(at('Pics.md'));
    const other = Buffer.concat([PNG, Buffer.from('other')]); fs.writeFileSync(at('pics', 'a.png'), other); fs.rmSync(at('pics', 'b.png')); await type(' more'); await flush();
    page.equal(read('Pics.md'), '![a](pics/a.png) ![b](pics/b.png)\n\nEnd more\n'); page.ok(fs.readFileSync(at('pics', 'a.png')).equals(other), 'the new bytes'); page.ok(!fs.existsSync(at('pics', 'b.png')) && !fs.existsSync(at('Pics.assets')), 'nothing put back');
  });
});
