'use strict';
// What a project's file taking another name with its password leaves behind elsewhere: pictures other notes show from it, its library
// records when the move is finished late or the library is held, a draft that still has the old path, and text from a crash in any window's folder.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
require('./helpers/plain-rename.cjs');
const seal=require('../src/archive/nm-seal.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),working=require('../src/archive/nm-working.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs');
const {createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const zipDropped=file=>require('../src/archive/nm-zip.cjs').dropCached(file);
const set={password:'pw',confirm:'pw'},change={action:'change',current:'pw',password:'next',confirm:'next'},remove={action:'remove',current:'pw'};
const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',OTHER='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
const readOrNone=file=>{try{return fs.readFileSync(file);}catch(error){if(error.code==='ENOENT')return Buffer.alloc(0);throw error;}};   // a temporary file can go between the listing and the look
const holds=(dir,needle)=>everyFile(dir).filter(file=>[Buffer.from(needle),Buffer.from(needle,'utf16le')].some(bytes=>readOrNone(file).includes(bytes))||file.includes(needle));
const journals=h=>fs.readdirSync(path.join(h.home,'workspaces')).filter(name=>name.startsWith('moving-'));

async function setup(t,options){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-moves-'))),folder=path.join(dir,'Documents'),home=path.join(dir,'data');await fsp.mkdir(folder);await fsp.mkdir(home);
 const timers={setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir};
 const asked=[];   // what the recovery dialogs said; `h.choice` is the button that is pressed
 nmFiles.configure({sessions:{workRoot:path.join(home,'open'),...timers},dialog:{showMessageBox:async(...args)=>{const box=args.at(-1);asked.push(box.message);const response=box.buttons.length===1?0:box.buttons.indexOf(typeof h.choice==='function'?h.choice(box):h.choice);assert.ok(response>=0,box.buttons.join());await h.meanwhile?.();return {response};},showSaveDialog:async()=>({canceled:false,filePath:h.saveTo})}});
 const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces'),undefined,options),store=new NotesStore(path.join(home,'notes-library'),path.join(home,'note-recovery'));
 const h={dir,folder,home,service,store,timers,answers:[],errors:[],asked,choice:'Later'};
 const protects=[];h.renew=()=>{protects.push(h.protect=createProtect({
  ask:async(info,submit)=>{for(;;){const values=h.answers.shift();if(!values)return null;try{const result=await submit(values);if(!result.error)return result.value;h.errors.push(result.error);}catch(error){h.errors.push(error.message);}}},
  nmFiles:{sessions:nmFiles.sessions,projectSessions:nmFiles.projectSessions,recoverer:nmFiles.recoverer,onEarlier:nmFiles.onEarlier},notesStore:store,retryMs:200,
  moved:(from,to)=>service.moved(from,to),relocate:(...args)=>service.relocate(...args),workFolders:()=>service.workFolders(),userData:()=>home,
 }));};h.renew();   // also what a new start of NoteMind has
 service.onMoved((from,to,{late}={})=>store.rename(from,to,{late}));
 store.leaving=()=>service.leaving();store.recoveryFolders=()=>service.recoveryFolders();
 store.placed=doc=>{const at=doc.path&&nmproject.parseNotePath(doc.path);return at?{...doc,path:nmproject.notePath(h.protect.where(at.file),at.id)}:doc;};
 h.answer=async(file,answer)=>{h.answers=[answer];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);return done?.file||file;};
 t.after(async()=>{
  t.mock.restoreAll();
  // A library that was held is sealed again some time later (protect.cjs sealLater), and a move that waited for it is finished (projects.cjs): what of
  // that is under way writes the library's index last, long after what a test looks at.
  await Promise.all(protects.map(protect=>protect.stop()));for(let last;last!==store.pending;)await (last=store.pending)?.catch(()=>{});
  await nmFiles.projectSessions().closeAll().catch(()=>{});await nmFiles.sessions().closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});});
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
 free();for(let n=0;n<2400&&journals(h).length;n++)await new Promise(done=>setTimeout(done,50));assert.deepEqual(journals(h),[]);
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
 for(let n=0;n<1200&&fs.existsSync(path.join(h.store.recoveryRoot,doc.id+'.wm'));n++)await new Promise(done=>setTimeout(done,100));
 assert.ok(refused>2);assert.deepEqual(await drafts(h.store),['typed before a crash']);
});
test('a file that gets its password elsewhere while it is open keeps what is typed, also through a crash',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,doc}=await unsaved(h,kind,'saved words'),session=()=>h.store.session({tabs:[{id:doc.id,path:doc.path,visual:true}],active:doc.id});await session();
  const outside=await seal.create('pw');await seal.rewrite(file,outside);seal.uncover(file);zipDropped(file);seal.forgetAll();
  let {recoveryId}=await h.store.copyState(path.join(h.store.recoveryRoot,doc.id));   // a tab names the copy its text comes from; without that the copy is another's, and is kept
  for(const text of ['typed after the sync','typed after the sync, twice']){const kept=await h.store.draft({...doc,text,dirty:true,recoveryId});assert.notEqual(kept.sealed,true);recoveryId=kept.recoveryId;}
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
const until=async done=>{for(let n=0;n<2400&&!await done();n++)await new Promise(resolve=>setTimeout(resolve,50));};
for(const later of ['a moment later','when the app starts again'])test('a password set while the library is held: what it kept of the text goes '+later,async t=>{
 const h=await setup(t),file=path.join(h.folder,'Single.nm'),id=randomUUID(),doc={id,path:file,text:'quetzal one',meta:{pinned:true},assets:{}},again=later!=='a moment later';
 await nmdoc.write({id,text:'quetzal one',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});const {id:record}=await h.store.register(doc,{meta:doc.meta});
 for(const text of ['quetzal two','quetzal three'])await h.store.version({...doc,id:record,text},'Saved');await h.store.draft({...doc,id:record,dirty:false});
 let armed=false;const rewrite=seal.rewrite;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);armed=true;return result;});
 busyLibrary(t,h.store,()=>armed,again?Infinity:1);
 h.answers=[set];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);assert.equal(done.action,'set');assert.match(done.warning,/library was busy/);assert.ok(await seal.sealedId(file));
 const library=path.join(h.home,'notes-library'),kept=()=>[...holds(library,'quetzal'),...holds(path.join(h.home,'note-recovery'),'quetzal')];
 if(again){
  assert.ok(kept().length);await h.protect.stop();t.mock.restoreAll();   // the library is held until the end: the last try at quitting fails too
  // Nothing of it writes after that: the retry would work into the next start, and into the folder this test removes.
  const sealed=t.mock.method(h.store,'seal');await new Promise(resolve=>setTimeout(resolve,500));assert.equal(sealed.mock.callCount(),0);t.mock.restoreAll();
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
// `h.dialog`: its message boxes, for a test in which one is expected.
function mainSave(h){
 const source=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),start=source.indexOf('const documentWrites=new Map();'),code=source.slice(start,source.indexOf("ipcMain.handle('save',",start));
 const {keyPath,physicalPath}=require('../src/main/path-key.cjs'),load=require('node:module').createRequire(require.resolve('../src/main/main.cjs')),protect={...load('./protect.cjs'),...h.protect};
 return require('node:vm').runInNewContext(code+'\n({saveDocument})',{fs:fsp,path,keyPath,physicalPath,nmFiles,notesStore:h.store,notesIPC:{send(){}},notice(){},win:null,get dialog(){return h.dialog;},projectService:h.service,require:name=>name==='./protect.cjs'?protect:load(name)});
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
 // As Explorer and Finder copy: with the file's time, whose millisecond is part of its revision. copyFile keeps it only on Windows.
 await fsp.copyFile(file,copy);const time=(Math.floor((await fsp.stat(file)).mtimeMs)+.5)/1000;await fsp.utimes(copy,time,time);
 const at=nmproject.notePath(copy,doc.id),kept=await h.store.draft({...doc,path:at,text:'typed in the copy',dirty:true});assert.notEqual(kept.id,doc.id);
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
 const questions=[];h.dialog={showMessageBox:async(...args)=>{questions.push(args.at(-1).title);return {response:0};}};   // the password of the file is not entered: Save Unprotected
 const saved=await saveDocument({...tab,text:'saved words and typed ones',saveInto:h.folder,title:'Mine',dirty:true},true,false);assert.equal(saved.path,to);assert.notEqual(saved.id,tab.id);assert.deepEqual(copiesOf(h.store),[saved.id]);assert.deepEqual(await drafts(h.store),[]);
 assert.deepEqual(questions,['Save Without Password']);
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

// ----- what a third review found in the checks of 3.6.0 -----
// As mainSave, with the file the Save As window returns.
function mainSaveAs(h){
 const source=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),start=source.indexOf('const documentWrites=new Map();'),code=source.slice(start,source.indexOf("ipcMain.handle('save',",start));
 const {keyPath,physicalPath}=require('../src/main/path-key.cjs'),load=require('node:module').createRequire(require.resolve('../src/main/main.cjs')),protect={...load('./protect.cjs'),...h.protect};
 const dialog={showSaveDialog:async()=>({canceled:false,filePath:h.picked}),showMessageBox:async box=>{if(!h.press)throw Error('no question is expected');return {response:box.buttons.indexOf(h.press)};}};
 return require('node:vm').runInNewContext(code+'\n({saveDocument})',{fs:fsp,path,keyPath,physicalPath,nmFiles,notesStore:h.store,notesIPC:{send(){}},notice(){},win:null,dialog,Buffer,digest:bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex'),projectService:h.service,require:name=>name==='./protect.cjs'?protect:load(name)});
}
const textOf=async file=>{const session=await nmFiles.sessions().open(file);return (await session.document()).text;};
// A protected Notepad or project note that this window has open, with its password given here.
async function openedProtected(h,kind){
 let {file,tab}=await opened(h,kind);h.answers=[set];const done=await h.protect.manage(file);assert.deepEqual(h.errors,[]);file=done.file||file;
 if(kind==='note')tab.path=nmproject.notePath(file,tab.id);
 const session=await (kind==='note'?nmFiles.projectSessions():nmFiles.sessions()).open(file),note=kind==='note'?await session.openNote(tab.id):session;
 tab={...tab,sealed:true,revision:done.revision||note.revision};await h.store.draft({...tab,dirty:false});
 return {file,tab,salt:await seal.sealedId(file)};
}
test('Save As over a protected file that is open in another tab saves, and that file keeps its own password',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{tab,salt}=await openedProtected(h,kind),{saveDocument}=mainSaveAs(h),target=path.join(h.folder,'Target.nm'),id=randomUUID();
  await nmdoc.write({id,text:'target words',meta:{},assets:{}},target,{workRoot:path.join(h.dir,'w')});const own=await seal.create('two');await seal.rewrite(target,own);
  const open=await nmFiles.sessions().open(target);assert.equal((await open.document()).text,'target words');   // its tab
  h.picked=target;const saved=await saveDocument({...tab,title:'Source',text:'source words, edited',dirty:true},true,false);
  assert.equal(saved?.path,target,kind);assert.equal(await seal.sealedId(target),own,kind+': the password of the target');assert.notEqual(own,salt);
  await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();zipDropped(target);
  assert.equal(await textOf(target),'source words, edited',kind);assert.equal(await seal.sealedId(target),own,kind+': after its working copy was packed');
 }
});
test('a protected Notepad saved unprotected as a new file of another kind has no lock from then on',async t=>{
 for(const kind of ['Notepad','note'])for(const name of ['Plain.md','Plain.txt']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),{saveDocument}=mainSaveAs(h),target=path.join(h.folder,name),what=kind+' as '+name;
  h.picked=target;h.press='Save Unprotected';const saved=await saveDocument({...tab,title:'Source',text:'plain words',dirty:true},true,false);
  assert.deepEqual([saved.path,saved.sealed],[target,false],what);assert.equal(fs.readFileSync(target,'utf8'),'plain words',what);
  assert.equal((await h.store.record(saved.id)).text,'plain words',what);assert.equal(await seal.sealedId(file),salt,what+': the file it came from keeps its password');
 }
});
test('a protected Notepad saved as another .nm keeps its lock, whether the file is there yet or not',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),{saveDocument}=mainSaveAs(h);
  h.picked=path.join(h.folder,'Copy.nm');const saved=await saveDocument({...tab,title:'Source',text:'quetzal words',dirty:true},true,false);
  assert.equal(saved.sealed,true,kind);assert.equal(await seal.sealedId(h.picked),salt,kind);assert.deepEqual(holds(h.home,'quetzal'),[],kind);
  // Not there and no key left: nothing says that it has no password.
  await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();seal.forgetAll();
  for(const name of ['New.nm','New.wm','New.nmpr'])for(const at of name.endsWith('.nmpr')?[path.join(h.folder,name),nmproject.notePath(path.join(h.folder,name),randomUUID())]:[path.join(h.folder,name)])
   assert.equal((await h.store.register({id:randomUUID(),path:at,text:'words',meta:{},assets:{},sealed:true})).sealed,true,at);
  assert.equal((await h.store.register({...tab,path:tab.path,text:'words'})).sealed,true,kind+': locked');
 }
});
test('a protected tab that the eight-hour lock kept leaves nothing in the clear when its file is away or renamed',async t=>{
 const versions=h=>fs.existsSync(path.join(h.store.root,'versions'))?fs.readdirSync(path.join(h.store.root,'versions')):[];
 for(const what of ['away','renamed','held']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,'Notepad'),to=path.join(h.folder,'Renamed.nm'),typed={...tab,text:'quetzal typed',dirty:true};
  await nmFiles.sessions().closeAll();seal.forget(salt);zipDropped(file);   // the eight hours ended: the tab stays, covered, and no key is left
  if(what==='away')await fsp.rename(file,path.join(h.dir,'Gone.nm'));
  if(what==='renamed'){await fsp.rename(file,to);await h.store.rename(file,to);typed.path=to;}
  if(what==='held'){const real=fs.openSync;t.mock.method(fs,'openSync',(target,...rest)=>{if(path.resolve(String(target))===file)throw Object.assign(Error('EBUSY: resource busy or locked'),{code:'EBUSY'});return real(target,...rest);});}
  const kept=await h.store.draft(typed);assert.equal(kept.sealed,true,what);assert.deepEqual(copiesOf(h.store),[],what);
  await h.store.version(typed,'Before reloading newer file');assert.deepEqual(versions(h),[],what);
  assert.deepEqual(holds(h.home,'quetzal'),[],what);assert.equal((await h.store.record(kept.id)).text,'',what);
  t.mock.restoreAll();
  // A Notepad that never was protected and takes that name is listed as ever.
  if(what==='away'){const plain=await h.store.draft({id:randomUUID(),path:file,text:'plain words',meta:{},assets:{},dirty:true});assert.notEqual(plain.sealed,true);assert.equal((await h.store.record(plain.id)).text,'plain words');}
 }
});
test('a protected file that took another name in the app goes on taking autosaves, and nothing typed is written in the clear',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab}=await openedProtected(h,kind),{saveDocument}=mainSave(h),to=path.join(h.dir,'Documents 2026'),moved=path.join(to,path.basename(file)),at=kind==='note'?nmproject.notePath(moved,tab.id):moved;
  // The folder is renamed in the sidebar (main.cjs rename-entry).
  const settled=await nmFiles.settleOpenCopies(h.folder,{reopen:true});await fsp.rename(h.folder,to);await h.store.rename(h.folder,to);await nmFiles.reopenMoved(settled,h.folder,to);
  const typed={...tab,path:at,text:'quetzal typed',dirty:true};delete typed.revision;
  const kept=await h.store.draft(typed);assert.equal(kept.sealed,true,kind);assert.deepEqual(copiesOf(h.store),[],kind+': no copy in the clear before the autosave');
  const saved=await saveDocument(typed,false,true);assert.match(saved.text,/quetzal typed/,kind);
  assert.deepEqual(holds(h.home,'quetzal'),[],kind);assert.deepEqual(holds(to,'quetzal'),[],kind);
 }
});
test('after the eight hours an autosave says that the file is locked, and another password is told only when there is one',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),{saveDocument}=mainSave(h),typed={...tab,text:'quetzal typed',dirty:true};
  await outside(file,'two','pw');await assert.rejects(saveDocument(typed,false,true),{code:'SEAL_LOCKED',message:/got a new password outside this window/},kind);
  await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();seal.forget(salt);   // the lock: protect.cjs
  await assert.rejects(saveDocument(typed,false,true),{code:'SEAL_LOCKED',message:/^".+" is locked\.$/},kind);
  assert.deepEqual(holds(h.home,'quetzal'),[],kind);
 }
});
test('a tab that the eight-hour lock kept is not shown again while its file is away, and asks for the password once it is back',async t=>{
 const h=await setup(t),{file,salt}=await openedProtected(h,'Notepad'),off=path.join(h.dir,'Gone.nm');await nmFiles.sessions().closeAll();
 await fsp.rename(file,off);assert.equal(await h.protect.verify(file),true,'locked in place while its password still holds: as before');
 seal.forget(salt);   // the eight hours ended, the tab stays covered (renderer/protect.js)
 await assert.rejects(h.protect.verify(file),/^Error: "Open" cannot be unlocked while its file is not there\. Closing this tab can lose its last changes\.$/);
 await fsp.rename(off,file);h.answers=[];assert.equal(await h.protect.verify(file),false,'the password window was closed');
 h.answers=[{password:'pw'}];assert.equal(await h.protect.verify(file),true);assert.deepEqual(h.errors,[]);
 // A file that lost its password elsewhere is shown without a question, as before.
 const plain=path.join(h.folder,'Plain.nm');await nmdoc.write({id:randomUUID(),text:'plain words',meta:{},assets:{}},plain,{workRoot:path.join(h.dir,'w')});assert.equal(await h.protect.verify(plain),true);
});

test('a file opened again with the password it got elsewhere is still the document its tab holds',async t=>{
 for(const before of [null,'pw']){
  const h=await setup(t),{file,note,tab}=before?await openedProtected(h,'Notepad').then(async made=>({...made,note:nmFiles.sessions().get(made.file)})):await opened(h,'Notepad'),revision=tab.revision||note.revision;
  assert.ok(note.owns(revision));await outside(file,'two',before);assert.equal(await seal.unlock(file,'two'),true);
  const again=await nmFiles.sessions().open(file);assert.notEqual(again,note,'made anew with the key of the file');assert.equal(seal.coverOf(again.folder),await seal.sealedId(file));
  assert.equal(again.owns(revision),true,(before?'another':'a first')+' password: the revision of the tab is known');
  assert.notEqual(await nmFiles.sessions().revisionCheck(file,revision),null);
 }
});
test('a Notepad saved over a protected file leaves no draft with its words',async t=>{
 const h=await setup(t),{saveDocument}=mainSaveAs(h),target=path.join(h.folder,'Target.nm'),draft={id:randomUUID(),path:null,text:'quetzal words',meta:{},assets:{},dirty:true};
 await nmdoc.write({id:randomUUID(),text:'target words',meta:{},assets:{}},target,{workRoot:path.join(h.dir,'w')});const own=await seal.create('two');await seal.rewrite(target,own);
 await h.store.register({path:target,text:'',assets:{}});   // the library lists it (notes-ipc.cjs scan)
 await h.store.draft(draft);assert.deepEqual(await drafts(h.store),['quetzal words']);
 h.picked=target;const saved=await saveDocument({...draft,title:'Quetzal'},true,false);assert.equal(saved?.path,target);assert.equal(await seal.sealedId(target),own);
 assert.deepEqual(await drafts(h.store),[]);assert.deepEqual(copiesOf(h.store),[]);assert.deepEqual(holds(h.home,'quetzal'),[]);
 await nmFiles.sessions().closeAll();zipDropped(target);assert.equal(await textOf(target),'quetzal words');
});
// The person's answers in Save As: the password that is entered (null: its window is closed), and the button of the question.
function answering(h,password,button){
 const boxes=[];h.answers=password?[{password}]:[];h.errors.length=0;
 h.dialog={showSaveDialog:async()=>({canceled:false,filePath:h.picked}),showMessageBox:async(...args)=>{const box=args.at(-1);boxes.push(box);assert.ok(box.buttons.includes(button),'no question is expected: '+box.message);return {response:box.buttons.indexOf(button)};}};
 return boxes;
}
test('Save As of a protected note asks for a password that is not known here, and writes nothing without one unasked',async t=>{
 for(const kind of ['Notepad','note'])for(const what of ['cancelled','as Markdown','right','unprotected','gone']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),name=kind+', '+what,to=path.join(h.dir,'Documents 2026'),moved=path.join(to,path.basename(file)),out=path.join(h.dir,'out');await fsp.mkdir(out);
  // Another computer changes the password, and the folder is then renamed in the sidebar (main.cjs rename-entry): no key is known for the new path.
  await outside(file,'two','pw');const settled=await nmFiles.settleOpenCopies(h.folder,{reopen:true});await fsp.rename(h.folder,to);await h.store.rename(h.folder,to);await nmFiles.reopenMoved(settled,h.folder,to);
  if(what==='gone'){await fsp.rm(moved);seal.forget(salt);}
  assert.equal(seal.coverOf(moved),null,name);
  const typed={...tab,path:kind==='note'?nmproject.notePath(moved,tab.id):moved,title:'Mine',text:'quetzal typed',dirty:true};assert.equal((await h.store.draft(typed)).sealed,true,name);
  h.picked=path.join(out,what==='as Markdown'?'Mine.md':'Mine.nm');const boxes=answering(h,what==='right'?'two':null,what==='unprotected'?'Save Unprotected':what==='right'?null:'Cancel');
  const saved=await mainSave(h).saveDocument(typed,true,false);await nmFiles.sessions().closeAll();zipDropped(h.picked);
  if(what==='right'){assert.equal(await seal.sealedId(h.picked),await seal.sealedId(moved),name);assert.equal(saved.sealed,true,name);assert.deepEqual(boxes,[],name);}
  else{
   assert.deepEqual(boxes.map(box=>box.title),['Save Without Password'],name);
   if(what==='as Markdown')assert.equal(boxes[0].detail,'Only .nm files can be password protected.');else assert.match(boxes[0].detail,/^NoteMind does not have the password of "[^"]+", so the new file cannot be protected with it\.$/);
  }
  if(what==='unprotected'){assert.equal(await seal.sealedId(h.picked),null,name);assert.equal(saved.sealed,false,name);assert.equal(await textOf(h.picked),'quetzal typed',name);continue;}
  if(what!=='right'){assert.equal(saved,null,name);assert.deepEqual(fs.readdirSync(out),[],name);}
  assert.deepEqual([...await readable(h.home,'quetzal'),...await readable(to,'quetzal'),...await readable(out,'quetzal')],[],name);assert.deepEqual(copiesOf(h.store),[],name);
 }
});
test('a protected Notepad that is restored under another name stays protected, and so does a copy of it',async t=>{
 for(const what of ['file','folder','no key']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,'Notepad'),bin=path.join(h.dir,'bin'),elsewhere=new NotesStore(h.store.root,path.join(h.home,'other-recovery'));await fsp.mkdir(bin);
  // Another window deletes it (its own process), and it comes back under another name here. The tab follows.
  const source=what==='folder'?h.folder:file,item=await elsewhere.captureDeleted(source);await fsp.rename(source,path.join(bin,'it'));await elsewhere.finishDeleted(item);
  if(what==='no key'){await nmFiles.sessions().closeAll();seal.forget(salt);}
  const target=what==='folder'?path.join(h.dir,'Documents old'):path.join(h.folder,'Old.nm');await h.store.restoreDeleted(item.id,target);
  const at=what==='folder'?path.join(target,path.basename(file)):target,typed={...tab,path:at,title:'Mine',text:'quetzal typed',dirty:true};assert.equal(await seal.sealedId(at),salt,what);
  const kept=await h.store.draft(typed);assert.equal(kept.sealed,true,what);assert.deepEqual(copiesOf(h.store),[],what);assert.equal((await h.store.record(kept.id)).title,path.basename(at,'.nm'),what);
  h.picked=path.join(h.dir,'Mine.nm');const boxes=answering(h,what==='no key'?'pw':null,null),saved=await mainSave(h).saveDocument({...typed,...kept,text:typed.text},true,false);
  assert.deepEqual(boxes,[],what);assert.equal(await seal.sealedId(h.picked),salt,what);await nmFiles.sessions().closeAll();zipDropped(h.picked);assert.equal(await textOf(saved.path),'quetzal typed',what);
  assert.deepEqual(await readable(h.home,'quetzal'),[],what);
 }
});
// Text of a protected file that is gone, typed since. `next` is a new start of NoteMind: no key is known, and what the window asks is answered.
async function goneFile(t,kind){
 const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),away=path.join(h.dir,'elsewhere.bin'),group=kind==='note'?nmFiles.projectSessions():nmFiles.sessions();
 await mainSave(h).saveDocument({...tab,text:'quetzal typed',dirty:true},false,true);await fsp.rename(file,away);
 h.quit=async choice=>{h.asked.length=0;h.choice=choice;return nmFiles.offerKept((await group.closeAll()).kept);};
 h.next=async(choice,answers=[])=>{seal.forgetAll();zipDropped(file);h.renew();h.asked.length=0;h.choice=choice;h.answers=answers;h.errors.length=0;return (await nmFiles.recoverer().startup()).filter(result=>result.status!=='unreadable');};
 h.saved=async()=>{const at=h.saveTo;assert.equal(await seal.sealedId(at),salt,kind);zipDropped(at);if(kind==='Notepad')return textOf(at);const {archive,catalog}=await nmproject.readContainer(at);await archive.close();const session=await nmFiles.projectSessions().open(at);return (await session.openNote([...catalog.notes.keys()][0])).readText();};
 h.clear=async()=>assert.deepEqual([...await readable(h.home,'quetzal'),...await readable(h.folder,'quetzal')],[],kind);
 h.saveTo=path.join(h.folder,kind==='note'?'Rescued.nmpr':'Rescued.nm');h.folders=()=>fs.readdirSync(path.join(h.home,'open')).length;
 return {h,file,away};
}
test('unsaved text of a protected file that is gone is offered when NoteMind closes, and the new file keeps the password',async t=>{
 for(const kind of ['Notepad','note']){
  const {h}=await goneFile(t,kind);const [result]=await h.quit('Save As…');assert.equal(result?.action,'saved',kind);
  assert.deepEqual(h.asked.length,1);assert.match(await h.saved(),/quetzal typed/,kind);await h.clear();
  assert.deepEqual(await h.next('Later'),[],kind);assert.deepEqual(h.asked,[],kind+': nothing is asked again');
 }
});
test('unsaved text of a protected file that is gone and was kept for the next start is offered there with its password',async t=>{
 for(const kind of ['Notepad','note']){
  const {h}=await goneFile(t,kind);await h.quit('Keep for Next Start');assert.equal(h.asked.length,1,kind);await h.clear();
  await h.next('Later');assert.equal(h.asked.length,1,kind);assert.match(h.asked[0],/^NoteMind kept unsaved changes to "/);assert.equal(h.folders(),1,kind);
  // The password window is closed, then a wrong one: nothing is lost, and the next start asks again.
  await h.next('Enter Password…');assert.equal(h.asked.length,1,kind);await h.next('Enter Password…',[{password:'wrong'}]);assert.deepEqual(h.errors,['Wrong password.'],kind);assert.equal(h.folders(),1,kind);
  await h.next(box=>box.buttons.includes('Enter Password…')?'Enter Password…':'Later',[{password:'pw'}]);assert.equal(h.asked.length,2,kind);assert.equal(h.folders(),1,kind);assert.equal(seal.anyKeys(),false,kind);await h.clear();
  const [result]=await h.next(box=>box.buttons.includes('Enter Password…')?'Enter Password…':'Save As…',[{password:'pw'}]);assert.equal(result.action,'saved',kind);
  assert.equal(await seal.unlock(h.saveTo,'pw'),true);assert.match(await h.saved(),/quetzal typed/,kind);await h.clear();
  assert.deepEqual(await h.next('Later'),[],kind);assert.deepEqual(h.asked,[],kind);
 }
});
test('Do Not Ask Again about a protected file that is gone deletes nothing: the text is offered when the file is back',async t=>{
 const {h,file,away}=await goneFile(t,'Notepad');await h.quit('Keep for Next Start');await h.next('Do Not Ask Again');await h.next('Later');assert.deepEqual(h.asked,[]);assert.equal(h.folders(),1);
 await fsp.rename(away,file);assert.equal(await seal.unlock(file,'pw'),true);h.choice='Recover';await nmFiles.recoverer().beforeOpen(file);assert.equal(h.asked.length,1);assert.match(await textOf(file),/quetzal typed/);
});
test('nothing is asked about a protected file whose drive is only away, and its text is offered once the file is back',async t=>{
 const {h,file,away}=await goneFile(t,'Notepad'),drive=path.parse(file).root,real=fsp.stat;
 const absent=t.mock.method(fsp,'stat',async(at,...rest)=>{if(at===drive||at==='/Volumes/Notes')throw Object.assign(Error('ENOENT: no such file or directory'),{code:'ENOENT'});return real(at,...rest);});
 if(process.platform!=='win32')t.mock.method(require('../src/main/file-presence.cjs'),'fileProbe',()=>async()=>'offline');
 assert.deepEqual(await h.quit('Keep for Next Start'),[]);assert.deepEqual(h.asked,[]);assert.deepEqual(await h.next('Later'),[]);assert.deepEqual(h.asked,[]);assert.equal(h.folders(),1);
 absent.mock.restore();t.mock.restoreAll();await fsp.rename(away,file);assert.deepEqual(await h.next('Later'),[]);assert.deepEqual(h.asked,[],'the file is back: it offers the text itself');
 assert.equal(await seal.unlock(file,'pw'),true);h.choice='Recover';await nmFiles.recoverer().beforeOpen(file);assert.equal(h.asked.length,1);assert.match(await textOf(file),/quetzal typed/);
});
// The files below `dir` in which `needle` can be read, also in an archive that holds it compressed. A protected file is read as it is on disk.
async function readable(dir,needle){
 const zip=require('../src/archive/nm-zip.cjs'),found=new Set(holds(dir,needle));
 for(const file of everyFile(dir))try{const archive=await zip.openArchive(fs.readFileSync(file));for(const entry of archive.entries)if((await zip.readEntry(archive,entry)).includes(needle))found.add(file);}catch{}
 return [...found];
}
const inLibrary=(h,name='')=>path.join(h.store.root,'deleted',name);
async function deleteAndRestore(h,source,to){const item=await h.store.captureDeleted(source);await fsp.rename(source,path.join(h.dir,'bin-'+item.id));await h.store.finishDeleted(item);assert.equal(fs.existsSync(item.saved),true);await h.store.restoreDeleted(item.id,to);return item;}
test('the copy of a deleted note goes once it is restored, and nothing in the library can be read after it gets a password',async t=>{
 for(const what of ['Notepad','note','folder','another name']){
  const h=await setup(t),{file,note,session,tab}=await opened(h,what==='note'?'note':'Notepad');await note.applyDocument({...tab,text:'quetzal words'});await session.pack();await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();zipDropped(file);
  await h.store.register({...tab,text:'quetzal words'});assert.ok((await readable(h.folder,'quetzal')).length,'the search finds what an archive holds');
  const to=what==='another name'?path.join(h.folder,'Other.nm'):undefined,item=await deleteAndRestore(h,what==='folder'?h.folder:file,to),at=to||file;
  assert.equal(fs.existsSync(item.saved),false,what);assert.deepEqual(await h.store.deleted(),[],what);assert.equal((await h.store.readIndex()).deletedPurges,undefined,what);
  h.answers=[set];const done=await h.protect.manage(at);assert.deepEqual(h.errors,[]);await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();
  assert.ok(await seal.sealedId(done.file||at),what);assert.deepEqual(await readable(h.home,'quetzal'),[],what);assert.deepEqual(await readable(h.folder,'quetzal'),[],what);
 }
 const h=await setup(t),id=randomUUID();await h.store.draft({id,path:null,text:'quetzal draft',meta:{},assets:{},dirty:true});
 await h.store.restoreDeleted(await h.store.deleteDraft(id));assert.deepEqual(fs.readdirSync(inLibrary(h)),[]);assert.equal((await h.store.loadDraft(id)).text,'quetzal draft');
});
test('a restore that ends halfway, or whose list cannot be written, keeps the copy and its entry, and can be done again',async t=>{
 const real=fsp.cp,rename=fsp.rename;
 const faults={
  'one file, then an error':h=>t.mock.method(fsp,'cp',async(from,to)=>{await fsp.mkdir(to,{recursive:true});await fsp.copyFile(path.join(from,'Open.nm'),path.join(to,'Open.nm'));throw Object.assign(Error('no space left on device'),{code:'ENOSPC'});}),
  'one file, and no error':h=>t.mock.method(fsp,'cp',async(from,to)=>{await fsp.mkdir(to,{recursive:true});await fsp.copyFile(path.join(from,'Open.nm'),path.join(to,'Open.nm'));}),
  'a file cut short':h=>t.mock.method(fsp,'cp',async(from,to,options)=>{await real(from,to,options);await fsp.truncate(path.join(to,'Open.nm'),20);}),
  'the list':h=>t.mock.method(fsp,'rename',async(from,to)=>{if(path.basename(to)==='index.json')throw Object.assign(Error('no space left on device'),{code:'ENOSPC'});return rename(from,to);}),
 };
 for(const [what,fault] of Object.entries(faults)){
  const h=await setup(t),{file}=await opened(h,'Notepad');await nmFiles.sessions().closeAll();await fsp.writeFile(path.join(h.folder,'Second.md'),'second words');
  const item=await h.store.captureDeleted(h.folder);await fsp.rename(h.folder,path.join(h.dir,'bin'));await h.store.finishDeleted(item);
  const broken=fault(h);await assert.rejects(h.store.restoreDeleted(item.id),/no space left|could not be restored completely\. It is still in Recently Deleted\.$/,what);broken.mock.restore();
  assert.deepEqual((await h.store.deleted()).map(({id})=>id),[item.id],what);assert.deepEqual(fs.readdirSync(item.saved).sort(),['Open.nm','Second.md'],what);assert.equal(await textOf(path.join(item.saved,'Open.nm')),'saved words',what);
  const again=path.join(h.dir,'Again');await h.store.restoreDeleted(item.id,again);assert.equal(await textOf(path.join(again,'Open.nm')),'saved words',what);assert.equal(fs.readFileSync(path.join(again,'Second.md'),'utf8'),'second words',what);assert.equal(fs.existsSync(item.saved),false,what);
 }
});
test('copies an earlier version left of a restored note cannot be read once that note has a password, and no other copy goes',async t=>{
 for(const kind of ['Notepad','note'])for(const listed of [true,false]){
  const h=await setup(t),{file,note,session,tab}=await opened(h,kind),name=kind+', '+(listed?'in the library':'not in it');await note.applyDocument({...tab,text:'quetzal words'});await session.pack();await nmFiles.sessions().closeAll();await nmFiles.projectSessions().closeAll();zipDropped(file);
  if(listed)await h.store.register({...tab,text:'quetzal words'});const ext=path.extname(file),other=path.join(h.dir,'Other.nm');await nmdoc.write({id:randomUUID(),text:'other words',meta:{},assets:{}},other,{workRoot:path.join(h.dir,'w')});
  const left=async(from,inside)=>{const at=inLibrary(h,randomUUID()),to=inside?path.join(at,inside):at;await fsp.mkdir(path.dirname(to),{recursive:true});await fsp.copyFile(from,to);return to;};
  const single=await left(file),folder=await left(file,path.join('Sub','Mine'+ext)),beside=path.join(path.dirname(folder),'Other.nm');await fsp.copyFile(other,beside);const foreign=await left(other),notOurs=inLibrary(h,'Mine'+ext);await fsp.copyFile(file,notOurs);
  // Still in Recently Deleted: an older one of the same note, which can be restored.
  const older=path.join(h.dir,'Older'+ext);await fsp.copyFile(file,older);const entry=await h.store.captureDeleted(older);await h.store.finishDeleted(entry);
  h.answers=[set];const {file:at=file}=await h.protect.manage(file)||{};assert.deepEqual(h.errors,[],name);assert.equal(fs.existsSync(single),true,name+': it may belong to a delete that is under way in another window');
  h.store.leftAfterMs=0;await h.store.seal(at);assert.ok(await seal.sealedId(at),name);
  assert.deepEqual([single,folder].filter(copy=>fs.existsSync(copy)),[],name);assert.deepEqual([beside,foreign,notOurs,entry.saved].filter(copy=>!fs.existsSync(copy)),[],name);
  await h.store.restoreDeleted(entry.id,path.join(h.dir,'Back'+ext));assert.ok((await readable(h.dir,'quetzal')).includes(path.join(h.dir,'Back'+ext)),name);
 }
});
// A protected note saved without a password, on purpose. The disk is full when the file is put in place.
const DOT='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
test('Save Unprotected that cannot write its file leaves nothing of a protected note readable, and the target as it was',async t=>{
 const targets=['new.md','listed.md','unlisted.md','listed.txt','unlisted.txt','new.nm','listed.nm','open.nm','version1.nm','readonly.md','readonly.nm'];
 for(const kind of ['Notepad','note'])for(const target of targets){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),name=kind+', '+target,out=path.join(h.dir,'out'),to=path.join(out,target),ext=path.extname(to),state=target.slice(0,-ext.length);await fsp.mkdir(out);
  const {saveDocument}=mainSaveAs(h),picture=ext==='.txt'?{}:{'assets/p.png':DOT};h.picked=to;h.press='Save Unprotected';
  if(state!=='new'){if(state==='version1')await fsp.writeFile(to,require('./helpers/nm-version1.cjs').writeVersion1('other words\n',{},{id:randomUUID()}));else if(ext==='.nm')await nmdoc.write({id:randomUUID(),text:'other words',meta:{},assets:{}},to,{workRoot:path.join(h.dir,'w')});else await fsp.writeFile(to,'other words\n');}
  const own=['new','unlisted','version1'].includes(state)?null:await h.store.register({...(ext==='.nm'?{id:(await nmdoc.read(to)).id}:{}),path:to,text:'other words\n',assets:{}});
  if(state==='open'){const session=await nmFiles.sessions().open(to);await session.applyDocument({...await session.document(),text:'other words, and more'});}
  // Its password is not known here any more, or a .nm would keep it.
  if(ext==='.nm'){await fsp.rename(file,file+'.away');seal.forget(salt);}
  const typed={...tab,title:'Quetzal title',text:'quetzal typed'+(ext==='.txt'?'':'\n\n![P](assets/p.png)'),assets:picture,dirty:true},records=async()=>JSON.stringify((await h.store.readIndex()).records),before=await records();
  const disk=()=>everyFile(out).map(at=>[path.relative(out,at),ext==='.nm'&&state==='open'?'':fs.readFileSync(at,'base64')]),there=disk(),rename=fsp.rename;let during=null;
  if(state==='readonly')await fsp.chmod(to,0o444);   // a real fault, not a made one
  const full=state==='readonly'?null:t.mock.method(fsp,'rename',async(from,at)=>{if(at!==to)return rename(from,at);during??=await readable(h.home,'quetzal');throw Object.assign(Error('no space left on device'),{code:'ENOSPC'});});
  await assert.rejects(saveDocument({...typed},true,false),state==='readonly'?/read only|not permitted|permission denied/:/no space left/,name);full?.mock.restore();
  if(full)assert.deepEqual(during,[],name+': also when NoteMind ends just then');assert.deepEqual([...await readable(h.home,'quetzal'),...await readable(h.home,'Quetzal'),...await readable(out,'quetzal')],[],name);
  assert.deepEqual(disk(),there,name);assert.deepEqual(fs.readdirSync(out).sort(),state==='new'?[]:[target],name);assert.equal(await records(),before,name);
  if(own)assert.equal(await h.store.loadDraft(own.id).catch(()=>null),null,name+': opening it shows the file');if(state==='open'){assert.equal(await textOf(to),'other words, and more',name);}
  // The note is still protected and unsaved, and the same save works once the file can be written.
  if(state==='readonly')await fsp.chmod(to,0o666);
  const kept=await h.store.draft({...typed});assert.equal(kept.sealed,true,name);assert.deepEqual(copiesOf(h.store),[],name);
  const saved=await saveDocument({...typed},true,false);assert.equal(saved.sealed,false,name);assert.equal(saved.path,to,name);assert.deepEqual([...saved.saveWarnings],[],name);assert.equal(await seal.sealedId(to),null,name);if(own)assert.equal(saved.id,own.id,name);
  const record=await h.store.record(saved.id);assert.match(record.text,/^quetzal typed/,name);assert.equal(record.path,to,name);if(state==='version1'||ext!=='.nm'&&state!=='new')assert.equal(record.versions[0].label,'Before save',name);
  if(ext==='.nm'){await nmFiles.sessions().closeAll();zipDropped(to);assert.match((await nmdoc.read(to)).text,/^quetzal typed/,name);const zip=require('../src/archive/nm-zip.cjs'),archive=await zip.openArchive(to),pictures=archive.entries.filter(entry=>/\.png$/.test(entry.name));try{assert.equal(pictures.length,1,name);assert.equal((await zip.readEntry(archive,pictures[0])).toString('base64'),DOT,name);}finally{await archive.close();}}
  else{assert.match(fs.readFileSync(to,'utf8'),/^quetzal typed/,name);assert.equal(everyFile(out).filter(at=>at.endsWith('.png')).length,ext==='.md'?1:0,name);}
  if(ext!=='.nm')assert.equal(await seal.sealedId(file),salt,name);
 }
});
test('the .nm that is saved without a password is made in a folder nobody can read, which goes afterwards',async t=>{
 const h=await setup(t),remove=fsp.rm,seen=[];t.mock.method(fsp,'rm',async(at,...rest)=>{if(path.basename(String(at)).startsWith('notemind-save-'))seen.push({at,files:everyFile(at).length,words:await readable(at,'quetzal')});return remove(at,...rest);});
 const bytes=await nmFiles.unprotectedBytes({id:randomUUID(),text:'quetzal words',meta:{},assets:{'assets/p.png':DOT}},{}),file=path.join(h.dir,'Made.nm');await fsp.writeFile(file,bytes);
 assert.equal((await nmdoc.read(file)).text,'quetzal words');assert.equal(seen.length,1);assert.ok(seen[0].files>0);assert.deepEqual(seen[0].words,[]);assert.equal(fs.existsSync(seen[0].at),false);assert.equal(seal.anyKeys(),false);
});
test('a folder is duplicated while a tab holds text of a note in it whose file is gone, and a refusal ends in one full stop',async t=>{
 const h=await setup(t),{file,note}=await opened(h,'Notepad'),beside=path.join(h.folder,'Beside.nm');await nmdoc.write({id:randomUUID(),text:'beside',meta:{},assets:{}},beside,{workRoot:path.join(h.dir,'w')});
 const other=await nmFiles.sessions().open(beside);await other.applyDocument({...await other.document(),text:'beside, edited'});await note.applyDocument({...await note.document(),text:'typed'});await fsp.rename(file,path.join(h.dir,'gone'));
 await nmFiles.packOpenCopies(h.folder);zipDropped(beside);assert.equal((await nmdoc.read(beside)).text,'beside, edited');assert.equal(note.hasUnpacked,true);assert.equal(typedIn(note),'typed');
 await nmdoc.write({id:randomUUID(),text:'another one',meta:{},assets:{}},file,{workRoot:path.join(h.dir,'w')});await assert.rejects(nmFiles.packOpenCopies(h.folder),/^Error: "Open\.nm" could not be saved before this change: The file was changed by something else\. Nothing was duplicated\.$/);
});
// ----- what was left of this area, also in 3.5.0 -----
test('text typed into a protected file that took another name outside NoteMind is offered when its password is given there',async t=>{
 for(const kind of ['Notepad','project']){
  const h=await setup(t),{file,folder,text}=await crashed(h,kind,'change'),ext=path.extname(file),copy=path.join(h.folder,'Copy'+ext),to=path.join(h.folder,'Sub','Moved'+ext),given=async at=>{seal.forgetAll();zipDropped(at);h.answers=[{password:'pw'}];await h.protect.open(at);assert.deepEqual(h.errors,[]);};
  // The next start: no key is held, so nothing could offer the text. While the file is where it was, a copy of it (with the same password) has nothing to do with it.
  await fsp.copyFile(file,copy);await given(copy);assert.deepEqual(h.asked,[],kind);assert.ok(fs.existsSync(folder),kind);
  await fsp.mkdir(path.dirname(to));await fsp.rename(file,to);
  h.choice='Later';await given(to);assert.equal(h.asked.length,1,kind);assert.match(h.asked[0],/unsaved changes to "Moved"/,kind);assert.ok(fs.existsSync(folder),kind+': kept for later');assert.equal(seal.coverOf(folder),null,kind);
  h.choice='Recover';await given(to);assert.equal(h.asked.length,2,kind);assert.equal(await text(to),'typed before the crash',kind);assert.equal(fs.existsSync(folder),false,kind);
  assert.ok(await seal.sealedId(to),kind+': still protected');assert.deepEqual(holds(h.dir,'typed before the crash'),[],kind);
 }
});
test('that text is offered too when the password was given for a copy of the file, and whatever opens the file meanwhile waits for the answer',async t=>{
 const h=await setup(t),{file,folder,text}=await crashed(h,'Notepad','change'),copy=path.join(h.folder,'Copy.nm'),to=path.join(h.folder,'Moved.nm');
 seal.forgetAll();zipDropped(file);await fsp.copyFile(file,copy);await fsp.rename(file,to);
 h.answers=[{password:'pw'}];await h.protect.open(copy);assert.deepEqual(h.asked,['NoteMind found unsaved changes to "Copy".'],'nobody can tell which of the two it is');await h.protect.open(copy);assert.equal(h.asked.length,1,'not asked again in this run');
 let second=null,early=null;h.meanwhile=async()=>{second=h.protect.open(to).then(()=>{early??=false;});await new Promise(done=>setTimeout(done,200));early??=true;};
 h.choice='Recover';await h.protect.open(to);await second;assert.equal(h.asked.length,2);assert.match(h.asked[1],/unsaved changes to "Moved"/);assert.equal(early,true,'the second request was still waiting');
 assert.equal(fs.existsSync(folder),false);assert.equal(await text(to),'typed before the crash');
 // Cancelling the password window later has nothing to tell the tabs.
 h.answers=[];assert.equal(await h.protect.manage(to),null);
});
// A crash would leave it in a working copy under a password that the file no longer asks for.
test('text typed after the password was taken off elsewhere is in the file at once, not only in the working copy',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,kind),{saveDocument}=mainSave(h),open=()=>(kind==='note'?nmFiles.projectSessions():nmFiles.sessions()).get(file);
  await seal.rewrite(file,null);seal.cover(file,salt);zipDropped(file);assert.equal(await seal.sealedId(file),null);   // another computer took it off; this window still has the key
  const saved=await saveDocument({...tab,text:'quetzal typed',dirty:true},false,true);assert.match(saved.text,/quetzal typed/,kind);
  assert.equal(open().hasUnpacked,false,kind+': nothing waits in the working copy');assert.equal(await seal.sealedId(file),salt,kind+': written as the timer writes it, with the password it had');
  assert.deepEqual(holds(h.dir,'quetzal'),[],kind);
  // While the file has its password, an autosave leaves the writing to the timer, as ever.
  await saveDocument({...tab,revision:saved.revision,text:'quetzal typed on',dirty:true},false,true);assert.equal(open().hasUnpacked,true,kind);
 }
});
test('text typed after the password was taken off elsewhere does not count as saved while the file does not take it',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab}=await openedProtected(h,kind),{saveDocument}=mainSave(h),group=kind==='note'?nmFiles.projectSessions():nmFiles.sessions(),session=group.get(file);
  const typed=async text=>{const doc={...tab,text,dirty:true},{recoveryId}=await h.store.draft(doc);return {...doc,recoveryId};};   // as the tab does (notes-core.js persist)
  // Another computer took it off and wrote something else.
  const far=new (kind==='note'?ProjectSessions:NmSessions)({workRoot:path.join(h.dir,'far'),...h.timers}),there=await far.open(file);
  await (kind==='note'?await there.openNote(tab.id):there).applyDocument({id:tab.id,text:'typed there',meta:{},assets:{}});await far.closeAll();const was=seal.coverOf(file);await seal.rewrite(file,null);seal.cover(file,was);zipDropped(file);
  for(const text of ['quetzal one','quetzal two']){await assert.rejects(saveDocument(await typed(text),false,true),{code:'TARGET_CHANGED'},kind+': '+text);assert.match(typedIn(kind==='note'?await session.openNote(tab.id):session),new RegExp(text));}
  // The text is in the encrypted working copy only, also after a Save that was answered with Decide Later: nobody has said that it may be in the clear.
  const kept=what=>{assert.deepEqual(holds(h.dir,'quetzal'),[],kind+what);assert.deepEqual(copiesOf(h.store),[],kind+what);};kept(': after the autosaves');
  group.resolveConflict=async()=>({action:'wait'});await saveDocument(await typed('quetzal later'),false,false).then(saved=>assert.equal(saved,null,kind),error=>assert.equal(error.decidedLater,true,kind));
  assert.equal((await h.store.draft({...tab,text:'quetzal typed on',dirty:true})).sealed,true,kind);kept(': after Decide Later');
  // Save asks which version it is to be.
  group.resolveConflict=async()=>({action:'overwrite'});const saved=await saveDocument(await typed('quetzal three'),false,false);assert.match(saved.text,/quetzal three/,kind);
  await group.closeAll();zipDropped(file);assert.deepEqual(fs.readdirSync(path.join(h.home,'open')),[],kind);
  const open=await group.open(file);assert.match(await (kind==='note'?await open.openNote(tab.id):open).readText(),/quetzal three/,kind);
 }
});
test('a protected tab that became an unsaved Notepad has a draft, and Save As takes it',async t=>{
 const h=await setup(t),{tab}=await openedProtected(h,'Notepad'),{saveDocument}=mainSave(h),doc={...tab,id:randomUUID(),path:null,revision:null,text:'typed since',dirty:true};delete doc.recoveryId;
 const kept=await h.store.draft(doc);assert.equal(kept.sealed,false);assert.deepEqual(copiesOf(h.store),[doc.id]);assert.equal((await h.store.loadDraft(doc.id)).text,'typed since');
 const saved=await saveDocument({...doc,...kept,saveInto:h.folder,title:'Mine'},true,false);assert.equal(path.basename(saved.path),'Mine.nm');assert.equal(await textOf(saved.path),'typed since');
});
// The drive the file is on stops answering, until `answer` is called.
function slowDrive(t,file){
 const real=fsp.open,ours=target=>typeof target==='string'&&path.resolve(target).toLowerCase()===file.toLowerCase();let answer;const gate=new Promise(done=>{answer=done;});
 const mock=t.mock.method(fsp,'open',async(target,...rest)=>{if(ours(target))await gate;return real(target,...rest);});
 return ()=>{answer();mock.mock.restore();};
}
const waitFor=async(what,test)=>{for(let n=0;n<4000;n++){if(await test())return;await new Promise(done=>setTimeout(done,30));}assert.fail(what);};
test('text typed into a protected note is in its working copy, encrypted, before a slow drive has said which password the project has',async t=>{
 for(const what of ['the same','another','none']){
  const h=await setup(t),{file,tab,salt}=await openedProtected(h,'note'),{saveDocument}=mainSave(h),session=nmFiles.projectSessions().get(file),note=await session.openNote(tab.id);await note.document();
  if(what==='another')await outside(file,'two','pw');
  if(what==='none'){await seal.rewrite(file,null);seal.cover(file,salt);zipDropped(file);}
  const answer=slowDrive(t,file);let ended=null;const saving=saveDocument({...tab,text:'quetzal typed',dirty:true},false,true).then(saved=>{ended='saved';return saved;},error=>{ended='refused';throw error;});saving.catch(()=>{});
  await waitFor(what+': the text waits for the drive',()=>/quetzal typed/.test(typedIn(note)));
  assert.equal(ended,null,what+': nothing says that it is saved');assert.deepEqual(holds(h.home,'quetzal'),[],what);answer();
  if(what==='another'){
   await assert.rejects(saving,{code:'SEAL_LOCKED',message:/got a new password outside this window\. Use Save to enter it\./});
   h.answers=[{password:'two'}];const saved=await saveDocument({...tab,text:'quetzal typed on',dirty:true},false,false);assert.match(saved.text,/quetzal typed on/);assert.deepEqual(h.errors,[]);
  }else assert.match((await saving).text,/quetzal typed/,what);
  if(what==='none')assert.equal(session.hasUnpacked,false,'in the file at once');
  await nmFiles.projectSessions().closeAll();zipDropped(file);assert.deepEqual(fs.readdirSync(path.join(h.home,'open')),[],what+': nothing is left behind');
  const open=await nmFiles.projectSessions().open(file);assert.match(await (await open.openNote(tab.id)).readText(),what==='another'?/quetzal typed on/:/quetzal typed/,what);
  assert.ok(await seal.sealedId(file),what);assert.deepEqual(holds(h.dir,'quetzal'),[],what);
 }
});
test('the text of a note without a password waits for a slow drive, and is not taken when the project got a password elsewhere',async t=>{
 const h=await setup(t),{file,note,tab}=await opened(h,'note'),{saveDocument}=mainSave(h);await note.document();await outside(file,'two');
 const answer=slowDrive(t,file),saving=saveDocument({...tab,text:'quetzal typed',dirty:true},false,true);saving.catch(()=>{});
 await new Promise(done=>setTimeout(done,700));assert.doesNotMatch(typedIn(note),/quetzal/);
 answer();await assert.rejects(saving,{code:'SEAL_LOCKED'});assert.doesNotMatch(typedIn(note),/quetzal/);assert.deepEqual(holds(h.dir,'quetzal'),[]);
});

// ----- a file of a project that is open in another program while the project's password changes elsewhere -----
// The project Open with a note and Report.txt, which another program has open: `shown` is the copy it saves into.
async function withReport(t){
 const h=await setup(t),{file,tab,salt}=await openedProtected(h,'note'),from=path.join(h.dir,'Report.txt');await fsp.writeFile(from,'as imported');
 const session=nmFiles.projectSessions().get(file),{files:[ref]}=await session.importPaths([from]),shown=await session.openFile(ref);await fsp.rm(from);
 const inFile=async()=>{const {archive}=await nmproject.readContainer(file);try{return (await require('../src/archive/nm-zip.cjs').readEntry(archive,archive.byName.get('files/'+ref))).toString();}finally{await archive.close();}};
 return {h,file,tab,salt,session,ref,shown,inFile};
}
// NoteMind ends at once and starts again; `password` is given for the file.
async function restart(h,session,file,password){
 await crash(session,nmFiles.projectSessions());seal.forgetAll();zipDropped(file);h.renew();h.asked.length=0;
 if(password!==null)assert.equal(await seal.unlock(file,password),true);return nmFiles.projectSessions().open(file);
}
test('what another program saves into a file of a project is offered after a restart, when the project got another password or lost it meanwhile',async t=>{
 for(const next of ['two',null]){
  const {h,file,session,shown,inFile}=await withReport(t),message='"Report.txt" as another program last had it is not in the project "Protected Project".',copy=path.join(h.dir,'Mine.txt');
  await session.pack();
  if(next)await outside(file,next,'pw');else{await seal.rewrite(file,null);zipDropped(file);}
  await fsp.writeFile(shown,'saved by the other program');
  // The earlier password is not known any more.
  let answer='Later';h.choice=box=>box.message.endsWith(EARLIER)?'Later':answer;const earlier='"Protected Project" '+EARLIER;
  let open=await restart(h,session,file,next);assert.deepEqual(h.asked,[earlier,message],String(next));assert.equal(await fsp.readFile(shown,'utf8'),'saved by the other program','kept for later');
  answer='Save As…';h.saveTo=copy;open=await restart(h,open,file,next);assert.deepEqual(h.asked,[earlier,message]);assert.equal(await fsp.readFile(copy,'utf8'),'saved by the other program');
  open=await restart(h,open,file,next);assert.deepEqual(h.asked,[earlier],'asked once');assert.equal(await inFile(),'as imported');
 }
});
test('what is answered for a copy of a project takes nothing from the project itself',async t=>{
 for(const answer of ['Do Not Ask Again','Save As…']){
  const {h,file,session,shown,inFile}=await withReport(t),copy=path.join(h.folder,'Copy of project.nmpr'),about=name=>'"Report.txt" as another program last had it is not in the project "'+name+'".';await session.pack();
  await fsp.copyFile(file,copy);await fsp.writeFile(shown,'saved by the other program');await crash(session,nmFiles.projectSessions());seal.forgetAll();zipDropped(file);
  // Both have the same id. The copy got another password elsewhere and is opened first: whose working folder it is cannot be told then.
  await outside(copy,'two','pw');const start=async()=>{await nmFiles.projectSessions().closeAll();seal.forgetAll();zipDropped(copy);h.renew();h.asked.length=0;assert.equal(await seal.unlock(copy,'two'),true);await nmFiles.projectSessions().open(copy);return h.asked.filter(text=>!text.endsWith(EARLIER));};
  h.saveTo=path.join(h.dir,'Mine.txt');h.choice=box=>box.message.endsWith(EARLIER)?'Later':box.buttons.includes(answer)?answer:'Use Unsaved Changes';
  assert.deepEqual(await start(),[about('Copy of project')],answer);assert.equal(await fsp.readFile(shown,'utf8'),'saved by the other program',answer);
  assert.deepEqual(await start(),[],answer+': asked once');
  if(answer==='Save As…'){assert.equal(await fsp.readFile(h.saveTo,'utf8'),'saved by the other program');await fsp.writeFile(shown,'saved there again');assert.deepEqual(await start(),[about('Copy of project')],'something else to be answered');}
  // The project itself, with the password it always had.
  const last=await fsp.readFile(shown,'utf8');h.asked.length=0;h.choice=box=>box.buttons.includes('Recover')?'Recover':'Use Unsaved Changes';
  assert.equal(await seal.unlock(file,'pw'),true);await nmFiles.projectSessions().open(file);assert.equal(await inFile(),last,answer);
 }
});
test('with the earlier password, what another program saved into a file of a project goes into the project',async t=>{
 for(const next of ['two',null]){
  const {h,file,tab,session,shown,inFile}=await withReport(t);await session.pack();
  if(next)await outside(file,next,'pw');else{await seal.rewrite(file,null);zipDropped(file);}
  await fsp.writeFile(shown,'saved by the other program');h.choice=box=>box.message.endsWith(EARLIER)?'Enter Password…':box.buttons.includes('Recover')?'Recover':'Use Unsaved Changes';h.answers=[{password:'pw'}];
  const open=await restart(h,session,file,next);assert.equal(h.asked.length,2,String(next));assert.deepEqual(h.errors,[]);assert.equal(await inFile(),'saved by the other program',String(next));
  assert.match(await (await open.openNote(tab.id)).readText(),/saved words/);assert.equal(!!await seal.sealedId(file),!!next);assert.equal(fs.existsSync(shown),false);
 }
});
test('a file of a project that another program did not change is not asked about after its password changed elsewhere',async t=>{
 const {h,file,session,shown}=await withReport(t);await session.pack();await outside(file,'two','pw');await fsp.writeFile(path.join(path.dirname(shown),'~$Report.txt'),'owner');
 await restart(h,session,file,'two');assert.deepEqual(h.asked.filter(text=>!text.endsWith(EARLIER)),[]);
});
test('text typed after the new password was given is found after a crash, also while another program has a file of the project open',async t=>{
 const {h,file,tab,session,shown,inFile}=await withReport(t),{saveDocument}=mainSave(h);await session.pack();await outside(file,'two','pw');
 h.answers=[{password:'two'}];let saved=await saveDocument({...tab,text:'quetzal one',dirty:true},false,false);assert.deepEqual(h.errors,[]);
 assert.equal(nmFiles.projectSessions().get(file),session,'the program goes on saving into this working copy');assert.equal(seal.coverOf(session.folder),await seal.sealedId(file));
 saved=await saveDocument({...tab,...saved,text:'quetzal two',dirty:true},false,true);assert.match(saved.text,/quetzal two/);await fsp.writeFile(shown,'saved by the other program');assert.equal(session.hasUnpacked,true);
 assert.deepEqual(holds(h.home,'quetzal'),[]);
 h.choice='Recover';const open=await restart(h,session,file,'two');assert.equal(h.asked.length,1);assert.match(h.asked[0],/^NoteMind found unsaved changes to /);
 assert.match(await (await open.openNote(tab.id)).readText(),/quetzal two/);assert.equal(await inFile(),'saved by the other program');assert.deepEqual(holds(h.home,'quetzal'),[]);
});
test('text typed into a file that got other content and another password elsewhere is found after a crash once that password was given',async t=>{
 for(const kind of ['Notepad','note']){
  const h=await setup(t),{file,tab}=await openedProtected(h,kind),{saveDocument}=mainSave(h),group=kind==='note'?nmFiles.projectSessions():nmFiles.sessions(),session=group.get(file),folder=session.folder;
  // Another computer saves the file and gives it another password.
  const far=new (kind==='note'?ProjectSessions:NmSessions)({workRoot:path.join(h.dir,'far'),...h.timers}),there=await far.open(file);
  await (kind==='note'?await there.openNote(tab.id):there).applyDocument({id:tab.id,text:'typed there',meta:{},assets:{}});await far.closeAll();zipDropped(file);await outside(file,'two','pw');
  h.answers=[{password:'two'}];await assert.rejects(saveDocument({...tab,text:'quetzal typed here',dirty:true},false,false),kind);
  assert.equal(seal.coverOf(folder),await seal.sealedId(file),kind+': under the password that is asked for');
  h.choice='Later';h.asked.length=0;await crash(session,group);seal.forgetAll();zipDropped(file);assert.equal(await seal.unlock(file,'two'),true);await (kind==='note'?group.open(file):nmFiles.recoverer().beforeOpen(file));
  assert.match(h.asked.join(),/^"[^"]+" changed on disk, and NoteMind also has unsaved changes to it\.$/,kind);assert.deepEqual(holds(h.dir,'quetzal'),[],kind);
 }
});
test('a working copy that could not take the new password at once is brought over the next time the file is saved',async t=>{
 const {h,file,tab,session}=await withReport(t),{saveDocument}=mainSave(h);await (await session.openNote(tab.id)).applyDocument({id:tab.id,text:'quetzal before',meta:{},assets:{}});await outside(file,'two','pw');const old=seal.coverOf(session.folder);
 const write=working.atomicWrite;let left=2;const mock=t.mock.method(working,'atomicWrite',async(...args)=>{if(args[0].startsWith(session.folder)&&!--left)throw Object.assign(Error('busy'),{code:'EBUSY'});return write(...args);});
 assert.equal(await seal.unlock(file,'two'),true);seal.cover(file,await seal.sealedId(file));assert.equal(await nmFiles.projectSessions().open(file),session);assert.equal(seal.coverOf(session.folder),old);
 assert.match(typedIn(await session.openNote(tab.id)),/quetzal before/,'still read, with both passwords known');mock.mock.restore();
 await saveDocument({...tab,text:'quetzal after',dirty:true},false,true);assert.equal(seal.coverOf(session.folder),await seal.sealedId(file));
 for(const name of ['working.json',path.join('notes',tab.id,'document.md')])assert.equal(await seal.sealedId(path.join(session.folder,name)),await seal.sealedId(file),name);
 assert.deepEqual(holds(h.home,'quetzal'),[]);
});

// ----- text left under a password that the file no longer has -----
const EARLIER='may have unsaved changes under its earlier password.';
// Text typed here and only in the working copy when NoteMind ended; then the password was changed to `next` elsewhere, or taken off (null).
async function leftUnder(t,kind,next){
 const h=await setup(t),{file,tab}=await openedProtected(h,kind),{saveDocument}=mainSave(h),group=kind==='note'?nmFiles.projectSessions():nmFiles.sessions(),session=group.get(file);
 await saveDocument({...tab,text:'quetzal typed',dirty:true},false,true);assert.equal(session.hasUnpacked,true);const folder=session.folder;await crash(session,group);seal.forgetAll();zipDropped(file);
 if(next)await outside(file,next,'pw');else{await seal.unlock(file,'pw');await seal.rewrite(file,null);}
 seal.forgetAll();zipDropped(file);
 // A start of NoteMind in which the file is opened; what it asked is in h.asked.
 const start=async(choice,answers=[])=>{h.renew();h.asked.length=0;h.choice=choice;h.answers=answers;await nmFiles.recoverer().startup();if(next)assert.equal(await seal.unlock(file,next),true);
  if(kind==='Notepad')await nmFiles.recoverer().beforeOpen(file);const open=await group.open(file);return (await (kind==='note'?await open.openNote(tab.id):open).readText()).trim();};
 const end=async()=>{await group.closeAll();seal.forgetAll();zipDropped(file);};
 return {h,file,tab,folder,start,end,name:path.basename(file,path.extname(file))};
}
test('text left by a crash under a password that was changed or removed elsewhere since is offered with the earlier password',async t=>{
 for(const kind of ['Notepad','note'])for(const next of ['two',null]){
  const what=kind+' '+next,{h,file,start,end,name,folder}=await leftUnder(t,kind,next);
  assert.equal(await start('Later'),'saved words',what);assert.deepEqual(h.asked,['"'+name+'" '+EARLIER],what);assert.ok(fs.existsSync(folder),what);
  if(kind==='Notepad'){await nmFiles.recoverer().beforeOpen(file);assert.equal(h.asked.length,1,what+': asked once in a run');}
  await end();
  const pick=box=>box.message.endsWith(EARLIER)?'Enter Password…':box.buttons.includes('Recover')?'Recover':'Use Unsaved Changes';
  assert.equal(await start(pick,[{password:'wrong'},{password:'pw'}]),'quetzal typed',what);assert.deepEqual(h.errors,['Wrong password.'],what);h.errors.length=0;assert.equal(h.asked.length,2,what);
  await end();assert.equal(await start('Later'),'quetzal typed',what);assert.deepEqual(h.asked,[],what);assert.equal(!!await seal.sealedId(file),!!next,what);
  if(next)assert.deepEqual(holds(h.home,'quetzal'),[],what);
  await end();assert.deepEqual(fs.readdirSync(path.join(h.home,'open')),[],what);
 }
});
test('once the earlier password was given, the text waits under the password of now, and nothing is in the clear before the user decides',async t=>{
 for(const kind of ['Notepad','note'])for(const next of ['two',null]){
  const what=kind+' '+next,{h,start,end}=await leftUnder(t,kind,next);
  assert.equal(await start(box=>box.message.endsWith(EARLIER)?'Enter Password…':'Later',[{password:'pw'}]),'saved words',what);assert.equal(h.asked.length,2,what);assert.deepEqual(holds(h.dir,'quetzal'),[],what);await end();
  const pick=box=>box.message.endsWith(EARLIER)?'Enter Password…':box.buttons.includes('Recover')?'Recover':'Use Unsaved Changes';
  assert.equal(await start(pick,next?[]:[{password:'pw'}]),'quetzal typed',what);assert.equal(h.asked.length,next?1:2,what);await end();
 }
});
test('the question about an earlier password can be turned off, and never touches the text of a copy',async t=>{
 const {h,file,folder,start,end}=await leftUnder(t,'Notepad','two'),copy=path.join(h.folder,'Copy.nm'),before=everyFile(folder).length;
 // Copy.nm was made of the file while that had the password "pw" and has another one since; its id is the same.
 await fsp.copyFile(file,copy);const now=fs.readFileSync(file);await seal.unlock(file,'two');await seal.rewrite(file,await seal.create('pw'));seal.forgetAll();zipDropped(file);
 h.renew();h.asked.length=0;h.choice='Enter Password…';h.answers=[{password:'pw'}];assert.equal(await seal.unlock(copy,'two'),true);await nmFiles.recoverer().beforeOpen(copy);
 assert.deepEqual(h.asked,['"Copy" '+EARLIER]);assert.equal(everyFile(folder).length,before,'it belongs to the other file, which is there');assert.equal(seal.coverOf(folder),null);
 seal.forgetAll();zipDropped(file);fs.writeFileSync(file,now);
 assert.equal(await start('Do Not Ask Again'),'saved words');assert.equal(h.asked.length,1);await end();
 assert.equal(await start('Later'),'saved words');assert.deepEqual(h.asked,[]);assert.ok(fs.existsSync(path.join(folder,'document.md')),'nothing is deleted');
});
test('the password window says when it is the earlier password that it asks for',async()=>{
 const code=fs.readFileSync(require.resolve('../src/renderer/password.js'),'utf8');
 for(const [info,title] of [[{mode:'unlock',name:'A',earlier:true},'Earlier password for “A”'],[{mode:'unlock',name:'A'},'Password for “A”'],[{mode:'set',name:'A'},'Set password for “A”']]){
  const parts={},$=id=>parts[id]||={style:{},addEventListener(){},focus(){},select(){}};
  await require('node:vm').runInNewContext(code,{document:{getElementById:$,querySelectorAll:()=>[],addEventListener(){}},window:{passwordWindow:{info:async()=>info,cancel(){}}}});
  assert.equal($('title').textContent,title);
 }
});
test('a protected Notepad saved beside its file, because the disk of the data folder is full, is nowhere in the clear',async t=>{
 const h=await setup(t),{saveBeside}=require('../src/archive/nm-save-beside.cjs'),id=randomUUID(),plain=path.join(h.folder,'Secret.nm');
 await nmFiles.sessions().save({id,text:'first',meta:{},assets:{}},plain,{pack:true});await nmFiles.sessions().closeAll();const file=await h.answer(plain,set);await nmFiles.sessions().closeAll();
 const session=await nmFiles.sessions().open(file),revision=session.revision,rm=fsp.rm,seen=[];
 t.mock.method(fsp,'rm',async(at,...rest)=>{if(/\.notemind-save-/.test(at)&&fs.existsSync(at)&&!/open/.test(path.relative(h.folder,at)))seen.push(everyFile(at).length,holds(at,'needle words').length);return rm(at,...rest);});
 const saved=await saveBeside({id,text:'first and needle words',meta:{},assets:{'assets/p.png':PNG},revision},file,{sessions:nmFiles.sessions()});t.mock.restoreAll();
 assert.ok(saved.packed);assert.ok(seen.length);assert.equal(seen.filter((_,at)=>at%2).reduce((sum,n)=>sum+n,0),0);assert.deepEqual(holds(h.dir,'needle words'),[]);assert.deepEqual(fs.readdirSync(h.folder),[path.basename(file)]);
 assert.equal(await seal.sealedId(file),seal.coverOf(file));assert.ok(seal.coverOf(file));const kept=await nmdoc.read(file,{assets:'inline'});assert.equal(kept.text,'first and needle words');assert.equal(kept.assets['assets/p.png'],PNG);
});
