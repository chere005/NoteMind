const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {setup}=require('./helpers/sidebar-page.cjs'),{listing}=require('../src/main/project-folder.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const source=name=>fs.readFile(path.join(__dirname,'../src/renderer',name),'utf8');
// Restore To of Recently Deleted through the real handler; `to` is what the person types into the dialog.
const restoreTo=async(h,to)=>{const [item]=await h.store.deleted();h.answer.file=to;return h.ipc('notes-restore-deleted',item.id,true);};

test('Restore To with a name typed without its ending gives a file NoteMind lists and opens',async t=>{
 const h=await setup(t),note=await h.note('Lecture.nm','words');await h.close(note.path);await h.run('trash-entry',note.path);
 const restored=await restoreTo(h,path.join(h.notes,'Lecture old'));
 assert.equal(restored,path.join(h.notes,'Lecture old.nm'));assert.deepEqual(await fs.readdir(h.notes),['Lecture old.nm']);
 assert.deepEqual((await listing(h.notes)).entries.map(entry=>entry.name),['Lecture old.nm']);
 assert.equal((await h.open(restored)).text,'words');await h.close(restored);
 // A dot in the name is not an ending, and a name that is taken with the ending is refused like any other.
 await h.run('trash-entry',restored);assert.equal(await restoreTo(h,path.join(h.notes,'Lecture 2.1')),path.join(h.notes,'Lecture 2.1.nm'));
 await h.run('trash-entry',path.join(h.notes,'Lecture 2.1.nm'));await h.close((await h.note('Taken.nm','other')).path);
 await assert.rejects(restoreTo(h,path.join(h.notes,'Taken')),/never overwrites/);assert.equal(await h.text(path.join(h.notes,'Taken.nm')),'other');
 assert.equal(await restoreTo(h,path.join(h.notes,'Typed.NM')),path.join(h.notes,'Typed.NM'));
 // A .nm is no text file, whatever is typed; one text file may become another kind.
 await h.run('trash-entry',path.join(h.notes,'Typed.NM'));assert.equal(path.basename(await restoreTo(h,path.join(h.notes,'Typed.md'))),'Typed.md.NM');
 const list=path.join(h.notes,'List.txt');await fs.writeFile(list,'one\ntwo\n');await h.run('trash-entry',list);
 assert.equal(await restoreTo(h,path.join(h.notes,'List.md')),path.join(h.notes,'List.md'));
});

test('Restore To leaves the name of a folder as typed',async t=>{
 const h=await setup(t),folder=path.join(h.notes,'Vol. 2');await h.close((await h.note(path.join(folder,'Inside.nm'),'inside')).path);
 await h.run('trash-entry',folder);
 assert.equal(await restoreTo(h,path.join(h.notes,'Volume two')),path.join(h.notes,'Volume two'));
 assert.equal(await h.text(path.join(h.notes,'Volume two','Inside.nm')),'inside');
});

test('a Markdown file restored into another folder takes its pictures along',async t=>{
 const places={'the same folder under another name':['Trip old.md','Trip.assets'],'another folder':[path.join('Kept','Trip.md'),path.join('Kept','Trip.assets')],'another folder under another name':[path.join('Kept','Journey.md'),path.join('Kept','Trip.assets')],'its own place':['Trip.md','Trip.assets']};
 for(const [where,[to,pictures]] of Object.entries(places)){
  const h=await setup(t),file=path.join(h.notes,'Trip.md');await fs.mkdir(path.join(h.notes,'Trip.assets'));
  await fs.writeFile(path.join(h.notes,'Trip.assets','p.png'),Buffer.from(PNG,'base64'));await fs.writeFile(file,'# Trip\n\n![P](Trip.assets/p.png)\n');
  await h.store.register(await h.open(file));await h.run('trash-entry',file);
  const restored=await restoreTo(h,path.join(h.notes,to)),doc=await h.open(restored);
  assert.equal(restored,path.join(h.notes,to),where);
  assert.equal(Object.values(doc.assets).filter(Boolean).length,1,where+': the picture shows');
  assert.ok(await h.exists(path.join(h.notes,pictures,'p.png')),where);
  assert.equal(await h.exists(file),to==='Trip.md',where+': nothing is left at the old name');
  assert.ok(await h.exists(path.join(h.notes,'Trip.assets','p.png')),where+': the old folder keeps its pictures');
  assert.deepEqual(await h.store.deleted(),[],where);
 }
});

test('a Markdown file restored into another folder where another picture has the name of its own shows its own, and replaces nothing',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),kept=path.join(h.notes,'Kept');await fs.mkdir(path.join(h.notes,'Trip.assets'));await fs.mkdir(path.join(kept,'Trip.assets'),{recursive:true});
 await fs.writeFile(path.join(h.notes,'Trip.assets','p.png'),Buffer.from(PNG,'base64'));await fs.writeFile(path.join(kept,'Trip.assets','p.png'),'another picture');
 await fs.writeFile(file,'# Trip\n\n![P](Trip.assets/p.png)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);
 const untouched=async()=>{
  assert.deepEqual(await fs.readdir(path.join(kept,'Trip.assets')),['p.png']);assert.equal(await fs.readFile(path.join(kept,'Trip.assets','p.png'),'utf8'),'another picture');
  assert.ok(await h.exists(path.join(h.notes,'Trip.assets','p.png')));
 };
 const own=async()=>{const to=await restoreTo(h,path.join(kept,'Trip.md'));await untouched();assert.equal(await fs.readFile(to,'utf8'),'# Trip\n\n![P](Trip%202.assets/p.png)\n');assert.deepEqual(await fs.readFile(path.join(kept,'Trip 2.assets','p.png')),Buffer.from(PNG,'base64'));assert.deepEqual(await h.store.deleted(),[]);return to;};
 const to=await own();assert.equal(await h.exists(file),false);
 // Also while another file has the old name.
 await fs.unlink(to);await fs.rm(path.join(kept,'Trip 2.assets'),{recursive:true});await fs.writeFile(file,'# Trip\n\n![P](Trip.assets/p.png)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);await fs.writeFile(file,'# A new trip\n');await own();
 assert.equal(await fs.readFile(file,'utf8'),'# A new trip\n');
});

test('a Markdown file restored into another folder gets copies of its pictures while a newer file has its old name',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),assets=path.join(h.notes,'Trip.assets'),text='# Trip\n\n![P](Trip.assets/p.png)\n\n<img src="Trip.assets/wide one.png" width="80">\n\n![Gone](Trip.assets/gone.png)\n';
 await fs.mkdir(assets);for(const name of ['p.png','wide one.png','other.png'])await fs.writeFile(path.join(assets,name),Buffer.from(PNG,'base64'));
 await fs.writeFile(file,text);await h.store.register(await h.open(file));await h.run('trash-entry',file);
 await fs.writeFile(file,'# A new trip\n\n![O](Trip.assets/other.png)\n');
 const restored=await restoreTo(h,path.join(h.notes,'Kept','Trip old.md')),doc=await h.open(restored);
 assert.equal(await fs.readFile(restored,'utf8'),text);assert.equal(Object.values(doc.assets).filter(Boolean).length,1,'the picture shows');
 assert.deepEqual((await fs.readdir(path.join(h.notes,'Kept','Trip.assets'))).sort(),['p.png','wide one.png']);
 assert.equal((await fs.readdir(assets)).length,3,'the newer file keeps its own');assert.match(await fs.readFile(file,'utf8'),/A new trip/);
});

test('a Markdown file whose pictures stayed under an earlier name takes them along too',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Journey.md');await fs.mkdir(path.join(h.notes,'Trip.assets'));await fs.writeFile(path.join(h.notes,'Trip.assets','p.png'),Buffer.from(PNG,'base64'));
 await fs.writeFile(file,'# Journey\n\n![P](Trip.assets/p.png)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);
 const restored=await restoreTo(h,path.join(h.notes,'Kept','Journey.md'));
 assert.equal(Object.values((await h.open(restored)).assets).filter(Boolean).length,1);assert.equal(await h.exists(file),false);
});

test('a Markdown file whose restore into another folder fails halfway leaves nothing there and stays in Recently Deleted',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),assets=path.join(h.notes,'Trip.assets');await fs.mkdir(assets);for(const name of ['a.png','b.png'])await fs.writeFile(path.join(assets,name),Buffer.from(PNG,'base64'));
 await fs.writeFile(file,'# Trip\n\n![A](Trip.assets/a.png)\n\n![B](Trip.assets/b.png)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);
 const {copyFile}=fs;t.after(()=>{fs.copyFile=copyFile;});let refused=0;
 fs.copyFile=async(from,to,...rest)=>{if(path.basename(to)!=='b.png')return copyFile(from,to,...rest);refused++;throw Object.assign(Error('no space left'),{code:'ENOSPC'});};
 await assert.rejects(restoreTo(h,path.join(h.notes,'Kept','Trip.md')),/no space left/);fs.copyFile=copyFile;
 assert.equal(refused,1);assert.deepEqual(await fs.readdir(path.join(h.notes,'Kept')),[]);assert.equal((await h.store.deleted()).length,1);assert.deepEqual((await fs.readdir(assets)).sort(),['a.png','b.png']);
 assert.equal(Object.values((await h.open(await restoreTo(h,path.join(h.notes,'Kept','Trip.md')))).assets).filter(Boolean).length,2);
});

test('Restore To of a Markdown file takes no picture away from another file that shows it',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),other=path.join(h.notes,'Summary.md'),assets=path.join(h.notes,'Trip.assets'),shown=async file=>Object.values((await h.open(file)).assets).filter(Boolean).length;
 await fs.mkdir(assets);await fs.writeFile(path.join(assets,'p.png'),Buffer.from(PNG,'base64'));
 for(const [to,title] of [[file,'Trip'],[other,'Summary']]){await fs.writeFile(to,'# '+title+'\n\n![P](Trip.assets/p.png)\n');await h.store.register(await h.open(to));}
 await h.run('trash-entry',file);
 const restored=await restoreTo(h,path.join(h.notes,'Kept','Trip.md'));
 assert.equal(await shown(restored),1);assert.equal(await shown(other),1,'the other file still shows it');assert.equal(await h.exists(file),false);
});

test('Restore To of the older of two deleted Markdown files with one name leaves the newer one its pictures',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),assets=path.join(h.notes,'Trip.assets'),shown=async file=>Object.values((await h.open(file)).assets).filter(Boolean).length;await fs.mkdir(assets);
 for(const name of ['old','new']){
  await fs.writeFile(path.join(assets,name+'.png'),Buffer.from(PNG,'base64'));await fs.writeFile(file,'# '+name+'\n\n![P](Trip.assets/'+name+'.png)\n');
  await h.store.register(await h.open(file));await h.run('trash-entry',file);
 }
 const texts=async()=>Promise.all((await h.store.deleted()).map(async item=>[item.id,await fs.readFile(item.saved||path.join(h.store.root,'deleted',item.id),'utf8')])),older=(await texts()).find(([,text])=>/# old/.test(text))[0];
 h.answer.file=path.join(h.notes,'Kept','Trip.md');const restored=await h.ipc('notes-restore-deleted',older,true);
 assert.equal(await shown(restored),1);assert.deepEqual(await fs.readdir(path.join(h.notes,'Kept','Trip.assets')),['old.png'],'only the pictures it shows');
 const [[newer]]=await texts();await h.ipc('notes-restore-deleted',newer,false);
 assert.match(await fs.readFile(file,'utf8'),/# new/);assert.equal(await shown(file),1);
});

test('a Markdown file that names one picture in two ways is restored into another folder with it',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md');await fs.mkdir(path.join(h.notes,'Trip.assets'));await fs.writeFile(path.join(h.notes,'Trip.assets','p.png'),Buffer.from(PNG,'base64'));
 await fs.writeFile(file,'# Trip\n\n![P](Trip.assets/p.png)\n\n![P](trip.ASSETS/P.png)\n\n![P](./Trip.assets/p.png?raw=1)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);
 const restored=await restoreTo(h,path.join(h.notes,'Kept','Trip.md'));
 assert.ok(await h.exists(restored));assert.deepEqual(await fs.readdir(path.join(h.notes,'Kept','Trip.assets')),['p.png']);
});

test('a Markdown file with drawings of an older NoteMind keeps their ink when it is restored into another folder',async t=>{
 const h=await setup(t),file=path.join(h.notes,'Trip.md'),assets=path.join(h.notes,'Trip.assets'),{legacyCompanion}=require('../src/archive/markdown-files.cjs');await fs.mkdir(path.join(assets,'more'),{recursive:true});
 const files={'notemind.json':'{"sourceName":"Trip.md","meta":{}}','sketch.svg':'<svg xmlns="http://www.w3.org/2000/svg"/>','sketch.svg.json':'{"strokes":[1]}',[path.join('more','x.txt')]:'x'};
 for(const [name,data] of Object.entries(files))await fs.writeFile(path.join(assets,name),data);
 await fs.writeFile(file,'# Trip\n\n![Drawing](Trip.assets/sketch.svg)\n');await h.store.register(await h.open(file));await h.run('trash-entry',file);
 const restored=await restoreTo(h,path.join(h.notes,'Kept','Trip.md'));
 for(const [name,data] of Object.entries(files))for(const at of [assets,path.join(h.notes,'Kept','Trip.assets')])assert.equal(await fs.readFile(path.join(at,name),'utf8'),data,name);
 assert.equal(await legacyCompanion(restored),true,'NoteMind can still convert it with its drawing');
});

// The real restore() of the Recently Deleted window and the real tab listener of renderer.js, over a list of tabs.
async function window(h,tabs){
 const renderer=await source('renderer.js'),library=await source('notes-library.js'),handlers={},line=start=>renderer.split('\n').find(text=>text.startsWith(start));
 class CustomEvent{constructor(type,options){this.type=type;this.detail=options?.detail;}}
 const page={notemind:{platform:process.platform},addEventListener:(name,run)=>{handlers[name]=run;},dispatchEvent:event=>handlers[event.type]?.(event)};
 const context=vm.createContext({window:page,tabs,closedTabs:[],updateTitle(){},CustomEvent,Event:CustomEvent,N:{openRecord:async()=>{}},refresh:async()=>{},$:()=>({}),remove(){},
  api:{restoreDeleted:(id,choose)=>h.ipc('notes-restore-deleted',id,choose),filesPresence:files=>h.ipc('notes-files-presence',files)}});
 const start=library.indexOf('  // Whether no file has this name now.'),from=start<0?library.indexOf('  async function restore(item,choose){'):start;
 vm.runInContext([line('function notePathKey'),line('function belongsTo'),line("window.addEventListener('notemind-path-renamed'"),library.slice(from,library.indexOf('  async function perform(')),'globalThis.restore=restore;'].join('\n'),context);
 return context;
}

test('Restore To leaves the open tab of a newer note that has the old name on its own file',async t=>{
 const h=await setup(t),old=await h.note('Meeting.nm','the OLD meeting');await h.close(old.path);await h.run('trash-entry',old.path);
 const tab={doc:await h.note('Meeting.nm','the NEW meeting'),dirty:false},page=await window(h,[tab]),[item]=await h.store.deleted();
 h.answer.file=path.join(h.notes,'Meeting old.nm');await page.restore(item,true);
 assert.equal(tab.doc.path,path.join(h.notes,'Meeting.nm'));
 // The person types on: autosave and Save go into the note the tab shows.
 let typed={...tab.doc,text:'the NEW meeting and one more line'};typed=await h.save(typed,false,true);await h.save(typed,false,false);
 await h.close(typed.path);assert.equal(await h.text(path.join(h.notes,'Meeting.nm')),'the NEW meeting and one more line');
 assert.equal(await h.text(path.join(h.notes,'Meeting old.nm')),'the OLD meeting');
});

test('Restore To under another name still takes the tab along while the old name is free',async t=>{
 const h=await setup(t),old=await h.note('Meeting.nm','the meeting');await h.close(old.path);await h.run('trash-entry',old.path);
 const tab={doc:{...old},dirty:false},page=await window(h,[tab]),[item]=await h.store.deleted();
 h.answer.file=path.join(h.notes,'Meeting kept.nm');await page.restore(item,true);
 assert.equal(tab.doc.path,path.join(h.notes,'Meeting kept.nm'));
});

test('Restore To with only other capitals still changes the name in the tab',{skip:process.platform!=='win32'&&'two names elsewhere'},async t=>{
 const h=await setup(t),old=await h.note('Meeting.nm','the meeting');await h.close(old.path);await h.run('trash-entry',old.path);
 const tab={doc:{...old},dirty:false},page=await window(h,[tab]),[item]=await h.store.deleted();
 h.answer.file=path.join(h.notes,'MEETING.nm');await page.restore(item,true);
 assert.equal(tab.doc.path,path.join(h.notes,'MEETING.nm'));
});

test('a file the Recycle Bin refuses leaves no copy behind that Recently Deleted would never show',async t=>{
 const h=await setup(t),note=await h.note('Stuck.nm','words');await h.close(note.path);const work=h.shell.trashItem,kept=path.join(h.store.root,'deleted');
 h.shell.trashItem=async()=>{throw Error('Failed to move item to trash');};
 for(let i=0;i<3;i++)await assert.rejects(h.run('trash-entry',note.path),/trash/);
 assert.deepEqual(await fs.readdir(kept),[]);assert.deepEqual(await h.store.deleted(),[]);assert.equal(await h.text(note.path),'words');
 h.shell.trashItem=work;await h.run('trash-entry',note.path);
 const [item]=await h.store.deleted();assert.deepEqual(await fs.readdir(kept),[item.id]);
});
