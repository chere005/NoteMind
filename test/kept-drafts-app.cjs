// An unsaved Notepad closed with Keep Draft stays in the sidebar, where a click opens it again. Before, its row went with its tab and only search or
// All Notepads could find it, unless it was pinned. Run: electron test/hidden-runner.cjs kept-drafts-app
const fs = require('node:fs'), path = require('node:path'), {dialog} = require('electron');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';
const SAVE = 0, KEEP = 1, DELETE = 2;
let choice = KEEP, saveTo = null;
const box = dialog.showMessageBox;
dialog.showMessageBox = async (...args) => args.at(-1)?.buttons?.includes('Keep Draft') ? {response: choice} : box(...args);
dialog.showSaveDialog = async () => ({canceled: !saveTo, filePath: saveTo});

require('./helpers/editor-page.cjs')('kept-drafts-app', async (page, test) => {
  const {js} = page, dir = path.join(page.report.root, 'saved'); fs.mkdirSync(dir, {recursive: true});
  const until = async (what, ready) => { for (let n = 0; n < 1200; n++) { if (await ready()) return; await page.pause(50); } throw Error('Timed out waiting for ' + what + '; the sidebar has ' + JSON.stringify(await rows())); };
  // The names of the drafts in the sidebar, top to bottom, and of the files.
  const rows = () => js(`[...document.querySelectorAll('#sidebarTree .tree-row[data-note-id]:not([data-path])')].map(row=>row.querySelector('.title').textContent)`);
  const files = () => js(`[...document.querySelectorAll('#sidebarTree .tree-row[data-path]')].map(row=>row.dataset.path.split(/[\\\\/]/).pop())`);
  const titles = () => js(`tabs.filter(tab=>!tab.placeholder).map(tab=>tab.doc.title||'')`);
  const write = async (text, assets = {}, title = null) => {
    const id = await js(`(()=>{addTab({path:null,text:${JSON.stringify(text)},assets:${JSON.stringify(assets)},meta:{},...(${JSON.stringify(title)}?{title:${JSON.stringify(title)},manualTitle:true}:{})});return NoteMindNotes.flush().then(()=>doc.id);})()`);
    await page.pause(450); return id;
  };
  // Closes the open tab with the answer given, as its Close button does, and notes every draft the sidebar showed from then on.
  const close = async (id, answer) => {
    choice = answer;
    await js(`(()=>{const tab=tabs.find(tab=>tab.doc.id===${JSON.stringify(id)});if(!tab)throw Error('no such tab');window.__shown=new Set();window.__watch?.disconnect();
      window.__watch=new MutationObserver(()=>{if(!tabs.includes(tab))for(const row of document.querySelectorAll('#sidebarTree .tree-row[data-note-id]:not([data-path])'))window.__shown.add(row.dataset.noteId);});
      window.__watch.observe(document.getElementById('sidebarTree'),{childList:true});return requestCloseTab(tab);})()`);
    await page.pause(700);
  };
  const shown = id => js(`window.__shown.has(${JSON.stringify(id)})`);
  const clickRow = async title => {
    const at = await js(`(()=>{const row=[...document.querySelectorAll('#sidebarTree .tree-row[data-note-id]')].find(row=>row.querySelector('.title').textContent===${JSON.stringify(title)});row.scrollIntoView({block:'nearest'});const b=row.getBoundingClientRect();return{x:Math.round(b.left+60),y:Math.round(b.top+b.height/2)};})()`);
    await page.click(at); await until('the draft ' + title, () => js(`doc.title===${JSON.stringify(title)}&&!activeTab.placeholder`));
  };
  const action = (title, label) => js(`(()=>{const record=NoteMindLibrary.records.find(r=>!r.path&&r.title===${JSON.stringify(title)});return Promise.resolve(NoteMindSidebar.draftActions(record).find(item=>item?.label===${JSON.stringify(label)}).run()).then(()=>0);})()`);
  const restart = async () => {
    const loaded = new Promise(resolve => page.contents.once('did-finish-load', resolve)); await js('NoteMindNotes.flush().then(()=>0)'); page.contents.reload(); await loaded;
    await until('the restarted window', () => js('!!window.NoteMindNotes?.ready')); await js('window.confirm=()=>true;void 0'); await page.pause(900);
  };
  const clear = async () => {
    await js(`(async()=>{for(const tab of tabs.filter(tab=>!tab.placeholder))await closeTab(tab,{confirmed:true});for(const r of await NoteMindNotes.api.list({}))if(!r.path)await NoteMindNotes.api.purgeDraft(r.id);await NoteMindLibrary.refresh();})()`);
    await page.pause(450);
  };
  await js('window.confirm=()=>true;void 0');
  const each = (title, body) => test(title, async () => { await clear(); page.equal(await rows(), [], 'before the case'); await body(); });

  await each('a draft closed with Keep Draft keeps its row, and a click opens it with its text', async () => {
    const id = await write('Shopping\n\nmilk and bread'); page.equal(await rows(), ['Shopping']);
    await close(id, KEEP); page.equal(await titles(), []); page.equal(await rows(), ['Shopping']);
    page.equal(await js(`document.getElementById('note-count').textContent`), '1', 'count');
    await clickRow('Shopping'); page.ok((await page.saved()).includes('milk and bread'), 'the text is not back'); page.equal(await js('doc.id'), id); page.equal(await rows(), ['Shopping']);
    page.ok(await js(`document.querySelector('#sidebarTree [data-note-id]').classList.contains('open')`), 'the open draft is not marked');
    await clear(); page.equal(await rows(), []);
  });
  await each('what is typed just before closing is kept, under the name the note has then', async () => {
    await page.fresh(); await page.type('Quick'); const id = await js('doc.id||NoteMindNotes.flush().then(()=>doc.id)');
    await close(id, KEEP); await until('its row', async () => (await rows()).join() === 'Quick'); await clickRow('Quick'); page.equal(await page.saved(), 'Quick');
  });
  await each('an empty draft gets no row once closed, but one with a name, a tag or a picture does', async () => {
    const empty = await write(''); page.equal(await rows(), ['Untitled'], 'open'); await close(empty, KEEP); page.equal(await rows(), []); page.ok(await js(`!!document.querySelector('#sidebarTree .sidebar-empty')`), 'the empty sidebar does not say so');
    await close(await write('', {}, 'Named'), KEEP); await close(await write('![Shot](img/a.png)', {'img/a.png': PNG}, 'Picture'), KEEP);
    const tagged = await write(''); await js(`NoteMindNotes.api.meta(${JSON.stringify(tagged)},{tags:['work']}).then(()=>{doc.meta={...doc.meta,tags:['work']};return NoteMindNotes.flush();})`); await close(tagged, KEEP);
    page.equal((await rows()).sort(), ['Named', 'Picture', 'Untitled']);
  });
  await each('Delete Permanently and Save As in the closing question leave no draft row, not even for a moment', async () => {
    const other = await write('Other draft'); await close(other, KEEP);
    const gone = await write('Not wanted'); await close(gone, DELETE); page.equal(await rows(), ['Other draft']); page.equal(await shown(gone), false, 'the deleted draft was shown');
    saveTo = path.join(dir, 'Letter.nm'); const saved = await write('Letter to somebody'); await close(saved, SAVE); await until('the file', async () => (await files()).includes('Letter.nm'));
    page.equal(await rows(), ['Other draft']); page.equal(await shown(saved), false, 'the saved draft was shown');
  });
  await each('a draft saved over a file that was listed already is not listed beside it, until it is opened again', async () => {
    saveTo = path.join(dir, 'Report.nm'); await close(await write('First report'), SAVE); await until('the file', async () => (await files()).includes('Report.nm'));
    const id = await write('Second report'); await close(id, SAVE); await until('the new text', () => js(`NoteMindNotes.api.list({}).then(list=>list.some(r=>r.path&&r.title==='Second report'))`));
    await js('NoteMindLibrary.refresh().then(()=>0)'); page.equal(await rows(), []); page.equal(await shown(id), false, 'the saved draft was shown'); page.equal((await files()).filter(name => name === 'Report.nm').length, 1);
    page.ok(await js(`NoteMindNotes.api.list({}).then(list=>list.some(r=>r.id===${JSON.stringify(id)}))`), 'All Notepads no longer finds the draft');
    await js(`NoteMindNotes.openRecord({id:${JSON.stringify(id)}}).then(()=>NoteMindNotes.flush())`); await page.pause(450); await close(id, KEEP); page.equal(await rows(), ['Second report']);
  });
  await each('the row of a closed draft has the working menu of an open one', async () => {
    for (const name of ['Alpha', 'Beta', 'Gamma']) await close(await write(name + '\n\nbody'), KEEP);
    page.equal(await rows(), ['Gamma', 'Beta', 'Alpha']);
    await action('Beta', 'Delete Draft…'); page.equal(await rows(), ['Gamma', 'Alpha'], 'after Delete Draft');
    await js(`NoteMindNotes.api.deleted().then(items=>NoteMindNotes.api.restoreDeleted(items.find(item=>item.name==='Beta').id)).then(()=>0)`); await until('the restored draft', async () => (await rows()).includes('Beta'));
    saveTo = path.join(dir, 'Alpha.nm'); await action('Alpha', 'Save As…'); await until('the file', async () => (await files()).includes('Alpha.nm')); page.equal((await rows()).sort(), ['Beta', 'Gamma'], 'after Save As');
    await js(`NoteMindNotes.api.meta(NoteMindLibrary.records.find(r=>r.title==='Beta').id,{pinned:true}).then(()=>NoteMindLibrary.refresh()).then(()=>0)`); page.equal(await rows(), ['Beta', 'Gamma'], 'pinned, once and first');
    page.equal(await js(`document.querySelector('#sidebarTree .library-section')?.textContent`), 'Pinned');
  });
  await each('looking at closed drafts one after another uses one tab, as it does for files', async () => {
    for (const name of ['Alpha', 'Beta', 'Gamma']) await close(await write(name + '\n\nbody'), KEEP);
    for (const name of ['Alpha', 'Beta', 'Gamma']) { await clickRow(name); await page.pause(500); }
    page.equal(await titles(), ['Gamma']); page.equal((await rows()).sort(), ['Alpha', 'Beta', 'Gamma']);
    await js('switchMode(true);rich.focus();void 0'); await page.caret('body'); await page.type('x'); await clickRow('Beta'); await page.pause(500); page.equal((await titles()).sort(), ['Beta', 'Gamma'], 'an edited one stays open');
    await clickRow('Gamma'); page.ok((await page.saved()).includes('bodyx'), 'the edit is gone');
  });
  await each('a pinned draft saved over a listed file has no row beside it either', async () => {
    saveTo = path.join(dir, 'Pinned.nm'); await close(await write('First words'), SAVE); await until('the file', async () => (await files()).includes('Pinned.nm'));
    const id = await write('Second words'); await js(`NoteMindNotes.api.meta(${JSON.stringify(id)},{pinned:true}).then(()=>{doc.meta={...doc.meta,pinned:true};return NoteMindNotes.flush();})`); await close(id, SAVE);
    await js('NoteMindLibrary.refresh().then(()=>0)'); await page.pause(300); page.equal(await rows(), []); page.equal(await shown(id), false, 'the saved draft was shown');
    await js(`Promise.all(NoteMindLibrary.records.filter(r=>r.meta?.pinned).map(r=>NoteMindNotes.api.meta(r.id,{pinned:false}))).then(()=>0)`);
  });
  await each('a Markdown file taken in as a Notepad is a note of its own, also while the file is open', async () => {
    const file = path.join(dir, 'Notes.md'); fs.writeFileSync(file, 'Body of the file\n'); await js(`window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:${JSON.stringify(file)}}));void 0`); await until('the file', () => js(`activeTab?.doc?.path?.endsWith('Notes.md')??false`));
    const fileId = await js('doc.id'); let asked = 0; dialog.showOpenDialog = async () => { asked++; return {canceled: false, filePaths: [file]}; }; await js(`NoteMindNotes.command('importMarkdown');void 0`);   // as the menu sends it
    await until('the copy', () => js(`!doc.path&&!activeTab.placeholder&&currentText().includes('Body of the file')`)); page.equal(asked, 1, 'file dialogs');
    const id = await js('doc.id'); page.ok(id && id !== fileId, 'the copy has the id of the file'); await js('switchMode(true);rich.focus();void 0'); await page.caret('Body'); await page.type('x'); await close(id, KEEP); page.equal(await rows(), ['Bodyx of the file'], 'its row');
    await js(`activateTab(tabs.find(tab=>tab.doc.path?.endsWith('Notes.md')));switchMode(true);rich.focus();void 0`); await page.caret('file'); await page.type('y'); await page.pause(1500);
    await clickRow((await rows())[0]); page.equal(await page.saved(), 'Bodyx of the file'); page.equal(fs.readFileSync(file, 'utf8').trim(), 'Body of the filey');
  });
  await each('edits kept as a separate Notepad when their file is replaced stay separate', async () => {
    const file = path.join(dir, 'Plan.md'); fs.writeFileSync(file, 'Plan\n'); await js(`window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:${JSON.stringify(file)}}));void 0`); await until('the file', () => js(`activeTab?.doc?.path?.endsWith('Plan.md')??false`));
    saveTo = file; await write('New plan'); const message = await js(`(async()=>{const old=tabs.find(tab=>tab.doc.path?.endsWith('Plan.md')),mine=activeTab;let asked='';window.confirm=text=>{if(/separate unsaved/.test(text)){asked=text;return false;}return true;};old.doc.text='Old plan with edits';old.dirty=true;old.editVersion=(old.editVersion||0)+1;
      await NoteMindNotes.saveTab(mine,true);window.confirm=()=>true;window.__old=old;return asked;})()`); page.ok(/separate unsaved/.test(message), 'the question was not asked');
    page.ok(await js(`window.__old.doc.id!==activeTab.doc.id&&!window.__old.doc.path`), 'both have one id'); await close(await js('window.__old.doc.id'), KEEP); page.equal(await rows(), ['Old plan with edits']);
    await js('switchMode(true);rich.focus();void 0'); await page.caret('New'); await page.type('x'); await page.pause(1500); await clickRow('Old plan with edits'); page.equal(await page.saved(), 'Old plan with edits'); page.equal(fs.readFileSync(file, 'utf8').trim(), 'Newx plan');
  });
  await each('an unsaved Notepad with an attached file is saved as Markdown with it, and not as text, which would lose it', async () => {
    const id = await write('See [Report](assets/Report.pdf)', {'assets/Report.pdf': Buffer.from('%PDF-1.4\n%%EOF').toString('base64')});
    const pdf = '%PDF-1.4\n%%EOF', trySave = () => js(`NoteMindNotes.saveTab(activeTab,true).then(()=>'',error=>error.message)`); saveTo = path.join(dir, 'Lost.txt'); const error = await trySave(); page.ok(/Save as \.nm to keep attachments/.test(error), 'it was saved: ' + error); page.ok(!fs.existsSync(saveTo), 'the file was written');
    await close(id, KEEP); await clickRow((await rows())[0]); page.ok(await js(`Object.keys(doc.assets).some(name=>name.endsWith('.pdf'))`), 'the attachment is gone');
    saveTo = path.join(dir, 'Lost.md'); page.equal(await trySave(), ''); const link = /\]\((Lost\.assets\/[^)]+\.pdf)\)/.exec(fs.readFileSync(saveTo, 'utf8')); page.ok(link, 'the link'); page.equal(fs.readFileSync(path.join(dir, decodeURIComponent(link[1])), 'utf8'), pdf);
  });
  await each('closed drafts and their order are still there after a restart', async () => {
    for (const name of ['One', 'Two', 'Three']) await close(await write(name + '\n\nbody'), KEEP);
    page.equal(await rows(), ['Three', 'Two', 'One']);
    // One is dragged above Three.
    await js(`(()=>{const row=title=>[...document.querySelectorAll('#sidebarTree .tree-row[data-note-id]')].find(row=>row.querySelector('.title').textContent===title),source=row('One'),target=row('Three'),b=target.getBoundingClientRect(),data=new DataTransfer();
      const fire=(node,type)=>node.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:data,clientX:b.left+20,clientY:b.top+2}));fire(source,'dragstart');fire(target,'dragover');fire(target,'drop');fire(source,'dragend');})()`);
    await page.pause(300); page.equal(await rows(), ['One', 'Three', 'Two'], 'dragged');
    await restart();   // a new window starts with a blank tab of its own, on top
    await js(`Promise.all(tabs.filter(tab=>!tab.placeholder&&!tab.doc.text.trim()).map(tab=>closeTab(tab,{confirmed:true}))).then(()=>0)`); await page.pause(500); page.equal(await rows(), ['One', 'Three', 'Two'], 'restarted');
    await clickRow('Two'); page.ok((await page.saved()).includes('body'), 'the text is not back'); page.equal(await rows(), ['One', 'Three', 'Two'], 'one of them open'); await close(await js('doc.id'), KEEP); page.equal(await rows(), ['One', 'Three', 'Two'], 'and closed');
    await js(`NoteMindSidebar.menuItems().find(item=>item.label==='Sort Notepads').submenu.find(item=>item.label==='Title').run()`); await page.pause(500); page.equal(await rows(), ['One', 'Three', 'Two'], 'by title');
    await js(`NoteMindSidebar.menuItems().find(item=>item.label==='Sort Notepads').submenu.find(item=>item.label==='Manual').run()`);
  });
});
