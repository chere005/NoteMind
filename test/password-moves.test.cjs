'use strict';
// What a project's file taking another name with its password leaves behind elsewhere: pictures other notes show from it, its library
// records when the move is finished late or the library is held, a draft that still has the old path, and text from a crash in any window's folder.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const seal=require('../src/archive/nm-seal.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),working=require('../src/archive/nm-working.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs');
const {createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const zipDropped=file=>require('../src/archive/nm-zip.cjs').dropCached(file);
const set={password:'pw',confirm:'pw'},change={action:'change',current:'pw',password:'next',confirm:'next'},remove={action:'remove',current:'pw'};
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',OTHER='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
const holds=(dir,needle)=>everyFile(dir).filter(file=>[Buffer.from(needle),Buffer.from(needle,'utf16le')].some(bytes=>fs.readFileSync(file).includes(bytes))||file.includes(needle));
const journals=h=>fs.readdirSync(path.join(h.home,'workspaces')).filter(name=>name.startsWith('moving-'));

async function setup(t,options){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-moves-'))),folder=path.join(dir,'Documents'),home=path.join(dir,'data');await fsp.mkdir(folder);await fsp.mkdir(home);
 const timers={setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir};
 const asked=[];   // what the recovery dialogs said; `h.choice` is the button that is pressed
 nmFiles.configure({sessions:{workRoot:path.join(home,'open'),...timers},dialog:{showMessageBox:async(...args)=>{const box=args.at(-1);asked.push(box.message);const response=box.buttons.length===1?0:box.buttons.indexOf(h.choice);assert.ok(response>=0,box.buttons.join());await h.meanwhile?.();return {response};}}});
 const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces'),undefined,options),store=new NotesStore(path.join(home,'notes-library'),path.join(home,'note-recovery'));
 const h={dir,folder,home,service,store,timers,answers:[],errors:[],asked,choice:'Later'};
 h.protect=createProtect({
  ask:async(info,submit)=>{for(;;){const values=h.answers.shift();if(!values)return null;try{const result=await submit(values);if(!result.error)return result.value;h.errors.push(result.error);}catch(error){h.errors.push(error.message);}}},
  nmFiles:{sessions:nmFiles.sessions,projectSessions:nmFiles.projectSessions,recoverer:nmFiles.recoverer},notesStore:store,retryMs:200,
  moved:(from,to)=>service.moved(from,to),relocate:(...args)=>service.relocate(...args),workFolders:()=>service.workFolders(),userData:()=>home,
 });
 service.onMoved((from,to,{late}={})=>store.rename(from,to,{late}));
 store.leaving=()=>service.leaving();store.recoveryFolders=()=>service.recoveryFolders();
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
// Text typed in the window of the project Elsewhere, for a Notepad or a project called Single, when that window's process died.
async function crashed(h,kind,action){
 await h.service.create(path.join(h.folder,'Elsewhere'));const elsewhere=await h.service.registry.byFile(path.join(h.folder,'Elsewhere.nmpr'));
 const work=path.join(h.home,'workspaces',elsewhere.id,'open'),id=randomUUID();let file,note,sessions,session;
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
 const text=async at=>{if(kind==='Notepad')return (await nmdoc.read(at)).text;const open=await nmFiles.projectSessions().open(at),text=await (await open.openNote(note)).readText();await nmFiles.projectSessions().closeAll();return text;};
 return {file,folder,elsewhere,text,note};
}
for(const [action,answer] of Object.entries({set,change,remove}))for(const kind of ['Notepad','project'])test(action+' of a '+kind+': text from a crash in another window\'s folder is offered first',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,kind,action),salt=await seal.sealedId(file),before=fs.readFileSync(file);
 // That window can never be opened again.
 await fsp.rename(path.join(h.folder,'Elsewhere.nmpr'),path.join(h.folder,'Renamed.nmpr'));
 h.answers=[answer];const done=await h.protect.manage(file);
 assert.equal(done?.action??null,null);assert.match(h.errors.join(),/has unsaved changes from before NoteMind last closed\. Recover or discard them first\. Nothing was changed\./);
 assert.equal(h.asked.length,1);assert.match(h.asked[0],/unsaved changes to ".*"/);
 assert.equal(await seal.sealedId(file),salt);assert.ok(before.equals(fs.readFileSync(file)));assert.equal(seal.coverOf(folder),null,'the key was only borrowed');assert.ok(fs.existsSync(folder));
 h.errors=[];h.choice='Recover';const at=await h.answer(file,answer);
 assert.equal(fs.existsSync(folder),false);assert.equal(await text(at),'typed before the crash');
});
test('text from a crash is found without the project list: its project was taken off it, or the list is damaged',async t=>{
 const h=await setup(t),{file,folder,elsewhere,text}=await crashed(h,'Notepad','change');
 await h.service.registry.put(elsewhere,true);assert.ok(!await h.service.registry.byFile(elsewhere.file));
 h.choice='Discard Changes';h.answers=[change];await h.protect.manage(file);assert.deepEqual(h.errors,[]);assert.equal(h.asked.length,1);assert.equal(fs.existsSync(folder),false);assert.equal(await text(file),'body');
 await fsp.writeFile(path.join(h.home,'workspaces','index.json'),'');
 await h.answer(file,{action:'remove',current:'next'});assert.equal(await seal.sealedId(file),null);
});
test('text of a Notepad that is open in another window is left to that window',async t=>{
 const h=await setup(t),{file,folder}=await crashed(h,'Notepad','change'),lock=path.join(folder,'working.lock');
 const other=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore',windowsHide:true});t.after(()=>other.kill());
 const alive=()=>fsp.writeFile(lock,JSON.stringify({pid:other.pid,host:os.hostname(),token:'other',started:new Date().toISOString()})),dead=()=>fsp.writeFile(lock,JSON.stringify({pid:999999,host:os.hostname(),token:'gone'}));
 await alive();h.answers=[change];await h.protect.manage(file);
 assert.match(h.errors.join(),/"Single" has unsaved changes in another NoteMind window\. Save it there first\. Nothing was changed\./);assert.deepEqual(h.asked,[]);
 // The other window opened it again while this one asked: its text is not deleted.
 await dead();h.errors=[];h.choice='Discard Changes';h.meanwhile=alive;h.answers=[change];await h.protect.manage(file);
 assert.equal(h.asked.length,1);assert.match(h.errors.join(),/This document is open/);assert.ok(fs.existsSync(path.join(folder,'document.md')));
});
for(const [action,answer] of Object.entries({change,remove}))test(action+': text from a crash of a protected Notepad that was moved since goes into it',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad',action),copy=path.join(h.folder,'Copy.nm'),to=path.join(h.folder,'Sub','Moved.nm');
 // While the Notepad is where it was, a copy of it (with the same password) has nothing to do with that text.
 await fsp.copyFile(file,copy);await h.answer(copy,answer);assert.deepEqual(h.asked,[]);assert.ok(fs.existsSync(folder));
 await fsp.mkdir(path.dirname(to));await fsp.rename(file,to);h.choice='Recover';
 await h.answer(to,answer);assert.equal(h.asked.length,1);assert.equal(await text(to),'typed before the crash');assert.equal(fs.existsSync(folder),false);
});
test('text from a crash stays with its own Notepad when another one has the same password',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad','change'),diary=path.join(h.folder,'Diary.nm'),away=path.join(h.folder,'Away.nm');
 // As Duplicate and Save As make it: the same password, an id of its own.
 const bytes=await nmdoc.duplicateBytes(file);seal.coverLike(diary,file);await seal.fsp.writeFile(diary,bytes);assert.equal(await seal.sealedId(diary),await seal.sealedId(file));
 await fsp.rename(file,away);h.choice='Discard Changes';await h.answer(diary,change);assert.deepEqual(h.asked,[]);assert.equal(await text(diary),'body');assert.ok(fs.existsSync(folder));
 h.choice='Recover';await h.answer(away,change);assert.equal(h.asked.length,1);assert.equal(await text(away),'typed before the crash');
});
test('text from a crash follows its file also when another one with the same password took the old name',async t=>{
 const h=await setup(t),{file,text}=await crashed(h,'Notepad','change'),to=path.join(h.folder,'Moved.nm');h.choice='Recover';
 await fsp.rename(file,to);await nmdoc.write({id:randomUUID(),text:'other',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});
 assert.equal(await seal.sealedId(file),await seal.sealedId(to));seal.uncover(file);   // as after a restart
 await h.answer(to,change);assert.equal(h.asked.length,1);assert.equal(await text(to),'typed before the crash');assert.ok(await seal.unlock(file,'pw'));await seal.adopt(file);assert.equal(await text(file),'other');
});
test('text from a crash of a Notepad that was moved is offered before it gets a password',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad','set'),to=path.join(h.folder,'Moved.nm');h.choice='Recover';
 await fsp.rename(file,to);await h.answer(to,set);assert.equal(h.asked.length,1);assert.equal(await text(to),'typed before the crash');assert.equal(fs.existsSync(folder),false);
});
// The file changed since that crash: both texts are there.
async function changedSince(h,file){await nmFiles.sessions().save({id:randomUUID(),text:'saved since',meta:{},assets:{}},file,{pack:true});await nmFiles.sessions().closeAll();}
test('a password forgotten while the question waits costs no text',async t=>{
 const h=await setup(t),{file,folder}=await crashed(h,'Notepad','change');await changedSince(h,file);
 h.choice='Keep Both';h.meanwhile=()=>seal.forgetAll();h.answers=[change];await h.protect.manage(file);
 assert.match(h.errors.join(),/password of "Single\.nm" is needed again/);assert.ok(fs.existsSync(path.join(folder,'document.md')));assert.deepEqual(fs.readdirSync(h.folder).filter(name=>/recovered/.test(name)),[]);
});
test('a file made by Keep Both while a password is set is named, because it has none',async t=>{
 const h=await setup(t),{file}=await crashed(h,'Notepad','set');await changedSince(h,file);h.choice='Keep Both';
 h.answers=[set];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);assert.match(done.warning,/"Single \(recovered\)" has no password\./);
 assert.equal((await nmdoc.read(path.join(h.folder,'Single (recovered).nm'))).text,'typed before the crash');
});
test('a window is told to read its tabs again when text went into the file and the change then failed',async t=>{
 const h=await setup(t),{file,text}=await crashed(h,'Notepad','set');h.choice='Recover';
 t.mock.method(seal,'rewrite',async()=>{throw Object.assign(Error('EBUSY: resource busy or locked'),{code:'EBUSY'});});
 h.answers=[set];const done=await h.protect.manage(file);assert.match(h.errors.join(),/EBUSY/);assert.equal(done.action,null);assert.equal(done.recovered,true);assert.equal(await text(file),'typed before the crash');
 t.mock.restoreAll();h.errors=[];h.answers=[set];const again=await h.protect.manage(file);assert.equal(again.action,'set');assert.equal(again.recovered,undefined);
 assert.match(fs.readFileSync(require.resolve('../src/renderer/protect.js'),'utf8'),/if\(!tab\.dirty&&\(result\.action\|\|result\.file\|\|result\.recovered\)\)await notes\(\)\.reloadFromDisk/);
});
test('a password set in one window leaves no text in the recovery folder of another, and unsaved text there becomes a Notepad of its own',async t=>{
 const h=await setup(t),{elsewhere}=await crashed(h,'Notepad','set'),other=new NotesStore(path.join(h.home,'notes-library'),path.join(h.home,'workspaces',elsewhere.id,'note-recovery'));
 const files=[];for(const [name,dirty] of [['Clean',false],['Typed',true]]){
  const file=path.join(h.folder,name+'.nm'),id=randomUUID();await nmdoc.write({id,text:'quetzal',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});
  await other.draft({id,path:file,text:'quetzal',meta:{},assets:{},dirty});files.push(id);await h.answer(file,set);
 }
 assert.deepEqual(fs.readdirSync(other.recoveryRoot),[]);assert.equal((await h.store.list()).filter(note=>!note.path).length,0);   // their files have the text
 // The other window ended between writing the copy and the file beside it, which still says that all is saved.
 const file=path.join(h.folder,'Between.nm'),id=randomUUID(),doc={id,path:file,text:'quetzal',meta:{},assets:{}},beside=path.join(other.recoveryRoot,id+'.json');await nmdoc.write({id,text:'quetzal',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});
 await other.draft({...doc,dirty:false});const before=fs.readFileSync(beside);await other.draft({...doc,text:'typed',dirty:true});fs.writeFileSync(beside,before);
 h.answers=[set];assert.match((await h.protect.manage(file)).warning,/^"typed" was left from an earlier session and never saved\. It is an unsaved Notepad without a password\.$/);
 const [own,...more]=(await h.store.list()).filter(note=>!note.path);assert.equal(more.length,0);const kept=await h.store.loadDraft(own.id);assert.deepEqual([kept.text,kept.path,kept.dirty],['typed',null,true]);assert.deepEqual(fs.readdirSync(other.recoveryRoot),[]);
});
// A Notepad or a project's note at `path` that holds 'saved words', with unsaved text in this window's recovery folder only, as a crash leaves it.
async function unsaved(h,kind,text='saved words and typed ones'){
 let file,doc;
 if(kind==='note'){const made=await h.service.create(path.join(h.folder,'Project')),session=await nmFiles.projectSessions().open(made.file),id=await session.createNote({name:'Note'}),note=await session.openNote(id);file=made.file;await note.applyDocument({id,text:'saved words',meta:{},assets:{}});await nmFiles.projectSessions().closeAll();const again=await (await nmFiles.projectSessions().open(file)).openNote(id);doc={id,path:nmproject.notePath(file,id),meta:{},assets:{},revision:again.revision};await nmFiles.projectSessions().closeAll();}
 else{file=path.join(h.folder,'Note.nm');doc={id:randomUUID(),path:file,meta:{},assets:{}};doc.revision=(await nmdoc.write({...doc,text:'saved words'},file,{workRoot:path.join(h.dir,'w')}))?.revision;}
 await h.store.draft({...doc,text,dirty:true});return {file,doc};
}
const drafts=async store=>Promise.all((await store.list()).filter(note=>!note.path).map(async note=>(await store.loadDraft(note.id)).text));
test('unsaved text in this window\'s own recovery folder is not deleted when its file gets a password',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,doc}=await unsaved(h,kind,'typed before a crash');h.answers=[set];
  assert.match((await h.protect.manage(file)).warning,/^"typed before a crash" was left from an earlier session/);
  assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.equal((await h.store.record(doc.id)).sealed,true);assert.equal(fs.existsSync(path.join(h.store.recoveryRoot,doc.id+'.wm')),false);
  assert.equal((await h.store.record(doc.id)).versions,undefined);
 }
});
test('a copy that could not be removed at once makes one Notepad only',async t=>{
 const h=await setup(t),{file,doc}=await unsaved(h,'Notepad','typed before a crash'),rm=fsp.rm;let refused=0;
 t.mock.method(fsp,'rm',async(target,...rest)=>{if(String(target)===path.join(h.store.recoveryRoot,doc.id+'.wm')&&refused++<2)throw Object.assign(Error('held'),{code:'EBUSY'});return rm(target,...rest);});
 h.answers=[set];assert.match((await h.protect.manage(file)).warning,/was busy/);
 for(let n=0;n<50&&fs.existsSync(path.join(h.store.recoveryRoot,doc.id+'.wm'));n++)await new Promise(done=>setTimeout(done,100));
 assert.ok(refused>2);assert.deepEqual(await drafts(h.store),['typed before a crash']);
});
test('a file that gets its password elsewhere while it is open keeps what is typed, also through a crash',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,doc}=await unsaved(h,kind,'saved words'),session=()=>h.store.session({tabs:[{id:doc.id,path:doc.path,visual:true}],active:doc.id});await session();
  const outside=await seal.create('pw');await seal.rewrite(file,outside);seal.uncover(file);zipDropped(file);seal.forgetAll();
  for(const text of ['typed after the sync','typed after the sync, twice']){const kept=await h.store.draft({...doc,text,dirty:true});assert.notEqual(kept.sealed,true);}
  assert.equal((await h.store.record(doc.id)).text,'');
  // The next start: the file is locked, and what was typed is a Notepad of its own.
  const next=new NotesStore(h.store.root,h.store.recoveryRoot);next.recoveryFolders=h.store.recoveryFolders;
  const {tabs}=await next.recover();assert.deepEqual(tabs.map(tab=>[tab.text,!!tab.sealed,!!tab.dirty]),[['typed after the sync, twice',false,true],[undefined,true,false]]);
  assert.deepEqual((await next.recover()).tabs.map(tab=>!!tab.sealed),[true]);assert.deepEqual(await drafts(next),['typed after the sync, twice']);
 }
});
test('what is typed into a file that is only locked is never written in the clear',async t=>{
 const h=await setup(t),{file,doc}=await unsaved(h,'Notepad','saved words');await h.answer(file,set);
 await h.store.draft({...doc,text:'quetzal one',sealed:true,dirty:true});seal.forgetAll();
 await h.store.draft({...doc,text:'quetzal two',dirty:true});await h.store.draft({...doc,text:'quetzal three',sealed:true,dirty:true});
 assert.deepEqual(holds(h.home,'quetzal'),[]);assert.deepEqual(fs.readdirSync(h.store.recoveryRoot),[]);
});
test('unsaved text of a project\'s note is shown when it is opened again, and kept apart when the project went on',async t=>{
 const {openNote}=require('../src/main/project-note.cjs');
 {const h=await setup(t),{file,doc}=await unsaved(h,'note'),open=recover=>openNote({file,id:doc.id},{notesStore:h.store,nmFiles,recover});
  assert.equal((await open(false)).text,'saved words');const opened=await open(true);assert.deepEqual([opened.text,opened.dirty,opened.projectNote.id,opened.path],['saved words and typed ones',true,doc.id,doc.path]);assert.deepEqual(await drafts(h.store),[]);
  await h.store.draft({...doc,text:'saved words and typed ones',dirty:false});assert.equal((await open(true)).dirty,undefined);}
 {const h=await setup(t),{file,doc}=await unsaved(h,'note');
  await (await (await nmFiles.projectSessions().open(file)).openNote(doc.id)).applyDocument({id:doc.id,text:'other words',meta:{},assets:{}});await nmFiles.projectSessions().closeAll();
  const opened=await openNote({file,id:doc.id},{notesStore:h.store,nmFiles,recover:true});assert.deepEqual([opened.text,opened.dirty],['other words',undefined]);assert.deepEqual(await drafts(h.store),['saved words and typed ones']);}
});
test('a deletion that never ended is finished when a file gets a password, with its pictures',async t=>{
 const h=await setup(t),{file}=await unsaved(h,'Notepad','saved words'),draft={id:randomUUID(),path:null,text:'![p](assets/p.png)',meta:{},assets:{'assets/p.png':PNG}},objects=()=>everyFile(path.join(h.store.root,'objects'));
 await h.store.draft({...draft,dirty:true});await h.store.version(draft,'Saved');assert.equal(objects().length,1);
 const purge=h.store.purgeNoteFiles;h.store.purgeNoteFiles=async()=>{throw Error('ended');};await assert.rejects(h.store.purgeDraft(draft.id));h.store.purgeNoteFiles=purge;assert.ok((await h.store.readIndex()).records[draft.id].purge);
 await h.answer(file,set);assert.equal((await h.store.readIndex()).records[draft.id].purge,undefined);assert.deepEqual(objects(),[]);
});

test('text from a crash of a file that was moved and then edited is kept beside it',async t=>{
 for(const kind of ['Notepad','project']){
  const h=await setup(t),{file,folder,text,note}=await crashed(h,kind,'change'),to=path.join(h.folder,'Moved'+path.extname(file));await fsp.rename(file,to);
  await seal.adopt(to);
  if(kind==='Notepad'){const {id}=JSON.parse((await nmdoc.readAsset(to,'manifest.json')).toString());await nmFiles.sessions().save({id,text:'saved since',meta:{},assets:{}},to,{pack:true});await nmFiles.sessions().closeAll();}
  else{const open=await nmFiles.projectSessions().open(to);await (await open.openNote(note)).applyDocument({id:note,text:'saved since',meta:{},assets:{}});await open.pack();await nmFiles.projectSessions().closeAll();}
  h.choice='Keep Both';await h.answer(to,change);assert.equal(h.asked.length,1,kind);assert.match(h.asked[0],/changed on disk, and NoteMind also has unsaved changes/);
  const beside=fs.readdirSync(h.folder).filter(name=>/recovered/.test(name));assert.equal(beside.length,1,kind);assert.equal(fs.existsSync(folder),false);
  assert.equal(await text(to),'saved since');assert.equal(await text(path.join(h.folder,beside[0])),'typed before the crash');
 }
});
test('a working folder without unsaved text goes when its file was moved and gets a password',async t=>{
 const h=await setup(t),{file,folder}=await crashed(h,'Notepad','set'),to=path.join(h.folder,'Moved.nm'),state=working.readState(folder);
 await working.writeState(folder,{...state,packed:state.changed});await fsp.rename(file,to);await h.answer(to,set);assert.deepEqual(h.asked,[]);assert.equal(fs.existsSync(folder),false);
});
test('text from a crash of a copy made outside NoteMind follows it, although the file still has the id of the original',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad','change'),to=path.join(h.folder,'Moved.nm'),salt=await seal.sealedId(file);
 seal.cover(folder,salt);const state=working.readState(folder),id=randomUUID();await working.writeState(folder,{...state,id});const manifest=JSON.parse(await seal.fsp.readFile(path.join(folder,'manifest.json'),'utf8').catch(()=>'{}'));await seal.fsp.writeFile(path.join(folder,'manifest.json'),JSON.stringify({...manifest,id}));seal.uncover(folder);
 // It may as well be the original, untouched: nothing is written into it unasked.
 await fsp.rename(file,to);h.choice='Keep Both';await h.answer(to,change);assert.equal(h.asked.length,1);assert.equal(await text(to),'body');assert.equal(await text(path.join(h.folder,'Moved (recovered).nm')),'typed before the crash');
});
test('an original that has another password by now keeps its text, unless nobody can look into it: the old password is the last that reads it',async t=>{
 for(const locked of [false,true]){
  const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad','change'),copy=path.join(h.folder,'Backup.nm');await fsp.copyFile(file,copy);
  const salt=await seal.create('another');await seal.adopt(file);await seal.rewrite(file,salt);seal.uncover(file);if(locked)seal.forget(salt);
  h.choice='Keep Both';await h.answer(copy,change);assert.equal(seal.coverOf(file),null);
  if(!locked){assert.deepEqual(h.asked,[]);assert.ok(fs.existsSync(folder));continue;}
  assert.equal(h.asked.length,1);assert.equal(fs.existsSync(folder),false);assert.equal(await text(copy),'body');assert.equal(await text(path.join(h.folder,'Backup (recovered).nm')),'typed before the crash');
 }
});
test('Keep Both takes the notes of a project that changed since as they are now',async t=>{
 const h=await setup(t),made=await h.service.create(path.join(h.folder,'Single')),first=await nmFiles.projectSessions().open(made.file),ids=[];
 for(const name of ['One','Two','Three']){const id=await first.createNote({name});ids.push(id);await (await first.openNote(id)).applyDocument({id,text:name+'\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':PNG}});}
 await nmFiles.projectSessions().closeAll();const file=await h.answer(made.file,set),to=path.join(h.folder,'Moved.nmpr');
 const sessions=new ProjectSessions({workRoot:path.join(h.home,'open'),...h.timers}),session=await sessions.open(file);await (await session.openNote(ids[0])).applyDocument({id:ids[0],text:'typed before the crash',meta:{},assets:{}});const folder=session.folder;await crash(session,sessions);seal.uncover(folder);
 await fsp.rename(file,to);await seal.adopt(to);
 const open=await nmFiles.projectSessions().open(to);await (await open.openNote(ids[1])).applyDocument({id:ids[1],text:'two since\n\n![q](assets/q.png)',meta:{},assets:{'assets/q.png':OTHER}});await open.pack();await nmFiles.projectSessions().closeAll();await compact(to);
 h.choice='Keep Both';await h.answer(to,change);assert.equal(h.asked.length,1);assert.equal(fs.existsSync(folder),false);
 const beside=path.join(h.folder,fs.readdirSync(h.folder).find(name=>/recovered/.test(name))),kept=await nmFiles.projectSessions().open(beside),texts=[];for(const id of ids)texts.push(await (await kept.openNote(id)).readText());
 assert.equal(texts[0],'typed before the crash');assert.match(texts[1],/^two since/);assert.match(texts[2],/^Three/);assert.ok((await kept.catalogNow()).notes.get(ids[1]).size>=3);
});
// As a synced copy from another computer: nothing of the generations before is left in the file.
async function compact(file){
 const zipFile=require('../src/archive/nm-zip.cjs'),salt=await seal.sealedId(file),sessions=nmFiles.projectSessions(),open=await sessions.open(file);await open.pack({forceCompact:true});await sessions.closeAll();zipFile.dropCached(file);assert.equal(await seal.sealedId(file),salt);
}
test('text from a crash is never taken by a copy while its own file is there, also when another program holds that',async t=>{
 const h=await setup(t),{file,folder}=await crashed(h,'Notepad','change'),copy=path.join(h.folder,'Backup.nm');await fsp.copyFile(file,copy);h.choice='Recover';
 // An Explorer copy, first with the original at hand, then with one nobody can open.
 const open=fsp.open,openSync=fs.openSync,busy=()=>{throw Object.assign(Error('EBUSY: resource busy or locked'),{code:'EBUSY'});};
 await h.answer(copy,change);assert.deepEqual(h.asked,[]);
 await fsp.copyFile(file,copy);seal.uncover(file);t.mock.method(fsp,'open',(at,...rest)=>at===file?busy():open(at,...rest));t.mock.method(fs,'openSync',(at,...rest)=>at===file?busy():openSync(at,...rest));
 h.answers=[change];await h.protect.manage(copy);assert.deepEqual(h.asked,[]);assert.ok(fs.existsSync(folder));t.mock.restoreAll();
});
// The library is held by another window for `times` transactions from the moment `when()` says so.
function busyLibrary(t,store,when,times=1){
 const original=store.transaction;let left=times;
 t.mock.method(store,'transaction',(...args)=>left>0&&when()&&left--?Promise.reject(Error('This file is being saved in another window. Your draft is safe.')):original.apply(store,args));
}
const until=async done=>{for(let n=0;n<100&&!await done();n++)await new Promise(resolve=>setTimeout(resolve,50));};
for(const later of ['a moment later','when the app starts again'])test('a password set while the library is held: what it kept of the text goes '+later,async t=>{
 const h=await setup(t),file=path.join(h.folder,'Single.nm'),id=randomUUID(),doc={id,path:file,text:'quetzal one',meta:{pinned:true},assets:{}},again=later!=='a moment later';
 await nmdoc.write({id,text:'quetzal one',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});const {id:record}=await h.store.register(doc,{meta:doc.meta});
 for(const text of ['quetzal two','quetzal three'])await h.store.version({...doc,id:record,text},'Saved');await h.store.draft({...doc,id:record,dirty:false});
 let armed=false;const rewrite=seal.rewrite;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);armed=true;return result;});
 busyLibrary(t,h.store,()=>armed,again?Infinity:1);
 h.answers=[set];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);assert.equal(done.action,'set');assert.match(done.warning,/library was busy/);assert.ok(await seal.sealedId(file));
 const library=path.join(h.home,'notes-library'),kept=()=>[...holds(library,'quetzal'),...holds(path.join(h.home,'note-recovery'),'quetzal')];
 if(again){
  assert.ok(kept().length);t.mock.restoreAll();await h.protect.stop();
  const store=new NotesStore(library,path.join(h.home,'note-recovery'));await store.register({path:file,text:'',meta:{},assets:{}});
 }else await until(async()=>!kept().length&&!(await h.store.readIndex()).records[record].versions);
 assert.deepEqual(kept(),[]);assert.deepEqual(everyFile(path.join(library,'versions')),[]);
 const found=(await h.store.readIndex()).records[record];assert.equal(found.sealed,true);assert.equal(found.meta.pinned,true);assert.equal(found.versions,undefined);
});
test('a project\'s records follow it when the library was held during the move, also when the library is cleaned up before that',async t=>{
 const h=await setup(t,{retryMs:400}),{file,id}=await project(h,'Zyzzyva-marker'),record=await used(h,file,id);
 const move=h.service.registry.move;let armed=false;t.mock.method(h.service.registry,'move',async(...args)=>{const result=await move.apply(h.service.registry,args);armed=true;return result;});
 busyLibrary(t,h.store,()=>armed);
 const at=await h.answer(file,set);assert.equal(path.basename(at),'Protected Project.nmpr');assert.equal(journals(h).length,1,'to be finished later');
 assert.deepEqual(await h.store.pruneStale(),[]);assert.ok((await h.store.readIndex()).records[record]);
 await until(()=>!journals(h).length);const found=(await h.store.readIndex()).records[record];
 assert.equal(nmproject.parseNotePath(found.path).file,at);assert.equal(found.meta.pinned,true);assert.equal(found.title,'Protected Project');assert.deepEqual(holds(path.join(h.home,'notes-library'),'Zyzzyva'),[]);
});
test('a record whose text was still kept when its project moved is sealed there',async t=>{
 const h=await setup(t),{file,id}=await project(h,'Foo'),record=await used(h,file,id),hiddenAt=await h.answer(file,set);
 // As it is when sealing it and moving it both failed: the text and versions are still at the old path.
 await h.store.transaction(index=>{index.records[record]={id:record,path:nmproject.notePath(file,id),title:'one',text:'quetzal',meta:{tags:[],pinned:true},created:'2020-01-01T00:00:00.000Z',modified:'2020-01-01T00:00:00.000Z',attachments:[]};});
 await h.store.rename(file,hiddenAt,{late:true});const found=(await h.store.readIndex()).records[record];
 assert.equal(found.sealed,true);assert.equal(found.text,'');assert.equal(found.meta.pinned,true);assert.equal(nmproject.parseNotePath(found.path).file,hiddenAt);
});
for(const [action,answer] of Object.entries({set,remove}))test(action+': a draft that reaches the library before the records follow keeps the note\'s entry',async t=>{
 const h=await setup(t),{file:first,id}=await project(h,'Foo'),file=action==='set'?first:await h.answer(first,set),doc={id,path:nmproject.notePath(file,id),text:'words',meta:{pinned:true},assets:{},dirty:true};
 const {id:record}=await h.store.register(doc,{meta:doc.meta});await h.store.patch(record,{pinned:true});const {created}=(await h.store.readIndex()).records[record];
 const move=h.service.registry.move;t.mock.method(h.service.registry,'move',async(...args)=>{await h.store.draft(doc);return move.apply(h.service.registry,args);});
 const at=await h.answer(file,answer);assert.notEqual(at,file);const found=(await h.store.readIndex()).records[record];
 assert.ok(found);assert.equal(nmproject.parseNotePath(found.path).file,at);assert.equal(found.meta.pinned,true);assert.equal(found.created,created);
});
test('a picture that could not be read for a moment is in the draft after all',async t=>{
 const h=await setup(t),{listed:picture}=await project(h,'Foo'),id=randomUUID();
 await h.store.draft({id,path:null,text:'![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture},dirty:true});
 const kept=await h.store.loadDraft(id);assert.deepEqual(Object.keys(kept.assets),['assets/p.png']);assert.equal(kept.unloadedAssets,undefined);
 // The same a step earlier, where the window's draft gets its pictures: the first look fails, by the second they can be read again.
 const {DocumentAssetSessions}=require('../src/document/document-asset-sessions.cjs');let tries=0;
 const restored=await DocumentAssetSessions.prototype.restoreReadable.call({references:{lazyAsset:()=>picture,restore:async(owner,ids)=>{if(!tries++)throw Object.assign(Error('gone'),{code:'ENOENT',syscall:'open'});return new Map(ids.map(id=>[id,'bytes']));}}},1,['a'],{},true);
 assert.deepEqual([...restored],[['a','bytes']]);
});
test('a draft keeps its pictures beside a drawing that is too large for a saved note',async t=>{
 const h=await setup(t),{file,listed:picture}=await project(h,'Foo');
 const doc={id:randomUUID(),path:null,text:'one\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':picture},dirty:true};await h.store.draft(await sent(doc));
 // Such a copy, as the archive writer makes it: a drawing between the two limits.
 const zip=require('../src/archive/nm-zip.cjs'),name='assets/d.svg.json',own=path.join(h.home,'note-recovery',doc.id+'.wm');
 const open=zip.openArchive;t.mock.method(zip,'openArchive',async(input,options)=>{const archive=await open(input,options);if(input===own)zip.enforceLimits([...archive.entries,{name,size:60*1024*1024,csize:60*1024*1024,method:0}]);return archive;});
 await fsp.rm(file);await h.store.draft(await sent({...doc,text:'two\n\n![p](assets/p.png)'}));t.mock.restoreAll();
 const kept=await h.store.loadDraft(doc.id);assert.match(kept.text,/^two/);assert.deepEqual(Object.keys(kept.assets),['assets/p.png']);
 for(const entry of [{name,size:151*1024*1024},{name:'assets/p.png',size:60*1024*1024}])assert.throws(()=>zip.enforceLimits([{...entry,csize:1,method:0}]),/too large/);
});
test('when the project file is gone before its records could follow, what the library kept of it goes',async t=>{
 const h=await setup(t,{retryMs:60000}),{file,id}=await project(h,'Zyzzyva-marker');await used(h,file,id);
 const library=path.join(h.home,'notes-library'),rewrite=seal.rewrite;let armed=false;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);armed=true;return result;});
 busyLibrary(t,h.store,()=>armed,Infinity);const at=await h.answer(file,set);assert.equal(journals(h).length,1);t.mock.restoreAll();
 await fsp.rename(at,path.join(h.dir,'elsewhere.nmpr'));assert.equal((await h.store.pruneStale()).length,1);assert.deepEqual(holds(library,'Zyzzyva'),[]);assert.deepEqual(everyFile(path.join(library,'versions')),[]);
});
test('the text of a project goes as soon as the library is free, before its records follow the new name',async t=>{
 const h=await setup(t,{retryMs:60000}),{file,id}=await project(h,'Foo'),record=await used(h,file,id);
 const library=path.join(h.home,'notes-library'),rewrite=seal.rewrite;let armed=false;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);armed=true;return result;});
 busyLibrary(t,h.store,()=>armed,3);await h.answer(file,set);
 await until(async()=>!everyFile(path.join(library,'versions')).length&&!(await h.store.readIndex()).records[record].versions);const found=(await h.store.readIndex()).records[record];assert.equal(found.text,'');assert.equal(found.sealed,true);assert.equal(found.meta.pinned,true);
});
test('a password takes no picture that a version of another note still needs, also when that cannot be read just then',async t=>{
 const h=await setup(t),library=path.join(h.home,'notes-library'),made=[],codec=require('../src/archive/archive-codec.cjs'),snapshots=require('../src/main/snapshot-store.cjs');
 for(const name of ['One','Two']){
  const file=path.join(h.folder,name+'.nm'),id=randomUUID(),doc={id,path:file,text:'![p](assets/p.png)',meta:{},assets:{'assets/p.png':PNG}};await nmdoc.write({...doc},file,{workRoot:path.join(h.dir,'w')});
  const {id:record}=await h.store.register(doc);await h.store.version({...doc,id:record},'Saved');made.push({file,record});
 }
 const other=(await h.store.readIndex()).records[made[1].record].versions[0].id,read=codec.readSnapshot.bind(codec),hashes=(await read(library,other,{referencesOnly:true})).knownHashes;assert.ok(hashes.length);let busy=true;
 t.mock.method(codec,'readSnapshot',async(root,id,...rest)=>{if(busy&&id===other)throw Object.assign(Error('EBUSY: resource busy or locked'),{code:'EBUSY'});return read(root,id,...rest);});
 h.answers=[set];assert.match((await h.protect.manage(made[0].file)).warning,/library was busy/);const there=()=>hashes.every(hash=>fs.existsSync(snapshots.objectFile(library,hash)));assert.ok(there());
 busy=false;await until(async()=>!(await h.store.readIndex()).records[made[0].record].versions);assert.ok(there());assert.equal((await h.store.readIndex()).records[made[0].record].versions,undefined);
});
test('a version file another program holds while a password is set is deleted afterwards',async t=>{
 const h=await setup(t),file=path.join(h.folder,'Single.nm'),id=randomUUID(),doc={id,path:file,text:'quetzal one',meta:{},assets:{}};
 await nmdoc.write({id,text:'quetzal one',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});const {id:record}=await h.store.register(doc);
 for(const text of ['quetzal two','quetzal three','quetzal four'])await h.store.version({...doc,id:record,text},'Saved');
 const library=path.join(h.home,'notes-library'),versions=path.join(library,'versions'),held=everyFile(versions)[0],rm=fsp.rm;assert.equal(everyFile(versions).length,3);let busy=true;
 t.mock.method(fsp,'rm',async(target,...rest)=>{if(busy&&target===held)throw Object.assign(Error('EBUSY: resource busy or locked'),{code:'EBUSY'});return rm(target,...rest);});
 h.answers=[set];const done=await h.protect.manage(file);assert.equal(done.action,'set');assert.match(done.warning,/library was busy/);
 assert.deepEqual(everyFile(versions),[held]);assert.equal((await h.store.readIndex()).records[record].versions.length,1);
 busy=false;await until(()=>!everyFile(versions).length);assert.deepEqual(holds(library,'quetzal'),[]);await until(async()=>!(await h.store.readIndex()).records[record].versions);assert.equal((await h.store.readIndex()).records[record].versions,undefined);
});

// ---------- a file that gets a password, or another one, while it is open or was left with unsaved text ----------
// The save path of main.cjs with its real modules.
function mainSave(h){
 const source=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),start=source.indexOf('const documentWrites=new Map();'),code=source.slice(start,source.indexOf("ipcMain.handle('save',",start));
 const {keyPath,physicalPath}=require('../src/main/path-key.cjs'),load=require('node:module').createRequire(require.resolve('../src/main/main.cjs')),protect={...load('./protect.cjs'),...h.protect};
 return require('node:vm').runInNewContext(code+'\n({saveDocument})',{fs:fsp,path,keyPath,physicalPath,nmFiles,notesStore:h.store,notesIPC:{send(){}},notice(){},win:null,projectService:h.service,require:name=>name==='./protect.cjs'?protect:load(name)});
}
// Another computer gives `file` the password `password`; this window knows nothing of it.
async function outside(file,password,before=null){
 const was=seal.coverOf(file);if(before)await seal.unlock(file,before);
 const salt=await seal.create(password);await seal.rewrite(file,salt);seal.uncover(file);seal.forget(salt);if(was)seal.cover(file,was);zipDropped(file);
}
const copiesOf=store=>fs.existsSync(store.recoveryRoot)?fs.readdirSync(store.recoveryRoot).filter(name=>name.endsWith('.wm')).map(name=>name.slice(0,-3)):[];
// A Notepad or a project's note open in this window, as its tab has it.
async function opened(h,kind){
 const id=randomUUID();if(kind==='Notepad'){const file=path.join(h.folder,'Open.nm');await nmdoc.write({id,text:'saved words',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});const session=await nmFiles.sessions().open(file);return {file,note:session,session,tab:{id,path:file,text:'saved words',meta:{},assets:{},revision:session.revision}};}
 const {file}=await h.service.create(path.join(h.folder,'Open')),session=await nmFiles.projectSessions().open(file),made=await session.createNote({name:'Note'}),note=await session.openNote(made);await note.applyDocument({id:made,text:'saved words',meta:{},assets:{}});await session.pack();
 return {file,note,session,tab:{id:made,path:nmproject.notePath(file,made),text:'saved words',meta:{},assets:{},revision:note.revision}};
}
const typedIn=note=>{try{return seal.fs.readFileSync(path.join(note.folder,'document.md'),'utf8');}catch{return null;}};

test('text left by a crash stays in its copy after the password is given, until it is saved',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,doc}=await unsaved(h,kind);await h.store.session({tabs:[{id:doc.id,path:doc.path,visual:true}],active:doc.id});await outside(file,'pw');
  // The library lists the file while the password window is open: the text is still found.
  await h.store.register({path:doc.path,text:'',assets:{}});assert.equal(await seal.unlock(file,'pw'),true);assert.equal((await h.store.record(doc.id)).sealed,true);assert.equal((await h.store.loadDraft(doc.id)).text,'saved words and typed ones');
  // The window shows it, and its save is refused: the file is another one by now.
  const kept=await h.store.draft({...doc,text:'saved words and typed ones',dirty:true});assert.equal(kept.sealed,true);assert.deepEqual(copiesOf(h.store),[doc.id],kind);
  await h.store.draft({...doc,text:'saved words and typed ones',dirty:false});assert.deepEqual(copiesOf(h.store),[],kind);
 }
});
test('a crash in one note of a project leaves its text also when the note has another number in the library, or the project is read only',async t=>{
 const {openNote}=require('../src/main/project-note.cjs'),h=await setup(t),{file,doc}=await unsaved(h,'note','saved words'),copy=path.join(h.folder,'Copy.nmpr');
 await fsp.copyFile(file,copy);const at=nmproject.notePath(copy,doc.id),kept=await h.store.draft({...doc,path:at,text:'typed in the copy',dirty:true});assert.notEqual(kept.id,doc.id);
 const again=await openNote({file:copy,id:doc.id},{notesStore:h.store,nmFiles,recover:true});assert.deepEqual([again.text,again.dirty],['typed in the copy',true]);
 // Another window has the project: here it is read only, and what was typed is kept in the copy alone.
 const {id}=(await nmFiles.projectSessions().open(file)).project;await nmFiles.projectSessions().closeAll();
 const folder=path.join(h.home,'open',id);await fsp.mkdir(folder,{recursive:true});await working.writeState(folder,working.newState({id,source:{path:file,...await working.takeStamp(file)},profile:'project'}));
 await fsp.writeFile(path.join(folder,'working.lock'),JSON.stringify({pid:process.ppid,host:os.hostname(),token:'other',started:new Date().toISOString()}));
 const open=()=>openNote({file,id:doc.id},{notesStore:h.store,nmFiles,recover:true}),{externalRevisionChecked:revision}=await open();await h.store.draft({...doc,revision,text:'typed while read only',dirty:true});
 const shown=await open();assert.deepEqual([shown.projectNote.readOnly,shown.text,shown.dirty],[true,'typed while read only',true]);
});
test('strokes drawn just before a crash are shown when the note is opened again',async t=>{
 const {openNote}=require('../src/main/project-note.cjs'),graphics=require('../src/shared/graphics-pane.js'),b64=text=>Buffer.from(text).toString('base64'),h=await setup(t),{file,note,tab}=await opened(h,'note');
 const sheet=n=>b64(graphics.encode({name:'D',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:Array.from({length:n},(_,i)=>({colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.4+i/100}]}))}));
 const doc=n=>({id:tab.id,text:'![D](assets/d.svg)',meta:{graphicsPanes:{'assets/d.svg':{version:1}}},assets:{'assets/d.svg':b64('<svg xmlns="http://www.w3.org/2000/svg"/>'),'assets/d.svg.json':sheet(n)}});
 await note.applyDocument(doc(1));await nmFiles.projectSessions().closeAll();const open=()=>openNote({file,id:tab.id},{notesStore:h.store,nmFiles,recover:true}),revision=(await open()).externalRevisionChecked;
 await h.store.draft({...doc(2),path:tab.path,revision,dirty:true});const again=await open();assert.equal(again.dirty,true);assert.equal(graphics.decode(await h.store.assetBytes(again.assets['assets/d.svg.json'])).strokes.length,2);
 // The project went on: what it has already makes no Notepad, and a stroke it lacks does.
 for(const [strokes,made] of [[1,0],[2,1]]){await h.store.draft({...doc(strokes),path:tab.path,revision:'0'.repeat(64),dirty:true});assert.equal((await open()).dirty,undefined);assert.equal((await drafts(h.store)).length,made);}
});
test('a copy with what the file already holds makes no Notepad when a password is set: pictures, drawings and tags too',async t=>{
 const graphics=require('../src/shared/graphics-pane.js'),b64=text=>Buffer.from(text).toString('base64'),sheet=graphics.encode({name:'D',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.41}]}]});
 const docs={picture:{text:'quetzal\n\n![p](assets/p.png)',meta:{},assets:{'assets/p.png':PNG}},tags:{text:'quetzal words',meta:{tags:['Priority']},assets:{}},width:{text:'quetzal\n\n![p](assets/p.png)',meta:{imageWidths:{'assets/p.png':'50%'}},assets:{'assets/p.png':PNG}},
  drawing:{text:'quetzal\n\n![D](assets/d.svg)',meta:{graphicsPanes:{'assets/d.svg':{version:1}}},assets:{'assets/d.svg':b64('<svg xmlns="http://www.w3.org/2000/svg"/>'),'assets/d.svg.json':b64(sheet)}}};
 for(const [name,doc] of Object.entries(docs))for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,note,tab}=await opened(h,kind);await note.applyDocument({id:tab.id,...structuredClone(doc)});await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();
  const elsewhere=new NotesStore(h.store.root,path.join(h.home,'workspaces',randomUUID(),'note-recovery'));h.store.recoveryFolders=async()=>[elsewhere.recoveryRoot];
  for(const store of [h.store,elsewhere])await store.draft({...tab,...structuredClone(doc),dirty:true});assert.equal(copiesOf(elsewhere).length,1);
  await h.answer(file,set);assert.deepEqual([await drafts(h.store),copiesOf(h.store),copiesOf(elsewhere)],[[],[],[]],name+' in a '+kind);
 }
});
test('what is typed in another window that has the file open is left to that window, and is freed once it has ended',async t=>{
 const h=await setup(t),{file,tab}=await opened(h,'Notepad'),home=path.join(h.home,'workspaces',randomUUID()),elsewhere=new NotesStore(h.store.root,path.join(home,'note-recovery')),folder=path.join(home,'open',randomUUID());h.store.recoveryFolders=async()=>[elsewhere.recoveryRoot];await nmFiles.sessions().closeAll();
 await elsewhere.draft({...tab,text:'typed in the other window',dirty:true});await fsp.mkdir(folder,{recursive:true});await working.writeState(folder,working.newState({id:tab.id,source:{path:file,size:null,mtimeMs:null}}));
 const lock=pid=>fsp.writeFile(path.join(folder,'working.lock'),JSON.stringify({pid,host:os.hostname(),token:'other',started:new Date().toISOString()}));
 await lock(process.ppid);const salt=await seal.create('pw');await seal.rewrite(file,salt);
 for(let n=0;n<3;n++)await h.store.seal(file);assert.deepEqual([await drafts(h.store),copiesOf(elsewhere)],[[],[tab.id]]);
 await lock(999999);await h.store.seal(file);assert.deepEqual([await drafts(h.store),copiesOf(elsewhere)],[['typed in the other window'],[]]);
});
test('a file that got a password elsewhere takes nothing until Save asks for it, and nothing after that is in the clear',async t=>{
 for(const kind of ['Notepad','note'])for(const before of [null,'one']){
  const h=await setup(t),what=kind+(before?' with another password':'');let {file,note,tab,session}=await opened(h,kind);const {saveDocument}=mainSave(h);
  if(before){h.answers=[{password:before,confirm:before}];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);const from=file;file=done.file||file;if(kind==='note')tab.path=nmproject.notePath(file,tab.id);const group=kind==='note'?nmFiles.projectSessions():nmFiles.sessions();assert.notEqual(from,null);session=await group.open(file);note=kind==='note'?await session.openNote(tab.id):session;tab={...tab,sealed:true,revision:done.revision||note.revision};}
  await outside(file,'two',before);
  await assert.rejects(saveDocument({...tab,text:'quetzal one',dirty:true},false,true),{code:'SEAL_LOCKED',message:/got a new password outside this window\. Use Save to enter it\./},what);assert.doesNotMatch(typedIn(note)||'',/quetzal/,what);
  h.answers=[];await assert.rejects(saveDocument({...tab,text:'quetzal one',dirty:true},false,false),{code:'SEAL_LOCKED'});assert.doesNotMatch(typedIn(note)||'',/quetzal/,what);
  h.answers=[{password:'two'}];const saved=await saveDocument({...tab,text:'quetzal one',dirty:true},false,false);assert.deepEqual(h.errors,[]);assert.match(saved.text,/quetzal one/);
  const now=(kind==='note'?nmFiles.projectSessions():nmFiles.sessions()).get(file);if(now)assert.equal(seal.coverOf(now.folder),seal.coverOf(file),what+': its working copy has the password of the file');
  await saveDocument({...tab,...saved,text:'quetzal two',dirty:true},false,true);assert.deepEqual(holds(h.home,'quetzal'),[],what);assert.deepEqual(holds(h.folder,'quetzal'),[],what);
 }
});
test('Save As of a file that got a password elsewhere leaves none of its text behind',async t=>{
 const h=await setup(t),{file,tab}=await opened(h,'Notepad'),{saveDocument}=mainSave(h),to=path.join(h.folder,'Mine.nm');await h.store.draft({...tab,dirty:false});await outside(file,'two');
 await h.store.draft({...tab,text:'saved words and typed ones',dirty:true});assert.deepEqual(copiesOf(h.store),[tab.id]);
 const saved=await saveDocument({...tab,text:'saved words and typed ones',saveInto:h.folder,title:'Mine',dirty:true},true,false);assert.equal(saved.path,to);assert.notEqual(saved.id,tab.id);assert.deepEqual(copiesOf(h.store),[saved.id]);assert.deepEqual(await drafts(h.store),[]);
});
test('typing is kept again after the password of a file was removed here and another was set elsewhere',async t=>{
 const h=await setup(t),{file,doc}=await unsaved(h,'Notepad','saved words');await h.answer(file,set);await h.store.draft({...doc,text:'saved words',sealed:true,dirty:false});await h.answer(file,remove);await h.store.draft({...doc,text:'saved words',dirty:false});
 await outside(file,'two');const kept=await h.store.draft({...doc,text:'typed since',dirty:true});assert.notEqual(kept.sealed,true);assert.deepEqual(copiesOf(h.store),[doc.id]);
});
test('unsaved text is not packed over a password that was not entered, and the reason is told',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,note,session,tab}=await opened(h,kind);await note.applyDocument({id:tab.id,text:'typed before the crash',meta:{},assets:{}});await outside(file,'two');
  await assert.rejects(session.pack(),error=>error.code==='SEAL_LOCKED'||kind==='note',kind);assert.ok(await seal.sealedId(file));
  const sessions=kind==='note'?nmFiles.projectSessions():nmFiles.sessions();await crash(session,sessions);h.choice='Use Unsaved Changes';await nmFiles.recoverer().startup();
  assert.match(h.asked.at(-1),/^The unsaved changes to "Open" could not be used\.$/);assert.ok(await seal.sealedId(file));assert.ok(fs.existsSync(session.folder));
 }
});
test('Keep Both makes a whole project of the text from a crash, whatever was added, deleted or replaced since',async t=>{
 const doc=(id,text,picture=PNG,name='p')=>({id,text:text+'\n\n![p](assets/'+name+'.png)',meta:{},assets:{['assets/'+name+'.png']:picture}});
 for(const what of ['added','deleted','replaced']){
  const h=await setup(t),made=await h.service.create(path.join(h.folder,'Single')),first=await nmFiles.projectSessions().open(made.file),ids={};
  for(const name of ['One','Two']){ids[name]=await first.createNote({name});await (await first.openNote(ids[name])).applyDocument(doc(ids[name],name));}
  await nmFiles.projectSessions().closeAll();const file=await h.answer(made.file,set),sessions=new ProjectSessions({workRoot:path.join(h.home,'open'),...h.timers}),session=await sessions.open(file);
  await (await session.openNote(ids.One)).applyDocument(doc(ids.One,'typed before the crash'));if(what==='deleted')await session.newGroup('Group');if(what==='replaced')await session.openNote(ids.Two);await crash(session,sessions);
  const far=new ProjectSessions({workRoot:path.join(h.dir,'far'),...h.timers}),since=await far.open(file);
  if(what==='added'){ids.Three=await since.createNote({name:'Three'});await (await since.openNote(ids.Three)).applyDocument(doc(ids.Three,'Three'));}
  if(what==='deleted')await since.deleteItem([since.project.items.findIndex(item=>item.note===ids.Two)]);
  if(what==='replaced')await (await since.openNote(ids.Two)).applyDocument(doc(ids.Two,'two since',OTHER,'q'));
  await since.pack({forceCompact:true});await far.closeAll();zipDropped(file);h.choice='Keep Both';h.asked.length=0;await nmFiles.recoverer().startup();assert.equal(h.asked.length,1,what);
  const beside=path.join(h.folder,fs.readdirSync(h.folder).find(name=>/recovered/.test(name))),kept=await nmFiles.projectSessions().open(beside),{rows,orphans}=await kept.listing(),notes={};
  for(const row of rows){assert.ok(!row.missing,what+': '+row.name);if(row.type==='note'){const read=await (await kept.openNote(row.id)).document();notes[row.name]=read.text.split('\n')[0]+' '+Object.keys(read.assets).length;assert.deepEqual(read.problems||[],[]);}}
  assert.deepEqual([notes,orphans?.length||0],[{added:{One:'typed before the crash 1',Two:'Two 1',Three:'Three 1'},deleted:{One:'typed before the crash 1'},replaced:{One:'typed before the crash 1',Two:'two since 1'}}[what],0],what);await nmFiles.projectSessions().closeAll();
 }
});
test('a file made by an earlier Keep Both keeps being one without a password when the next is made',async t=>{
 const h=await setup(t),{file}=await crashed(h,'Notepad','change'),earlier=path.join(h.folder,'Single (recovered).nm');await nmdoc.write({id:randomUUID(),text:'from before',meta:{},assets:{}},earlier,{workRoot:path.join(h.dir,'w')});
 const far=new NmSessions({workRoot:path.join(h.dir,'far'),...h.timers});await (await far.open(file)).applyDocument({id:randomUUID(),text:'since',meta:{},assets:{}});await far.closeAll();zipDropped(file);
 h.choice='Keep Both';await h.answer(file,change);assert.ok(fs.existsSync(path.join(h.folder,'Single (recovered) 2.nm')));assert.equal(seal.coverOf(earlier),null);assert.equal(seal.isProtected(earlier),false);
});
