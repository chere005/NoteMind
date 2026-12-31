'use strict';
// What the library keeps in the clear of a file that got its password while the library was held, when NoteMind ends before the next try: the next start
// deletes it without the file being opened (notes-store.cjs sealLeftovers, protect.cjs sealLeft). Nothing that was never saved is lost by it.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib'),{randomUUID}=require('node:crypto');
require('./helpers/plain-rename.cjs');
const seal=require('../src/archive/nm-seal.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),zip=require('../src/archive/nm-zip.cjs');
const {createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const set={password:'pw',confirm:'pw'},WORDS='quetzal-words',TITLE='Zyzzyva Plans',TAG='quokka-tag',DAY='2020-01-01T00:00:00.000Z';
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),until=async done=>{for(let n=0;n<1200;n++){if(await done())return;await pause(50);}assert.fail('It did not happen.');};
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
// The bytes of a file, and what they hold when they are compressed, as a whole or as the entries of an archive.
function layers(bytes){
 const found=[bytes];for(const open of [zlib.gunzipSync,zlib.inflateSync,zlib.brotliDecompressSync])try{found.push(open(bytes));}catch{}
 for(let at=bytes.indexOf('PK\x03\x04');at>=0;at=bytes.indexOf('PK\x03\x04',at+4))try{found.push(zlib.inflateRawSync(bytes.subarray(at+30+bytes.readUInt16LE(at+26)+bytes.readUInt16LE(at+28)),{finishFlush:zlib.constants.Z_SYNC_FLUSH}));}catch{}
 return found;
}
const NEEDLES={words:Buffer.from(WORDS),title:Buffer.from(TITLE),tag:Buffer.from(TAG),picture:PNG,'picture as text':Buffer.from(PNG.toString('base64'))};
const holding=dir=>everyFile(dir).flatMap(file=>{let bytes;try{bytes=fs.readFileSync(file);}catch(error){if(error.code==='ENOENT')return [];throw error;}const inside=layers(bytes);return Object.entries(NEEDLES).filter(([,needle])=>inside.some(bytes=>bytes.includes(needle))).map(([name])=>path.relative(dir,file)+': '+name);});

async function setup(t){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-left-'))),folder=path.join(dir,'Documents'),data=path.join(dir,'data');await fsp.mkdir(folder);await fsp.mkdir(data);
 nmFiles.configure({sessions:{workRoot:path.join(data,'open'),setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir},dialog:{showMessageBox:async()=>({response:0})}});
 const h={dir,folder,data,answers:[],late:[],logged:[]},stores=[];
 // A start of NoteMind. `keys`: the passwords given in the last run are still known, which only a test of unlocked files wants.
 h.start=async({keys=false,...options}={})=>{
  if(h.protect)await h.protect.stop();if(!keys)seal.forgetAll();
  // The process that wrote a move down is gone by then.
  const spaces=path.join(data,'workspaces');for(const name of fs.existsSync(spaces)?fs.readdirSync(spaces).filter(name=>/^moving-.*\.json$/.test(name)):[]){const at=path.join(spaces,name);fs.writeFileSync(at,JSON.stringify({...JSON.parse(fs.readFileSync(at,'utf8')),pid:2**30}));}
  h.service=require('../src/main/projects.cjs')(data,path.join(data,'workspaces'),undefined,{retryMs:60000});
  const store=h.store=new NotesStore(path.join(data,'notes-library'),path.join(data,'note-recovery')),service=h.service;stores.push(store);
  service.onMoved((from,to,{late}={})=>store.rename(from,to,{late}));store.leaving=()=>service.leaving();store.recoveryFolders=()=>service.recoveryFolders();
  h.protect=createProtect({ask:async(info,submit)=>{const values=h.answers.shift();return values?(await submit(values)).value:null;},nmFiles,notesStore:store,retryMs:60000,leftMs:50,userData:()=>data,log:line=>h.logged.push(line),late:message=>h.late.push(message),
   moved:(from,to)=>service.moved(from,to),relocate:(...args)=>service.relocate(...args),workFolders:()=>service.workFolders(),...options});
 };
 await h.start();
 t.after(async()=>{
  t.mock.restoreAll();await h.protect.stop();for(const store of stores)for(let last;last!==store.pending;)await (last=store.pending)?.catch(()=>{});
  await nmFiles.projectSessions().closeAll().catch(()=>{});await nmFiles.sessions().closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});
 });
 return h;
}
// From here on another window holds the library, until the function this returns is called.
function hold(t,store){const held=t.mock.method(store,'transaction',()=>Promise.reject(Object.assign(Error('This file is being saved in another window. Your draft is safe.'),{code:'NOTEMIND_LOCK_BUSY'})));return ()=>held.mock.restore();}
const textOf=more=>'# '+TITLE+'\n\n'+WORDS+more+'\n\n![p](assets/p.png)',meta={tags:[TAG]};
// A note the library knows well: its text, a recovery copy, two versions and a picture. Also the small copy of the picture on the screen.
async function used(h,doc,{dirty=false,text=textOf('')}={}){
 const {id}=await h.store.register({...doc,text:textOf('')},{meta});for(const more of [' one',' two'])await h.store.version({...doc,id,text:textOf(more)},'Saved');
 await h.store.draft({...doc,id,text,dirty});for(const at of [h.data,path.join(h.data,'workspaces','other')]){const copy=path.join(at,'Picture Cache','ab','copy.jpg');await fsp.mkdir(path.dirname(copy),{recursive:true});await fsp.writeFile(copy,PNG);}
 return id;
}
async function notepad(h,name='Single',options){
 const file=path.join(h.folder,name+'.nm'),doc={id:randomUUID(),path:file,meta,assets:{'assets/p.png':PNG.toString('base64')}};await nmdoc.write({...doc,text:textOf('')},file,{workRoot:path.join(h.dir,'w')});
 return {file,doc,id:await used(h,doc,options)};
}
async function project(h,name='Plans'){
 const {file}=await h.service.create(path.join(h.folder,name)),session=await nmFiles.projectSessions().open(file),note=await session.createNote({name:'Note'}),assets={'assets/p.png':PNG.toString('base64')};
 await (await session.openNote(note)).applyDocument({id:note,text:textOf(''),meta,assets});await nmFiles.projectSessions().closeAll();
 return {file,id:await used(h,{id:note,path:nmproject.notePath(file,note),meta,assets})};
}
// The password is set while the library is held, and NoteMind ends.
async function protectHeld(t,h,file,before=()=>{}){
 const rewrite=seal.rewrite;let release;const armed=t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);release=hold(t,h.store);return result;});
 h.answers=[set];const done=await h.protect.manage(file);assert.match(done.warning,/library was busy/);await before();await h.protect.stop();armed.mock.restore();release();return done.file||file;
}
// The file gets a password and NoteMind ends: all of it is still there, and a mark says so.
async function marked(h,file){const salt=await seal.create('pw');await h.store.whileSealing(file,()=>seal.rewrite(file,salt),salt);seal.forgetAll();zip.dropCached(file);}
// The same without the app: the library knows nothing of it.
async function outside(file){await seal.rewrite(file,await seal.create('pw'));seal.forgetAll();zip.dropCached(file);}
const record=async(h,id)=>(await h.store.readIndex()).records[id],drafts=async store=>Promise.all((await store.list()).filter(note=>!note.path).map(async note=>(await store.loadDraft(note.id)).text));

// A project that has the neutral name already is not moved, so no move that is finished later seals it on the way.
for(const [kind,make] of Object.entries({Notepad:notepad,project,'project that keeps its file name':h=>project(h,'Protected Project')}))test('a '+kind+' protected while the library was held: the next start deletes what was kept, before it is opened',async t=>{
 const h=await setup(t),{file,id}=await make(h);assert.ok(holding(h.data).length>5);
 const at=await protectHeld(t,h,file);assert.ok(await seal.sealedId(at));assert.ok(holding(h.data).some(line=>/words$/.test(line)),'the fault: it is all still there');
 await h.start();await h.service.recover();await h.protect.sealLeft?.();   // as main.cjs does
 assert.deepEqual(holding(h.data),[]);assert.deepEqual(everyFile(path.join(h.data,'notes-library','versions')),[]);
 const kept=await record(h,id);assert.equal(kept.sealed,true);assert.equal(kept.versions,undefined);assert.equal(seal.containerOf(kept.path),at);assert.equal(seal.anyKeys(),false);
});
test('a project whose records are still at the path it had is done when they have followed',async t=>{
 const h=await setup(t),{file,id}=await project(h),at=await protectHeld(t,h,file);assert.notEqual(at,file);
 await h.start({leftMs:20});await h.protect.sealLeft();assert.ok(holding(h.data).length);assert.match(h.logged.join(),/on its way/);
 await h.service.recover();await until(async()=>!(await record(h,id)).versions&&!holding(h.data).length);assert.equal((await record(h,id)).sealed,true);
});
test('the start tries again while the library is held, and a file that cannot be done does not stop the others',async t=>{
 const h=await setup(t),one=await notepad(h,'One'),two=await notepad(h,'Two');for(const {file} of [one,two])await marked(h,file);
 await h.start();const release=hold(t,h.store);await h.protect.sealLeft();assert.ok(holding(h.data).length);release();
 await until(()=>!holding(h.data).length);assert.ok((await record(h,one.id)).sealed&&(await record(h,two.id)).sealed);
 const three=await notepad(h,'Three'),four=await notepad(h,'Four');for(const {file} of [three,four])await marked(h,file);
 const own=h.store.seal;h.store.seal=async function(file){if(file===three.file)throw Error('refused');return own.call(this,file);};
 assert.equal((await h.store.sealLeftovers()).error.message,'refused');assert.equal((await record(h,three.id)).sealed,undefined);assert.equal((await record(h,four.id)).sealed,true);
});
test('a sealed record whose versions never went is finished, one that is done is not looked at again',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);await marked(h,file);
 // Sealing got as far as the record and ended there.
 await h.store.transaction(index=>{const {versions}=index.records[id];index.records[id]={id,path:file,title:'Single',text:'',meta:{tags:[]},created:DAY,modified:DAY,attachments:[],sealed:true,versions};});
 await h.start();const result=await h.store.sealLeftovers();assert.deepEqual([result.sealed,result.freed,result.error],[1,[],null]);
 assert.deepEqual(everyFile(path.join(h.data,'notes-library','versions')),[]);assert.deepEqual(everyFile(path.join(h.data,'notes-library','objects')),[]);assert.deepEqual(everyFile(h.store.recoveryRoot),[]);assert.equal((await record(h,id)).versions,undefined);
 const again=t.mock.method(h.store,'seal');assert.equal((await h.store.sealLeftovers()).sealed,0);assert.equal(again.mock.callCount(),0);
});
test('a draft that was saved over the file goes too, also when its deletion was cut short',async t=>{
 const h=await setup(t),{file,id}=await notepad(h),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}};
 await h.store.draft({...draft,dirty:true});await h.store.draftSaved(draft.id,file);await marked(h,file);
 // The file's own record is done; only the draft is left.
 const purge=h.store.purgeNoteFiles;h.store.purgeNoteFiles=async()=>{throw Error('ended');};await assert.rejects(h.store.seal(file));h.store.purgeNoteFiles=purge;await h.store.transaction(index=>{delete index.records[id].versions;});
 assert.ok(fs.existsSync(path.join(h.store.recoveryRoot,draft.id+'.wm')));await h.start();await h.protect.sealLeft();
 assert.equal(fs.existsSync(path.join(h.store.recoveryRoot,draft.id+'.wm')),false);assert.deepEqual(await record(h,draft.id),{id:draft.id,path:null,deleted:'permanently-deleted'});
});
test('unsaved words that the file lacks: a locked file\'s copy stays, and becomes a Notepad once that can be told, which is said',async t=>{
 const h=await setup(t),{file,id}=await notepad(h,'Single',{dirty:true,text:'typed before a crash'});await marked(h,file);
 await h.start();await h.protect.sealLeft();const copy=path.join(h.store.recoveryRoot,id+'.wm');
 assert.ok(fs.existsSync(copy));assert.deepEqual((await record(h,id)).versions,[],'work remains');assert.deepEqual(h.late,[null]);assert.deepEqual(everyFile(path.join(h.data,'notes-library','versions')),[]);
 assert.equal(await seal.unlock(file,'pw'),true);await h.start({keys:true});await h.protect.sealLeft();
 assert.equal(fs.existsSync(copy),false);assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.equal((await record(h,id)).versions,undefined);
 assert.deepEqual(h.late.slice(1),['"typed before a crash" was left from an earlier session and never saved. It is an unsaved Notepad without a password.']);
});
test('a copy that cannot be read because NoteMind is quitting is not taken for a damaged one',async t=>{
 const h=await setup(t),{file,id}=await notepad(h,'Single',{dirty:true,text:'typed before a crash'}),codec=require('../src/archive/archive-codec.cjs');await marked(h,file);await seal.unlock(file,'pw');
 const versions=(await record(h,id)).versions.length;for(const name of ['readRecoveryState','readSnapshot'])t.mock.method(codec,name,async()=>{throw Error('Archive tools are closing.');});
 assert.ok((await h.store.sealLeftovers()).error);t.mock.restoreAll();
 assert.ok(fs.existsSync(path.join(h.store.recoveryRoot,id+'.wm')));assert.equal((await record(h,id)).versions.length,versions);
 await h.store.sealLeftovers();assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.deepEqual(everyFile(path.join(h.data,'notes-library','objects')),[]);
});
test('a file that is missing, whose drive is away or that has no password changes nothing, and is not waited for',async t=>{
 const h=await setup(t),gone=await notepad(h,'Gone'),plain=await notepad(h,'Plain'),away=await notepad(h,'Away');await outside(gone.file);await fsp.rename(gone.file,path.join(h.dir,'elsewhere.nm'));
 const drive=process.platform==='win32'?'\\\\nowhere.invalid\\share\\Away.nm':'/Volumes/Not Here '+randomUUID()+'/Away.nm';await h.store.transaction(index=>{index.records[away.id].path=drive;index.savedOverMarked=true;});
 await h.start();const seen=()=>everyFile(h.data).map(file=>[file,fs.readFileSync(file,'latin1')]),before=seen(),sealed=t.mock.method(h.store,'seal'),written=t.mock.method(h.store,'transaction');
 await h.protect.sealLeft();assert.equal(sealed.mock.callCount(),0);assert.equal(written.mock.calls.length<=1,true);assert.deepEqual(seen(),before);assert.deepEqual(h.late,[]);assert.ok((await record(h,plain.id)).text.includes(WORDS));
});
test('quitting tries once more, and does not wait for a library that stays held',async t=>{
 const h=await setup(t),{file}=await notepad(h);let release;
 // Free again by the time NoteMind quits: nothing is left for the next start.
 const rewrite=seal.rewrite;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);release=hold(t,h.store);return result;});
 h.answers=[set];await h.protect.manage(file);assert.ok(holding(h.data).length);release();await h.protect.stop();assert.deepEqual(holding(h.data),[]);t.mock.restoreAll();
 // Held for as long as anybody asks: the wait has an end, and nothing starts afterwards.
 await h.start({quitMs:300});const next=await notepad(h,'Next');t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);release=hold(t,h.store);return result;});
 h.answers=[set];await h.protect.manage(next.file);release();let free;const held=t.mock.method(h.store,'transaction',()=>new Promise((_,reject)=>{free=()=>reject(Error('held'));}));
 const from=Date.now(),first=h.protect.stop();assert.equal(h.protect.stop(),first,'asked twice, it is one try');await first;assert.ok(Date.now()-from<2000);assert.equal(held.mock.callCount(),1);
 free();await pause(100);await h.protect.sealLeft();assert.equal(held.mock.callCount(),1);
});
const inside=(h,name)=>everyFile(path.join(h.data,'notes-library',name)),copyOf=(h,id)=>path.join(h.store.recoveryRoot,id+'.wm'),clean=async h=>{await h.store.recover();await h.store.markSavedOver();await h.store.pruneStale();await h.protect.sealLeft?.();};
// What trashNotepad (main.cjs) does.
async function trash(h,file){const item=await h.store.captureDeleted(file);await fsp.rm(file);zip.dropCached(file);await h.store.finishDeleted(item);return item;}
test('a recovery copy that cannot be read is never deleted, and is said once',async t=>{
 const codec=require('../src/archive/archive-codec.cjs');
 for(const kind of ['EIO','cut short'])for(const known of [false,true]){
  const h=await setup(t),{file,id}=await notepad(h,'Single',{dirty:true,text:'typed before a crash'}),copy=copyOf(h,id),whole=fs.readFileSync(copy),said=[];await marked(h,file);await h.start();if(known)await seal.unlock(file,'pw');
  const listen=()=>{h.store.onUnreadable=message=>{said.push(message);return true;};};listen();let bad;
  if(kind==='EIO'){const read=codec.readRecoveryState;bad=t.mock.method(codec,'readRecoveryState',async(at,...rest)=>{if(at===copy)throw Object.assign(Error('EIO: i/o error, read'),{code:'EIO'});return read.call(codec,at,...rest);});}else fs.writeFileSync(copy,whole.subarray(0,whole.length>>1));
  await h.protect.sealLeft();assert.ok(fs.existsSync(copy),kind+' '+known);assert.equal((await record(h,id)).versions,undefined,'done, or every scan and start would do it again');assert.deepEqual(inside(h,'versions'),[]);
  await h.start({keys:known});listen();const again=t.mock.method(h.store,'seal');await h.protect.sealLeft();await h.store.register({path:file,text:'',assets:{}});assert.equal(again.mock.callCount(),0);again.mock.restore();assert.ok(fs.existsSync(copy));assert.equal(said.length,1,said.join('\n'));assert.ok(said[0].includes('"Single.nm"')&&said[0].includes(copy));
  // Once it can be read it is freed as ever.
  bad?.mock.restore();fs.writeFileSync(copy,whole);if(!known)await seal.unlock(file,'pw');await h.store.session({tabs:[]});await h.store.recover();assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.equal(fs.existsSync(copy),false);
 }
});
test('a protected file that was renamed outside NoteMind before the next start leaves nothing, but unsaved words stay',async t=>{
 {const h=await setup(t),{file}=await notepad(h),plain=await notepad(h,'Plain');await protectHeld(t,h,file);await fsp.rename(file,path.join(h.folder,'Renamed.nm'));
  await h.start();await clean(h);assert.deepEqual(holding(path.join(h.data,'note-recovery')).filter(line=>!line.startsWith(plain.id)),[]);assert.equal(inside(h,'versions').length,2,'of the other note');assert.equal(inside(h,'objects').length,1,'which has the same picture');
  assert.deepEqual(shown(h),[]);assert.deepEqual(marksOf(h),[]);}
 {const h=await setup(t),open=await notepad(h,'Open'),typed=await notepad(h,'Typed',{dirty:true,text:'typed before a crash'});await h.store.session({tabs:[{id:open.id,path:open.file}],active:open.id});
  for(const {file} of [open,typed])await fsp.rename(file,file.replace('.nm',' 2.nm'));await h.start();await h.store.pruneStale();assert.ok(fs.existsSync(copyOf(h,open.id)));assert.deepEqual(await drafts(h.store),['typed before a crash']);}
});
for(const [kind,make] of Object.entries({Notepad:notepad,project}))test('a protected '+kind+' that went to Recently Deleted before its leftovers could go',async t=>{
 const left=h=>holding(h.data);
 // In the same run. A project that has the neutral name already: any other is sealed when its records follow it there.
 {const h=await setup(t);await h.start({retryMs:1000});const {file}=await make(h,'Protected Project'),rewrite=seal.rewrite;let release;t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);release=hold(t,h.store);return result;});
  h.answers=[set];const at=(await h.protect.manage(file)).file||file;release();t.mock.restoreAll();await trash(h,at);assert.ok(left(h).length);await until(()=>!left(h).length);}
 // At the next start. It can be restored, and is protected then.
 {const h=await setup(t),{file,id}=await make(h,'Protected Project'),at=await protectHeld(t,h,file);await h.start();const item=await trash(h,at);assert.ok(await seal.sealedId(item.saved));assert.ok(left(h).length);
  await h.start();await clean(h);assert.deepEqual(left(h),[]);assert.deepEqual(inside(h,'versions'),[]);assert.deepEqual(inside(h,'objects'),[]);assert.equal((await record(h,id)).deleted,item.id);
  assert.equal(await h.store.restoreDeleted(item.id),at);const back=await record(h,id);assert.deepEqual([back.deleted,back.sealed,back.versions],[undefined,true,undefined]);assert.ok(await seal.sealedId(at));}
 // Deleted for good before that: its pictures go as well.
 {const h=await setup(t),{file}=await make(h,'Protected Project'),at=await protectHeld(t,h,file);await h.start();const item=await trash(h,at);assert.ok(left(h).length);await h.store.clearDeleted(item.id);assert.deepEqual(left(h),[]);assert.deepEqual(inside(h,'objects'),[]);}
});
test('one in Recently Deleted without a password keeps its history, and unsaved words stay',async t=>{
 const h=await setup(t),plain=await notepad(h,'Plain'),typed=await notepad(h,'Typed',{dirty:true,text:'typed before a crash'});await trash(h,plain.file);await protectHeld(t,h,typed.file);await h.start();await trash(h,typed.file);
 await h.start();await clean(h);const kept=await record(h,plain.id);assert.ok(kept.text.includes(WORDS));assert.equal(kept.versions.length,2);assert.equal(inside(h,'versions').length,2);
 assert.ok(fs.existsSync(copyOf(h,typed.id)));assert.equal((await record(h,typed.id)).sealed,true);
});
test('a draft that was saved over the file keeps its versions until its pictures are gone',async t=>{
 const h=await setup(t),{file}=await notepad(h),own=Buffer.concat([PNG,Buffer.from('own')]),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{'assets/p.png':own.toString('base64')}};
 await h.store.draft({...draft,dirty:true});await h.store.version(draft,'Saved');await h.store.draftSaved(draft.id,file);await marked(h,file);assert.equal(inside(h,'objects').length,2);
 const rm=fsp.rm;t.mock.method(fsp,'rm',async(at,...rest)=>{if(String(at).includes(path.sep+'objects'+path.sep))throw Object.assign(Error('EBUSY: resource busy'),{code:'EBUSY'});return rm(at,...rest);});
 assert.ok((await h.store.sealLeftovers()).error);t.mock.restoreAll();await h.start();assert.equal((await h.store.sealLeftovers()).error,null);assert.deepEqual(inside(h,'objects'),[]);assert.equal((await record(h,draft.id)).purge,undefined);assert.equal(fs.existsSync(copyOf(h,draft.id)),false);
});
test('a draft that is open again in a tab stays, also when the file itself has something left',async t=>{
 const h=await setup(t),{file,id}=await notepad(h),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}};await h.store.draft({...draft,dirty:true});await h.store.draftSaved(draft.id,file);await marked(h,file);
 await h.store.session({tabs:[{id:draft.id,path:null}],active:draft.id});await h.start();await h.protect.sealLeft();
 assert.equal((await record(h,id)).versions,undefined);assert.ok(fs.existsSync(copyOf(h,draft.id)));await h.store.draft({...draft,text:'more words',dirty:true});assert.deepEqual(await drafts(h.store),['more words']);
});
const shown=h=>everyFile(h.data).filter(file=>file.includes('Picture Cache'));
test('the small copies of pictures go also when the folder scan lists the file first, and when it was cut short',async t=>{
 {const h=await setup(t),{file}=await notepad(h);await marked(h,file);await h.start();assert.equal(shown(h).length,2);await h.store.register({path:file,text:'',assets:{}});await h.protect.sealLeft();assert.deepEqual(holding(h.data),[]);}
 {const h=await setup(t),{file}=await notepad(h);await marked(h,file);await h.start();h.store.seal=async()=>{throw Error('ended');};await h.store.register({path:file,text:'',assets:{}});assert.equal(shown(h).length,2);
  await h.start();await h.protect.sealLeft();assert.deepEqual(holding(h.data),[]);}
});
test('they are cleared once for a file, however often the library is held',async t=>{
 const h=await setup(t),{file}=await notepad(h);await marked(h,file);await h.start({leftMs:10});await h.store.markSavedOver();const release=hold(t,h.store),rm=t.mock.method(fsp,'rm'),count=()=>rm.mock.calls.filter(({arguments:[at]})=>path.basename(at)==='Picture Cache').length;
 await h.protect.sealLeft();await until(()=>h.logged.length>=4);assert.equal(count(),0);
 // The library is free, but something else of it is held.
 const own=h.store.dropObjects;let tries=0;h.store.dropObjects=async function(hashes){if(hashes.size&&++tries<4)throw Object.assign(Error('EBUSY: resource busy'),{code:'EBUSY'});return own.call(this,hashes);};
 release();await until(()=>!holding(h.data).length);assert.ok(tries>=4);const cleared=count();assert.ok(cleared>=1&&cleared<=2,'one for each window: '+cleared);
});
test('a copy of the index that never took its place is deleted',async t=>{
 const h=await setup(t),{file}=await notepad(h),index=path.join(h.data,'notes-library','index.json'),temp=index+'.'+randomUUID()+'.tmp';await fsp.copyFile(index,temp);await marked(h,file);
 await h.start();await h.protect.sealLeft();assert.deepEqual(holding(h.data),[]);assert.equal(fs.existsSync(temp),false);assert.ok(fs.existsSync(index));
 // Also when nothing else is left.
 await fsp.writeFile(temp,WORDS);await h.store.sealLeftovers();assert.equal(fs.existsSync(temp),false);
});
test('a file that is held for a moment is tried again, and one that is only in the cloud is not opened',async t=>{
 const h=await setup(t),{file}=await notepad(h);await marked(h,file);await h.start({leftMs:20});const open=fsp.open;let held=true;
 t.mock.method(fsp,'open',async(at,...rest)=>{if(held&&at===file)throw Object.assign(Error('EBUSY: resource busy'),{code:'EBUSY'});return open(at,...rest);});
 await h.protect.sealLeft();assert.match(h.logged.join(),/EBUSY/);assert.ok(holding(h.data).length);held=false;await until(()=>!holding(h.data).length);
 const {sureSealed}=require('../src/main/sealed-files.cjs'),asked=async(size,blocks,platform)=>{let reads=0;const answer=await sureSealed('x.nm',{platform,stat:async()=>({isFile:()=>true,size,blocks}),read:async()=>{reads++;return 'id';}});return [answer,reads];};
 for(const platform of ['darwin','win32'])assert.deepEqual(await asked(5e6,0,platform),[null,0]);assert.deepEqual(await asked(700,0,'win32'),[true,1],'a small file has no blocks there');assert.deepEqual(await asked(5e6,8,'win32'),[true,1]);
 const fails=(code,platform)=>sureSealed('x.nm',{platform,stat:async()=>{throw Object.assign(Error(code),{code});}});assert.equal(await fails('ENOENT','win32'),null);assert.equal(await fails('EACCES','darwin'),null);await assert.rejects(fails('EACCES','win32'));await assert.rejects(fails('EIO','darwin'));
});
test('a file that lost its password by the time the library is free keeps everything',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);await marked(h,file);await seal.unlock(file,'pw');await h.start({keys:true});const own=h.store.seal;h.store.seal=async function(...args){await seal.rewrite(file,null);return own.apply(this,args);};
 const result=await h.store.sealLeftovers();assert.deepEqual([result.sealed,result.error],[0,null]);const kept=await record(h,id);assert.equal(kept.sealed,undefined);assert.ok(kept.text.includes(WORDS));assert.equal(kept.versions.length,2);assert.equal(inside(h,'versions').length,2);
});

// ----- what is known for sure, and what is not -----
const marksOf=h=>fs.existsSync(path.join(h.data,'notes-library','sealing'))?everyFile(path.join(h.data,'notes-library','sealing')):[],sessionOf=folder=>path.join(folder,'session.json');
const tidy=async h=>{await h.store.pruneStale();await h.protect.sealLeft?.();};
const busy=(t,at,code='EBUSY')=>{const read=fsp.readFile;return t.mock.method(fsp,'readFile',async(file,...rest)=>{if(file===at)throw Object.assign(Error(code+': '+at),{code});return read(file,...rest);});};
test('a stale ordinary note leaves what it always left: its recovery copy and pictures stay, also when no list of tabs can be read',async t=>{
 for(const kind of ['closed','session held','in a window whose project is missing']){
  const h=await setup(t),{file,id}=await notepad(h),copy=copyOf(h,id),kept=['.wm','.json'].map(ext=>fs.readFileSync(copy.replace('.wm',ext),'latin1'));let held;
  if(kind==='session held'){await h.store.session({tabs:[{id,path:file}],active:id});held=busy(t,sessionOf(h.store.recoveryRoot));}
  if(kind.startsWith('in a')){const other=path.join(h.data,'workspaces','gone');await fsp.mkdir(path.join(other,'note-recovery'),{recursive:true});await fsp.writeFile(path.join(other,'workspace.json'),JSON.stringify({file:path.join(h.dir,'missing.nmpr')}));await fsp.writeFile(sessionOf(path.join(other,'note-recovery')),JSON.stringify({tabs:[{id,path:file}]}));}
  await fsp.rename(file,path.join(h.folder,'Renamed.nm'));await h.start();const cached=shown(h);await tidy(h);held?.mock.restore();
  assert.equal(await record(h,id),undefined,kind);assert.deepEqual(['.wm','.json'].map(ext=>fs.readFileSync(copy.replace('.wm',ext),'latin1')),kept);
  assert.deepEqual(inside(h,'versions'),[]);assert.equal(inside(h,'objects').length,1);assert.deepEqual(shown(h),cached);assert.equal((await h.store.readIndex()).deletedPurges,undefined);
 }
});
test('of a protected file that is gone, too, nothing a tab may have is deleted, and nothing while that cannot be told',async t=>{
 const h=await setup(t),{file,id}=await notepad(h),copy=copyOf(h,id);await h.store.session({tabs:[{id,path:file}],active:id});await protectHeld(t,h,file);await fsp.rename(file,path.join(h.folder,'Renamed.nm'));
 await h.start({leftMs:60000});const held=busy(t,sessionOf(h.store.recoveryRoot));await tidy(h);assert.ok(fs.existsSync(copy));held.mock.restore();
 await h.start();await clean(h);assert.ok(fs.existsSync(copy),'a tab has it');
 await h.start();await h.store.session({tabs:[]});await clean(h);assert.equal(fs.existsSync(copy),false);assert.deepEqual(holding(h.data),[]);assert.equal((await h.store.readIndex()).deletedPurges,undefined);
});
test('a draft saved over another file that had the name later stays, with its history',async t=>{
 for(const ends of ['deleted','renamed']){
  const h=await setup(t),{file}=await notepad(h,'A');await protectHeld(t,h,file);await h.start();await trash(h,file);
  // Another file takes the name, a draft is saved over it, and it goes too.
  const next={id:randomUUID(),path:file,meta,assets:{}};await nmdoc.write({...next,text:'other words'},file,{workRoot:path.join(h.dir,'w')});await h.store.register({...next,text:'other words'},{meta});
  const draft={id:randomUUID(),path:null,text:'draft words',meta,assets:{}};await h.store.draft({...draft,dirty:true});await h.store.version(draft,'Saved');await h.store.draftSaved(draft.id,file);
  if(ends==='deleted')await trash(h,file);else await fsp.rename(file,path.join(h.folder,'B.nm'));
  await h.start();await clean(h);await clean(h);assert.ok(fs.existsSync(copyOf(h,draft.id)),ends);assert.equal((await record(h,draft.id)).versions.length,1);assert.equal(inside(h,'versions').length,1);assert.equal((await h.store.loadDraft(draft.id)).text,'draft words');
 }
});
test('a version that another window makes meanwhile keeps the picture it shares',async t=>{
 const whole=async h=>{const {records}=await h.store.readIndex();for(const {versions} of Object.values(records))for(const version of versions||[])assert.ok((await h.store.storedVersion(version,version.id)).assets['assets/p.png']);};
 for(const moment of ['published, not listed yet','just before the picture goes']){
  const h=await setup(t),{file}=await notepad(h,'One'),two={id:randomUUID(),path:path.join(h.folder,'Two.nm'),meta,assets:{'assets/p.png':PNG.toString('base64')},text:'mine ![p](assets/p.png)'};
  await nmdoc.write(two,two.path,{workRoot:path.join(h.dir,'w')});const other=new NotesStore(h.store.root,path.join(h.dir,'other'));await other.register(two,{meta});await marked(h,file);let made;
  if(moment.startsWith('published')){const own=other.transaction;other.transaction=async function(...args){other.transaction=own;await h.store.sealLeftovers();return own.apply(this,args);};made=other.version(two,'Saved');}
  else{const rm=fsp.rm;t.mock.method(fsp,'rm',async(at,...rest)=>{if(!made&&String(at).includes(path.sep+'objects'+path.sep)){made=other.version(two,'Saved');await Promise.race([made,pause(1500)]);}return rm(at,...rest);});await h.store.sealLeftovers();}
  assert.ok(await made);t.mock.restoreAll();assert.equal((await record(h,two.id)).versions.length,1);await whole(h);
 }
});
test('a version that cannot be read just now still counts for the pictures it shares',async t=>{
 const codec=require('../src/archive/archive-codec.cjs');
 for(const code of ['EACCES','EIO']){
  const h=await setup(t),{file,id}=await notepad(h,'One'),plain=await notepad(h,'Two'),mine=new Set((await record(h,plain.id)).versions.map(({id})=>id)),read=codec.readSnapshot;await marked(h,file);
  const bad=t.mock.method(codec,'readSnapshot',async(root,version,...rest)=>{if(mine.has(version))throw Object.assign(Error(code),{code});return read.call(codec,root,version,...rest);});
  assert.equal((await h.store.sealLeftovers()).error.code,code);assert.equal(inside(h,'objects').length,1);assert.equal((await record(h,id)).versions.length,2,'still named');bad.mock.restore();
  assert.equal((await h.store.sealLeftovers()).error,null);assert.equal((await record(h,id)).versions,undefined);assert.equal(inside(h,'objects').length,1,'the other note has it');
 }
});
test('the last copy of a lost index is kept',async t=>{
 for(const begun of [false,true]){
  const h=await setup(t),{file}=await notepad(h);await marked(h,file);const root=path.join(h.data,'notes-library'),index=path.join(root,'index.json'),whole=fs.readFileSync(index);await fsp.rename(index,index+'.'+randomUUID()+'.tmp');
  if(begun)await fsp.writeFile(index,JSON.stringify({records:{},smartFolders:[],deleted:[],sort:'manual'}));   // by an earlier version
  await h.start();if(!begun)await h.store.sealLeftovers();await clean(h);await clean(h);
  assert.ok(fs.readdirSync(root).some(name=>name.startsWith('index')&&name!=='index.json'&&fs.readFileSync(path.join(root,name)).equals(whole)));
 }
});
test('what cannot be done is tried a number of times, not for ever',async t=>{
 const h=await setup(t);await h.start({retryMs:1});const {file}=await notepad(h);let passes=0;const rewrite=seal.rewrite;
 t.mock.method(seal,'rewrite',async(...args)=>{const result=await rewrite(...args);t.mock.method(h.store,'transaction',async()=>{throw Object.assign(Error('EPERM: not permitted'),{code:'EPERM'});});const own=h.store.sealLeftovers;h.store.sealLeftovers=async function(...args){passes++;return own.apply(this,args);};return result;});
 h.answers=[set];await h.protect.manage(file);await pause(2500);const ended=passes;assert.ok(ended>2&&ended<=10,String(ended));await pause(1500);assert.equal(passes,ended);t.mock.restoreAll();assert.equal(marksOf(h).length,1);
 await h.start();await h.protect.sealLeft();assert.deepEqual(holding(h.data),[]);assert.deepEqual(marksOf(h),[]);
});
test('the mark names no text and no file, and goes when the password was not set',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);let seen;
 t.mock.method(seal,'rewrite',async()=>{seen=marksOf(h).map(at=>fs.readFileSync(at,'utf8'));throw Error('refused');});h.answers=[set];await assert.rejects(h.protect.manage(file),/refused/);t.mock.restoreAll();
 assert.equal(seen.length,1);assert.deepEqual(JSON.parse(seen[0]).ids,[id]);assert.doesNotMatch(seen[0],/Single|Documents|quetzal|Zyzzyva|quokka/);assert.deepEqual(marksOf(h),[]);assert.equal((await record(h,id)).versions.length,2);
});
test('NoteMind ended before the file was encrypted: nothing is deleted and the mark goes',async t=>{
 for(const renamed of [false,true]){
  const h=await setup(t),{file,id}=await notepad(h),{file:at}=await h.store.mark(file,'00'),stamp=()=>fs.writeFileSync(at,JSON.stringify({...JSON.parse(fs.readFileSync(at,'utf8')),owner:{pid:2**30}}));
  await h.store.sealLeftovers();assert.equal(marksOf(h).length,1,'it is being set now');stamp();if(renamed)await fsp.rename(file,path.join(h.folder,'Renamed.nm'));
  await h.start();await clean(h);assert.deepEqual(marksOf(h),[]);assert.ok(fs.existsSync(copyOf(h,id)));assert.equal(inside(h,'objects').length,1);if(!renamed)assert.equal((await record(h,id)).versions.length,2);
 }
});
test('NoteMind ended after the file was encrypted, before the mark said so: the salt in the file tells, and what was kept goes',async t=>{
 const h=await setup(t),{file}=await notepad(h),salt=await seal.create('pw'),{file:at}=await h.store.mark(file,salt);await seal.rewrite(file,salt);zip.dropCached(file);fs.writeFileSync(at,JSON.stringify({...JSON.parse(fs.readFileSync(at,'utf8')),owner:{pid:2**30}}));
 await h.start();await clean(h);assert.deepEqual(holding(h.data),[]);assert.deepEqual(marksOf(h),[]);
});
test('a password that is taken off again before the library was free: all of it stays, wherever the file goes',async t=>{
 for(const how of ['here','elsewhere'])for(const listed of [false,true]){
  const h=await setup(t),{file,id}=await notepad(h);await protectHeld(t,h,file);assert.equal(marksOf(h).length,1);await seal.unlock(file,'pw');
  if(how==='here'){const release=hold(t,h.store);h.answers=[{action:'remove',current:'pw'}];await h.protect.manage(file);release();}else{await seal.rewrite(file,null);if(listed)await h.store.register({path:file,text:textOf(''),meta,assets:{}},{meta});else{await h.start();await clean(h);}}
  assert.deepEqual(marksOf(h),[],how);assert.equal((await record(h,id)).versions.length,2);await fsp.rename(file,path.join(h.folder,'Renamed.nm'));await h.start();await clean(h);assert.ok(fs.existsSync(copyOf(h,id)));assert.equal(inside(h,'objects').length,1);
 }
});
test('an ordinary file that has the name of a protected one is not taken for it',async t=>{
 const h=await setup(t),{file}=await notepad(h,'A');await protectHeld(t,h,file);await fsp.rename(file,path.join(h.folder,'B.nm'));await h.start();const next=await notepad(h,'A');
 await fsp.rename(next.file,path.join(h.folder,'C.nm'));await h.start();await clean(h);assert.ok(fs.existsSync(copyOf(h,next.id)));assert.equal(inside(h,'objects').length,1);
});
test('what is cut short goes on at the next start: a protected file that is gone, and one cleared from Recently Deleted',async t=>{
 const cut=h=>{const own=h.store.purgeNoteFiles;h.store.purgeNoteFiles=async()=>{throw Error('ended');};return ()=>{h.store.purgeNoteFiles=own;};};
 {const h=await setup(t),{file}=await notepad(h);await protectHeld(t,h,file);await fsp.rename(file,path.join(h.folder,'Renamed.nm'));await h.start();cut(h);await h.store.pruneStale();assert.equal(inside(h,'versions').length,2);await h.start();await clean(h);assert.deepEqual(holding(h.data),[]);assert.deepEqual(inside(h,'versions'),[]);}
 for(const older of [false,true]){
  const h=await setup(t),{file,id}=await notepad(h);if(older)await marked(h,file);else await protectHeld(t,h,file);await h.start();
  if(older)await h.store.transaction(index=>{const {versions}=index.records[id];index.records[id]={id,path:file,title:'Single',text:'',meta:{tags:[]},created:DAY,modified:DAY,attachments:[],sealed:true,versions};});   // as 3.10.0 leaves it
  const item=await trash(h,file);cut(h);await assert.rejects(h.store.clearDeleted(item.id));assert.ok(holding(h.data).length);await h.start();await h.protect.sealLeft();assert.deepEqual(holding(h.data),[]);assert.deepEqual(inside(h,'versions'),[]);assert.deepEqual(inside(h,'objects'),[]);assert.equal((await h.store.readIndex()).deletedPurges,undefined);
 }
});
test('a sealed record that 3.10.0 left with versions: the small copies of pictures go too, and unsaved words of a file that is gone stay',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);await marked(h,file);await h.store.transaction(index=>{const {versions}=index.records[id];index.records[id]={id,path:file,title:'Single',text:'',meta:{tags:[]},created:DAY,modified:DAY,attachments:[],sealed:true,versions};});
 await h.start();await h.protect.sealLeft();assert.deepEqual(shown(h),[]);assert.deepEqual(holding(h.data),[]);
 const typed=await notepad(h,'Typed',{dirty:true,text:'typed before a crash'});await protectHeld(t,h,typed.file);await fsp.rename(typed.file,path.join(h.folder,'Renamed.nm'));
 await h.start();await clean(h);assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.deepEqual(holding(h.data).filter(line=>!line.startsWith('note-recovery'+path.sep+typed.id)),[]);assert.deepEqual(inside(h,'versions'),[]);assert.deepEqual(inside(h,'objects'),[]);assert.equal((await record(h,typed.id)).versions,undefined);
});
// Another file, which has a password, is put in the place of `file`.
async function replaced(h,file,make){const other=await make({...h,store:{register:async doc=>doc,version:async()=>{},draft:async()=>{}}},'Other');await outside(other.file);await fsp.rename(file,file.replace(/(\.\w+)$/,' old$1'));await fsp.rename(other.file,file);zip.dropCached(file);}
for(const [kind,make] of Object.entries({Notepad:notepad,project}))test('an ordinary '+kind+' whose name another, protected file has now keeps its history and its recovery copy',async t=>{
 for(const crashed of [false,true]){
  const h=await setup(t),{file,id}=await make(h);
  // NoteMind ended before this one was encrypted, and then the other took its place.
  if(crashed){const {file:at}=await h.store.mark(file,'00');fs.writeFileSync(at,JSON.stringify({...JSON.parse(fs.readFileSync(at,'utf8')),owner:{pid:2**30}}));}
  await replaced(h,file,make);assert.ok(await seal.sealedId(file));await h.start();await clean(h);await clean(h);
  const kept=await record(h,id);assert.equal(kept.sealed,undefined);assert.equal(kept.versions.length,2);assert.equal(inside(h,'versions').length,2);assert.equal(inside(h,'objects').length,1);assert.ok(fs.existsSync(copyOf(h,id)));
 }
});
test('a draft that a mark names, and that was saved over another file since, stays',async t=>{
 for(const listed of [true,false])for(const older of [false,true]){
  const h=await setup(t),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}},other=path.join(h.folder,'B.nm');
  await h.store.draft({...draft,dirty:true});const {file,id}=await notepad(h,'A');await h.store.version(draft,'Saved');await h.store.draftSaved(draft.id,file);if(older)await h.store.transaction(index=>{delete index.records[draft.id].savedOverId;});
  const release=hold(t,h.store);await marked(h,file);release();assert.ok(JSON.parse(fs.readFileSync(marksOf(h)[0])).ids.includes(draft.id));
  await nmdoc.write({id:randomUUID(),text:'new words',meta,assets:{}},other,{workRoot:path.join(h.dir,'w')});if(listed)await h.store.register({id:randomUUID(),path:other,text:'new words',meta,assets:{}},{meta});
  await h.store.draft({...draft,text:'new words',dirty:true});await h.store.version({...draft,text:'new words'},'Saved');await h.store.draftSaved(draft.id,other);
  await h.start();await clean(h);await clean(h);assert.equal((await h.store.loadDraft(draft.id)).text,'new words');assert.equal((await record(h,draft.id)).versions.length,3);assert.equal(inside(h,'versions').length,3);assert.equal((await record(h,id)).sealed,true,'the file itself is done');
  if(listed)assert.deepEqual(marksOf(h),[]);
 }
});
test('what waits for a tab never tells 3.10.0 to delete a recovery copy',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);await h.store.session({tabs:[{id,path:file}],active:id});await protectHeld(t,h,file);await fsp.rename(file,path.join(h.folder,'Renamed.nm'));await h.start();await clean(h);
 const waiting=(await h.store.readIndex()).deletedPurges;assert.equal(waiting.length,1);for(const {notes} of waiting)for(const note of notes)await h.store.purgeNoteFiles(note.id,note);   // as 3.10.0 does with each
 assert.ok(fs.existsSync(copyOf(h,id)));
});
test('a damaged list of tabs keeps the draft, and nobody is told that the library is busy',async t=>{
 for(const damaged of ['{"tabs":[','{}','null','']){
  const h=await setup(t),{file,id}=await notepad(h),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}},other=path.join(h.data,'workspaces','other','note-recovery');
  await h.store.draft({...draft,dirty:true});await h.store.draftSaved(draft.id,file);await fsp.mkdir(other,{recursive:true});await fsp.writeFile(sessionOf(other),damaged);
  h.store.recoveryFolders=async()=>[other];h.answers=[set];assert.equal((await h.protect.manage(file)).warning??null,null,damaged);
  assert.ok(fs.existsSync(copyOf(h,draft.id)));assert.equal((await record(h,id)).versions,undefined);h.store.recoveryFolders=async()=>[];assert.equal((await h.store.sealLeftovers()).error,null);assert.equal(fs.existsSync(copyOf(h,draft.id)),false);
 }
});
test('a draft that an earlier version saved over the file goes when the history has its words, else it is listed again',async t=>{
 for(const known of [true,false])for(const busy of [false,true]){
  const h=await setup(t),{file,doc,id}=await notepad(h),text='# '+TITLE+'\n\n'+WORDS+' as saved',draft={id:randomUUID(),path:null,text,meta,assets:{}};
  await h.store.draft({...draft,dirty:true});await h.store.draftSaved(draft.id,file);await h.store.transaction(index=>{delete index.records[draft.id].savedOverId;});
  if(known)await h.store.version({...doc,id,text},'Saved');await h.store.register({...doc,id,text:textOf(' edited since')},{meta});assert.deepEqual((await h.store.list()).filter(note=>!note.path&&!note.savedOver),[]);
  let warning;if(busy){await protectHeld(t,h,file);await h.start();await clean(h);warning=h.late.join();}else{h.answers=[set];({warning}=await h.protect.manage(file));}
  assert.equal(fs.existsSync(copyOf(h,draft.id)),!known);assert.deepEqual((await h.store.list()).filter(note=>!note.path&&!note.savedOver).map(note=>note.id),known?[]:[draft.id]);
  if(known)assert.deepEqual(holding(h.data),[]);else assert.match(warning,/"Zyzzyva Plans" was left/);assert.deepEqual(marksOf(h),[]);
 }
});
test('a draft that was saved over a protected file that is gone goes with what is left of it, unless a tab has it',async t=>{
 for(const how of ['renamed','deleted'])for(const open of [false,true]){
  const h=await setup(t),{file}=await notepad(h),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}};await h.store.draft({...draft,dirty:true});await h.store.version(draft,'Saved');await h.store.draftSaved(draft.id,file);
  if(open)await h.store.session({tabs:[{id:draft.id,path:null}],active:draft.id});await protectHeld(t,h,file);if(how==='renamed')await fsp.rename(file,path.join(h.folder,'Renamed.nm'));else await fsp.rm(file);
  await h.start();await clean(h);await clean(h);assert.equal(fs.existsSync(copyOf(h,draft.id)),open);
  if(open){await h.start();await h.store.session({tabs:[]});await clean(h);}
  assert.deepEqual(holding(h.data),[]);assert.deepEqual(marksOf(h),[]);assert.deepEqual(inside(h,'versions'),[]);
 }
});
test('a mark that was being written when NoteMind was killed is removed later',async t=>{
 const h=await setup(t),folder=path.join(h.data,'notes-library','sealing'),name=()=>path.join(folder,randomUUID()+'.json.'+randomUUID()+'.tmp'),[old,fresh]=[name(),name()];await fsp.mkdir(folder,{recursive:true});for(const at of [old,fresh])await fsp.writeFile(at,'{');
 await notepad(h);const past=new Date(Date.now()-2*3600000);await fsp.utimes(old,past,past);await h.store.sealLeftovers();assert.deepEqual(marksOf(h),[fresh]);
});
