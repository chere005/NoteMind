'use strict';
// Unsaved text whose file was renamed, moved or deleted, whose tab could not be shown at a start, or that something else is about to be written over.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {NotesStore}=require('../src/main/notes-store.cjs'),{library}=require('./library-fixes-main.cjs');
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',INK=Buffer.from(JSON.stringify({strokes:[{points:[[1,2,.5],[3,4,.6]],color:'#123456',width:2}]})).toString('base64');
async function folder(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'nm-keep-drafts-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.mkdir(path.join(root,'Notes'));
 const windows=[path.join(root,'recovery'),path.join(root,'other')],start=(n=0)=>{const store=new NotesStore(path.join(root,'library'),windows[n]);store.recoveryFolders=async()=>[...windows,path.join(root,'library','index.json','note-recovery')];return store;};
 return {root,start,recovery:windows[0],other:windows[1],at:name=>path.join(root,'Notes',name)};
}
const drafts=async store=>Object.values((await store.readIndex()).records).filter(record=>!record.path&&!record.deleted&&!record.savedOver),bytesOf=async(store,value)=>(await store.assetBytes(value)).toString('base64');
// The file as it was, and a tab with more in it that was closed: the draft is only in the recovery folder.
async function closed(store,file,{id,text='# Held\n\ntyped later\n\n![p](assets/p.png)',extra={}}={}){
 await fs.writeFile(file,'# Held\n');const doc=await store.register({...(id?{id}:{}),path:file,text:'# Held\n',meta:{},assets:{}});await store.version({...doc,assets:{},text:'# Held\n'},'Before save');
 const draft=await store.draft({...doc,text,assets:{'assets/p.png':PNG,'assets/p.png.json':INK},dirty:true,...extra});await store.session({tabs:[],active:null});return draft;
}

for(const [what,go] of [['deleted',file=>fs.rm(file)],['renamed',file=>fs.rename(file,file.replace('Held','Else'))]])
 test('the unsaved text of a closed tab is a draft of its own when its file was '+what,async t=>{
  const h=await folder(t),file=h.at('Held.md'),draft=await closed(h.start(),file);await go(file);
  let store=h.start();await store.pruneStale();
  const [record,...more]=await drafts(store);assert.ok(record,'it is listed');assert.equal(more.length,0);assert.equal(record.title,'Unsaved changes to "Held.md"');assert.equal(record.versions.length,1,'its history came along');
  store=h.start();await store.pruneStale();assert.equal((await drafts(store)).length,1,'once');
  const doc=await store.loadDraft(record.id);assert.equal(doc.path,null);assert.equal(doc.dirty,true);assert.equal(doc.title,'Unsaved changes to "Held.md"');assert.match(doc.text,/typed later/);assert.equal(record.id,draft.id);
  const [picture]=Object.keys(doc.assets).filter(name=>name.endsWith('.png'));assert.equal(await bytesOf(store,doc.assets[picture]),PNG);assert.equal(await bytesOf(store,doc.assets[picture+'.json']),INK);
  assert.match((await store.versionDoc(record.id,record.versions[0].id)).text,/# Held/);
  // The file comes back: it is a note of its own, beside the draft.
  await fs.writeFile(file,'# Held\n');const again=await store.register({path:file,text:'# Held\n',meta:{},assets:{}});assert.notEqual(again.id,record.id);assert.equal((await drafts(store)).length,1);
 });
test('a draft whose text its file has goes with the file, one a tab still has goes on with it, and a deleted note takes its draft along',async t=>{
 const h=await folder(t),store=h.start(),saved=h.at('Saved.md'),open=h.at('Open.md'),gone=h.at('Gone.md');
 await fs.writeFile(saved,'a');await store.draft({path:saved,text:'a',meta:{},assets:{},dirty:false});
 const tab=await closed(store,open),asked=await closed(store,gone);await store.session({tabs:[{id:tab.id,path:open}],active:tab.id});
 await fs.rm(saved);await fs.rm(open);await store.dropPaths([gone]);await fs.rm(gone);await store.pruneStale();
 assert.deepEqual(await drafts(store),[]);assert.deepEqual((await store.list()).map(record=>record.path),[open]);
 await assert.rejects(fs.stat(path.join(h.recovery,asked.id+'.wm')),{code:'ENOENT'},'deleting a project note is confirmed and final');
 await h.start().pruneStale();assert.deepEqual(await drafts(h.start()),[],'and it does not come back');
});
test('a recovery copy that cannot be read keeps its record',async t=>{
 const h=await folder(t),file=h.at('Held.md'),draft=await closed(h.start(),file);await fs.rm(file);await fs.writeFile(path.join(h.recovery,draft.id+'.wm'),'damaged');await fs.rm(path.join(h.recovery,draft.id+'.json'));
 const store=h.start();await store.pruneStale();assert.equal((await store.list()).some(record=>record.id===draft.id),true);assert.equal(await fs.readFile(path.join(h.recovery,draft.id+'.wm'),'utf8'),'damaged');
});
test('two windows each had unsaved text for the file that is gone: both are listed',async t=>{
 const h=await folder(t),file=h.at('Held.md'),draft=await closed(h.start(),file),second=h.start(1);
 await second.draft({...draft,recoveryId:undefined,text:'# Held\n\nonly there',assets:{},dirty:true});await second.session({tabs:[]});await fs.rm(file);
 const store=h.start();await store.pruneStale();const listed=await drafts(store);assert.equal(listed.length,2);
 const texts=await Promise.all(listed.map(async record=>(await store.loadDraft(record.id)).text));assert.ok(texts.some(text=>/typed later/.test(text)));assert.ok(texts.some(text=>/only there/.test(text)));
});

test('copies that earlier versions left without a record are listed again; what a file or a note has is not',async t=>{
 const h=await folder(t),store=h.start(),lost=await closed(store,h.at('Lost.md')),had=await closed(store,h.at('Had.md'),{text:'# Held\n\nin the file now'}),plain=await store.draft({path:null,text:'words alone',meta:{},assets:{},dirty:true}),twice=await store.draft({path:null,text:'in a note',meta:{},assets:{},dirty:true}),opened=await store.draft({path:null,text:'in a tab',meta:{},assets:{},dirty:true}),clean=await store.draft({path:h.at('Clean.md'),text:'was saved',meta:{},assets:{},dirty:false}),forGood=await store.draft({path:null,text:'deleted for good',meta:{},assets:{},dirty:true});
 await store.session({tabs:[{id:opened.id}]});await store.register({path:h.at('Note.md'),text:'in a note',meta:{},assets:{}});await fs.writeFile(h.at('Note.md'),'in a note');
 const file=path.join(h.root,'library','index.json'),index=JSON.parse(await fs.readFile(file,'utf8'));for(const {id} of [lost,had,plain,twice,opened,clean])delete index.records[id];index.records[forGood.id].deleted='permanent';await fs.writeFile(file,JSON.stringify(index));await fs.rm(h.at('Lost.md'));
 // Had.md: the words are in the file, and so are the picture and its strokes.
 const text=(await store.loadDraft(had.id)).text;await fs.writeFile(h.at('Had.md'),text);const files=(await fs.readdir(h.recovery)).sort(),again=h.start();await again.pruneStale();
 const listed=await drafts(again),ids=listed.map(record=>record.id);assert.ok(ids.includes(lost.id));assert.ok(ids.includes(plain.id));assert.ok(ids.includes(had.id),'its picture is in no file');assert.equal(ids.length,3,JSON.stringify(listed.map(record=>record.title)));
 assert.equal(listed.find(record=>record.id===lost.id).title,'Unsaved changes to "Lost.md"');assert.match((await again.loadDraft(lost.id)).text,/typed later/);assert.equal((await again.loadDraft(plain.id)).text,'words alone');
 assert.deepEqual((await fs.readdir(h.recovery)).sort(),files,'none is deleted');
 await h.start().pruneStale();assert.equal((await drafts(h.start())).length,3,'and none is listed twice');
});

test('a draft that is written over the unsaved text of a closed tab keeps that text in the history',async t=>{
 const h=await folder(t),file=h.at('Held.md'),draft=await closed(h.start(),file),store=h.start();
 // The file is read again, or another Notepad is saved over it: the document does not come from the draft.
 let next=await store.draft({id:draft.id,path:file,text:'from the file',meta:{},assets:{},dirty:false});
 const texts=async()=>Promise.all((await store.versions(draft.id)).map(async version=>(await store.versionDoc(draft.id,version.id)).text));
 assert.equal((await texts()).filter(text=>/typed later/.test(text)).length,1);const count=(await texts()).length;
 // Going on from what is there writes no version, now or in the next run.
 for(const text of ['more','more words'])next=await store.draft({...next,text,dirty:true});await h.start().draft({...await store.loadDraft(draft.id),text:'more words here',dirty:true});assert.equal((await texts()).length,count);
});

for(const compact of [false,true])test('tabs that could not be shown at a start'+(compact?' (as the window asks for them)':'')+' are offered at the next one, until they are shown, deleted or gone',async t=>{
 const h=await folder(t);let store=h.start();const file=h.at('Held.md'),held=await closed(store,file),free=await store.draft({path:null,text:'never saved',meta:{},assets:{},dirty:true}),shown=await store.draft({path:null,text:'shown',meta:{},assets:{},dirty:true}),gone=h.at('Gone.md');
 await store.session({tabs:[{id:held.id,path:file,visual:true,scroll:4},{id:free.id},{id:shown.id},{id:'nothing-left',path:gone}],active:held.id});
 store=h.start();assert.equal((await store.recover({compact})).tabs.length,4);const list=async()=>JSON.parse(await fs.readFile(path.join(h.recovery,'session.json'),'utf8')).tabs.map(tab=>tab.id);
 // The disk was full: the window has one tab, and writes its list as it always does.
 await store.session({tabs:[{id:shown.id}],active:shown.id});await store.session({tabs:[{id:shown.id}],active:shown.id});assert.deepEqual((await list()).sort(),[held.id,free.id,shown.id].sort());
 store=h.start();const found=(await store.recover({compact})).tabs,text=async id=>(compact?await store.loadDraft(found.find(tab=>tab.id===id).id):found.find(tab=>tab.id===id)).text;assert.match(await text(held.id),/typed later/);assert.equal(found.find(tab=>tab.id===held.id).scroll,4);assert.equal(await text(free.id),'never saved');
 // One is opened and closed, one is deleted: neither is waiting any more.
 await store.session({tabs:[{id:shown.id}]});await store.session({tabs:[{id:shown.id},{id:held.id,path:file}]});await store.deleteDraft(free.id);await store.session({tabs:[{id:shown.id}]});assert.deepEqual(await list(),[shown.id]);
 // All were shown and one was closed before the list was written for the first time.
 store=h.start();await store.recover({compact});await store.draft({...await store.loadDraft(shown.id),dirty:true});await store.session({tabs:[]});assert.deepEqual(await list(),[]);
});
test('a draft that two windows had open comes back twice, as the window asks for the tabs',async t=>{
 const h=await folder(t),first=h.start(),second=h.start(1),{id}=await first.draft({path:null,text:'Plan\n\nonly here',meta:{},assets:{},dirty:true});await first.session({tabs:[{id,scroll:3}],active:id});await second.draft({id,path:null,text:'Plan\n\nonly there',meta:{},assets:{},dirty:true});
 const store=h.start(),list=await store.recover({compact:true}),docs=await Promise.all(list.tabs.map(tab=>store.loadDraft(tab.id)));assert.deepEqual(docs.map(doc=>doc.text.trim()).sort(),['Plan\n\nonly here','Plan\n\nonly there']);
 const mine=docs.find(doc=>/only here/.test(doc.text));assert.equal(list.active,mine.id);assert.equal(mine.dirty,true);assert.equal(list.tabs.find(tab=>tab.id===mine.id).scroll,3);assert.ok(list.tabs.every(tab=>tab.recoveryPending));
});

test('Save As that writes no file leaves the library and the working copies as they were',{skip:process.platform==='win32'||process.getuid?.()===0},async t=>{
 const h=await library(t),nmdoc=require('../src/archive/nm-document.cjs'),locked=path.join(h.notes,'Locked');await fs.mkdir(locked);t.after(()=>fs.chmod(locked,0o755).catch(()=>{}));
 const free=await h.store.draft({path:null,text:'Words',meta:{},assets:{},dirty:true}),from=await h.note('From.nm','Saved words'),records=async()=>JSON.stringify((await h.store.readIndex()).records),before=await records();await fs.chmod(locked,0o555);
 for(const [doc,name] of [[free,'Free.nm'],[from,'Copy.nm']]){
  const file=h.dialog.picked=path.join(locked,name);await assert.rejects(h.save({...doc,text:doc.text+' and more'},true));
  assert.equal(await h.exists(file),false);assert.equal(Object.values((await h.store.readIndex()).records).some(record=>record.path===file),false,name+' is not listed');assert.equal(await records(),before);
  assert.equal(h.nmFiles.sessions().get(file),null);assert.equal((await nmdoc.scan(h.nmFiles.sessions().workRoot,{alive:()=>false})).some(entry=>entry.state?.source?.path===file),false,'nothing of it is offered at the next start');
 }
 assert.equal((await h.store.loadDraft(free.id)).text,'Words');await fs.chmod(locked,0o755);
 const saved=await h.save({...free,text:'Words and more'},true);assert.equal(saved.path,h.dialog.picked);assert.equal(await h.text(saved.path),'Words and more');
});

test('unsaved changes of a crash are asked about once in a start, and the window is told that they wait',async t=>{
 const h=await folder(t),{NmSessions}=require('../src/archive/nm-session.cjs'),{createRecovery}=require('../src/archive/nm-recovery.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),raw=require('node:fs'),file=h.at('Note.nm'),workRoot=path.join(h.root,'open');
 await nmdoc.write({id:randomUUID(),text:'older',assets:{},meta:{}},file,{workRoot:nmdoc.defaultWorkRoot()});
 const crash=async()=>{const sessions=new NmSessions({workRoot}),{session,doc}=await sessions.openDocument(file);await sessions.save({...doc,text:'newer'},file);session.clearTimers();session.closed=true;raw.rmSync(path.join(session.folder,require('../src/archive/nm-working.cjs').LOCK_NAME),{force:true});sessions.forget(session);};
 await crash();
 for(const first of ['startup','beforeOpen']){
  const run={asked:[],waiting:[]},answers=[],recovery=createRecovery({workRoot,alive:()=>false,onWaiting:(at,on)=>run.waiting.push([at,on]),dialog:{showMessageBox:async(...args)=>{const box=args.at(-1);run.asked.push(box.message);return {response:answers.length?answers.shift():box.buttons.indexOf('Later')};}}});
  await recovery[first](file);await recovery[first==='startup'?'beforeOpen':'startup'](file);
  assert.equal(run.asked.length,1,first+' first: '+run.asked.join(' | '));assert.deepEqual(run.waiting,[[file,true]]);assert.equal((await nmdoc.read(file)).text,'older');
  // The file is opened again later, or the person asks for them.
  await recovery.beforeOpen(file);assert.equal(run.asked.length,2);await recovery.beforeOpen(file,{again:true});assert.equal(run.asked.length,3);
  if(first==='beforeOpen'){answers.push(0);await recovery.beforeOpen(file,{again:true});assert.deepEqual(run.waiting.at(-1),[file,false]);assert.equal((await nmdoc.read(file)).text,'newer');}
 }
});
