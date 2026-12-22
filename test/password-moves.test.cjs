'use strict';
// What a project's file taking another name with its password leaves behind elsewhere: pictures other notes show from it, its library
// records when the move is finished late, a draft that still has the old path, and text from a crash in another window's folder.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const seal=require('../src/archive/nm-seal.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),working=require('../src/archive/nm-working.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs');
const {createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const set={password:'pw',confirm:'pw'},change={action:'change',current:'pw',password:'next',confirm:'next'},remove={action:'remove',current:'pw'};
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',OTHER='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
const holds=(dir,needle)=>everyFile(dir).filter(file=>[Buffer.from(needle),Buffer.from(needle,'utf16le')].some(bytes=>fs.readFileSync(file).includes(bytes))||file.includes(needle));
const journals=h=>fs.readdirSync(path.join(h.home,'workspaces')).filter(name=>name.startsWith('moving-'));

async function setup(t,options){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-moves-'))),folder=path.join(dir,'Documents'),home=path.join(dir,'data');await fsp.mkdir(folder);await fsp.mkdir(home);
 const timers={setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir};
 nmFiles.configure({sessions:{workRoot:path.join(home,'open'),...timers}});
 const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces'),undefined,options),store=new NotesStore(path.join(home,'notes-library'),path.join(home,'note-recovery'));
 const h={dir,folder,home,service,store,timers,answers:[],errors:[]};
 h.protect=createProtect({
  ask:async(info,submit)=>{for(;;){const values=h.answers.shift();if(!values)return null;try{const result=await submit(values);if(!result.error)return result.value;h.errors.push(result.error);}catch(error){h.errors.push(error.message);}}},
  nmFiles:{sessions:nmFiles.sessions,projectSessions:nmFiles.projectSessions,recoverer:()=>({beforeOpen:async()=>{}})},notesStore:store,
  moved:(from,to)=>service.moved(from,to),relocate:(...args)=>service.relocate(...args),workFolders:()=>service.workFolders(),userData:()=>home,
 });
 service.onMoved((from,to,{late}={})=>store.rename(from,to,{late}));
 store.placed=doc=>{const at=doc.path&&nmproject.parseNotePath(doc.path);return at?{...doc,path:nmproject.notePath(h.protect.where(at.file),at.id)}:doc;};
 h.answer=async(file,answer)=>{h.answers=[answer];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);return done?.file||file;};
 t.after(async()=>{t.mock.restoreAll();await nmFiles.projectSessions().closeAll().catch(()=>{});await nmFiles.sessions().closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});});
 return h;
}
// A project called `name` with one note that shows a picture, and that note as a window has it: its picture still in the file.
async function project(h,name,picture=PNG){
 const {file}=await h.service.create(path.join(h.folder,name)),session=await nmFiles.projectSessions().open(file),id=await session.createNote({name:'Note'});
 await (await session.openNote(id)).applyDocument({id,text:'![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture}});await nmFiles.projectSessions().closeAll();
 return {file,id,listed:await listed(file,id)};
}
async function listed(file,id){
 const {archive,catalog}=await nmproject.readContainer(file);
 try{const prefix='notes/'+id+'/',entry=archive.entries.find(entry=>entry.name.startsWith(prefix)&&entry.name.endsWith('p.png'));assert.ok(entry&&catalog.notes.has(id));
  return await lazyAssets.describe({file,prefix,archive,name:'assets/p.png',entryName:entry.name.slice(prefix.length)});}
 finally{await archive.close();}
}
const bytesOf=async asset=>(await lazyAssets.readAll(asset)).toString('base64');
// What reaches the library of a window's draft: the bytes of each picture that can be read (document-asset-sessions.cjs restoreReadable).
async function sent(doc){
 const assets={};for(const [name,value] of Object.entries(doc.assets))assets[name]=typeof value==='string'?value:await bytesOf(value).catch(()=>value);
 return {...doc,assets};
}

test('a picture from a project is read, saved and kept in a draft after its password is set and removed',async t=>{
 const h=await setup(t),{file,id,listed:picture}=await project(h,'Foo'),other=path.join(h.folder,'Other.nm'),draft={id:randomUUID(),path:null,text:'words\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture},dirty:true};
 await h.store.draft(await sent(draft));let at=file;
 for(const [answer,name] of [[set,'Protected Project.nmpr'],[remove,'Foo.nmpr'],[set,'Protected Project.nmpr']]){
  at=await h.answer(at,answer);assert.equal(path.basename(at),name);
  assert.equal(await bytesOf(picture),PNG,'read after '+(answer.action||'set'));
  await h.store.draft(await sent({...draft,text:'more words\n\n![p](assets/p.png)'}));
  const kept=await h.store.loadDraft(draft.id);assert.deepEqual(Object.keys(kept.assets),['assets/p.png']);assert.equal(kept.unloadedAssets,undefined);
  const saved=await nmFiles.sessions().save({id:randomUUID(),text:'![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture}},other,{pack:true});assert.ok(saved.revision);
  assert.equal((await nmdoc.read(other)).text,'![p](assets/p.png)');await nmFiles.sessions().closeAll();await fsp.rm(other);
  // The project's own note, typed into while the change ran: its picture is still listed at the old path.
  const session=await nmFiles.projectSessions().open(at);await (await session.openNote(id)).applyDocument({id,text:'typed '+name+'\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture}});await nmFiles.projectSessions().closeAll();
 }
});
test('the neutral name used by one project after another does not mix up their pictures',async t=>{
 const h=await setup(t),foo=await project(h,'Foo'),bar=await project(h,'Bar',OTHER);
 let at=await h.answer(foo.file,set);assert.equal(path.basename(at),'Protected Project.nmpr');const fooThere=await listed(at,foo.id);at=await h.answer(at,remove);
 let second=await h.answer(bar.file,set);assert.equal(path.basename(second),'Protected Project.nmpr');const barThere=await listed(second,bar.id);
 for(const [asset,bytes] of [[foo.listed,PNG],[fooThere,PNG],[bar.listed,OTHER],[barThere,OTHER]])assert.equal(await bytesOf(asset),bytes);
 second=await h.answer(second,remove);assert.equal(path.basename(second),'Bar.nmpr');
 for(const [asset,bytes] of [[foo.listed,PNG],[fooThere,PNG],[bar.listed,OTHER],[barThere,OTHER]])assert.equal(await bytesOf(asset),bytes);
});
test('a draft keeps a picture its last copy holds when the file it came from is gone',async t=>{
 const h=await setup(t),{file,listed:picture}=await project(h,'Foo'),doc={id:randomUUID(),path:null,text:'one\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture},dirty:true};
 await h.store.draft(await sent(doc));await fsp.rm(file);await assert.rejects(bytesOf(picture));
 for(const text of ['two','three']){
  await h.store.draft(await sent({...doc,text:text+'\n\n![p](assets/p.png)'}));const kept=await h.store.loadDraft(doc.id);
  assert.match(kept.text,new RegExp('^'+text));assert.deepEqual(Object.keys(kept.assets),['assets/p.png']);assert.equal(kept.unloadedAssets,undefined);
 }
 // A picture no copy holds is still left out, and the draft says so.
 const never={...doc,id:randomUUID()};await h.store.draft(await sent(never));const kept=await h.store.loadDraft(never.id);
 assert.match(kept.text,/^one/);assert.deepEqual(Object.keys(kept.assets||{}),[]);assert.deepEqual(kept.unloadedAssets,['assets/p.png']);
});

function busyRegistry(t,registry){
 let busy=true;for(const method of ['move','retire']){const original=registry[method];t.mock.method(registry,method,(...args)=>busy?Promise.reject(Error('The project registry is busy. Try again.')):original.apply(registry,args));}
 return ()=>{busy=false;};
}
// A pinned library entry with two saved versions, for the note at `file`.
async function used(h,file,id){
 const doc={id,path:nmproject.notePath(file,id),text:'one',meta:{pinned:true},assets:{}};
 const {id:record}=await h.store.register(doc,{meta:doc.meta});for(const text of ['two','three'])await h.store.version({...doc,id:record,text},'Saved');
 return record;
}
const entry=async(h,record)=>{const found=(await h.store.readIndex()).records[record];return found&&{at:nmproject.parseNotePath(found.path)?.file,pinned:found.meta.pinned,versions:(found.versions||[]).length};};
test('a move finished late keeps the version history and pins made since',async t=>{
 const h=await setup(t,{retryMs:300}),{file,id}=await project(h,'Foo'),hiddenAt=await h.answer(file,set),free=busyRegistry(t,h.service.registry);
 const back=await h.answer(hiddenAt,remove);assert.equal(back,file);assert.equal(journals(h).length,1,'to be finished later');
 const record=await used(h,file,id),before=await entry(h,record);assert.equal(before.versions,2);
 free();for(let n=0;n<100&&journals(h).length;n++)await new Promise(done=>setTimeout(done,50));assert.deepEqual(journals(h),[]);
 assert.deepEqual(await entry(h,record),before);
 // The same when NoteMind was closed before that: the next start finishes it.
 const pid=require('node:child_process').spawnSync(process.execPath,['-e','']).pid;
 await fsp.writeFile(path.join(h.home,'workspaces','moving-'+randomUUID()+'.json'),JSON.stringify({from:hiddenAt,to:file,pid}));
 await h.service.recover();assert.deepEqual(journals(h),[]);assert.deepEqual(await entry(h,record),before);
});
test('a move finished after a crash brings the records along, in place of one left from another file',async t=>{
 const h=await setup(t),{file,id}=await project(h,'Foo'),record=await used(h,file,id),to=path.join(h.folder,'Moved.nmpr'),stale='stale-1',unrelated='stale-2';
 await h.store.transaction(index=>{for(const [name,note] of [[stale,id],[unrelated,'another']])index.records[name]={id:name,path:nmproject.notePath(to,note),title:'Old',text:'old',meta:{tags:[]},created:'2020-01-01T00:00:00.000Z',modified:'2020-01-01T00:00:00.000Z',attachments:[]};});
 await fsp.rename(file,to);await h.store.rename(file,to,{late:true});
 assert.deepEqual(await entry(h,record),{at:to,pinned:true,versions:2});assert.equal(await entry(h,stale),undefined);assert.ok(await entry(h,unrelated));
});

for(const waits of [false,true])test('a draft with the path from before a password was set leaves no text or name'+(waits?', also when it waited for the library':''),async t=>{
 const h=await setup(t),{file,id}=await project(h,'Zyzzyva-marker'),doc={id,path:nmproject.notePath(file,id),text:'quetzal words',meta:{},assets:{},dirty:true};
 await h.store.register(doc);let late;
 // It waits in the library's queue from before the file has its new name until after.
 if(waits){const move=h.service.registry.move;t.mock.method(h.service.registry,'move',async(...args)=>{late=h.store.draft(doc);await late;return move.apply(h.service.registry,args);});}
 const at=await h.answer(file,set);assert.notEqual(at,file);
 if(!waits)late=h.store.draft(h.store.placed(doc));
 assert.equal((await late).sealed,true);await nmFiles.projectSessions().closeAll();
 for(const needle of ['quetzal','Zyzzyva-marker'])assert.deepEqual(holds(h.home,needle),[]);
});
test('a draft from the window is placed before it reaches the library',()=>{
 const ipc=fs.readFileSync(require.resolve('../src/main/notes-ipc.cjs'),'utf8'),main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8');
 assert.equal((ipc.match(/store\.draft\(/g)||[]).length,(ipc.match(/store\.draft\(await place\(doc\)\)/g)||[]).length);
 assert.match(main,/notesStore\.placed=doc=>placedNow\(doc\)/);
});

// Another window: sessions of their own, in the folder of that window. `crash` leaves its working copy behind as a process that died does.
async function crash(session,sessions){
 session.clearTimers?.();session.closed=true;sessions.forget?.(session);
 await fsp.writeFile(path.join(session.folder,'working.lock'),JSON.stringify({pid:999999,host:os.hostname(),token:'gone'}));
}
for(const [action,answer] of Object.entries({set,change,remove}))for(const kind of ['Notepad','project'])test(action+' of a '+kind+': refused while text from a crash waits in another window\'s folder',async t=>{
 const h=await setup(t);await h.service.create(path.join(h.folder,'Elsewhere'));const known=await h.service.registry.byFile(path.join(h.folder,'Elsewhere.nmpr'));
 const work=path.join(h.home,'workspaces',known.id,'open'),id=randomUUID();let file,note,sessions,session;
 if(kind==='Notepad'){file=path.join(h.folder,'Single.nm');await nmdoc.write({id,text:'body',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});}
 else ({file,id:note}=await project(h,'Single'));
 if(action!=='set')file=await h.answer(file,set);
 if(kind==='Notepad'){
  sessions=new NmSessions({workRoot:work,...h.timers});await sessions.save({id,text:'typed before the crash',meta:{},assets:{}},file);session=sessions.get(file);
 }else{
  sessions=new ProjectSessions({workRoot:work,...h.timers});session=await sessions.open(file);
  await (await session.openNote(note)).applyDocument({id:note,text:'typed before the crash',meta:{},assets:{}});
 }
 const folder=session.folder;await crash(session,sessions);seal.uncover(folder);
 const salt=await seal.sealedId(file),before=fs.readFileSync(file);
 h.answers=[answer];const done=await h.protect.manage(file);
 assert.equal(done?.action??null,null);assert.match(h.errors.join(),/has unsaved changes in another NoteMind window that did not close normally\. .*Nothing was changed\./);
 assert.equal(await seal.sealedId(file),salt);assert.ok(before.equals(fs.readFileSync(file)));assert.equal(seal.coverOf(folder),null,'the key was only borrowed');
 // Once that is settled, the password can change.
 await fsp.rm(folder,{recursive:true});h.errors=[];await h.answer(file,answer);
});
