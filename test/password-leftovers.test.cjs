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
const holding=dir=>everyFile(dir).flatMap(file=>{const inside=layers(fs.readFileSync(file));return Object.entries(NEEDLES).filter(([,needle])=>inside.some(bytes=>bytes.includes(needle))).map(([name])=>path.relative(dir,file)+': '+name);});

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
// The file gets a password without the app: the library knows nothing of it.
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
 const h=await setup(t),one=await notepad(h,'One'),two=await notepad(h,'Two');for(const {file} of [one,two])await outside(file);
 await h.start();const release=hold(t,h.store);await h.protect.sealLeft();assert.ok(holding(h.data).length);release();
 await until(()=>!holding(h.data).length);assert.ok((await record(h,one.id)).sealed&&(await record(h,two.id)).sealed);
 const three=await notepad(h,'Three'),four=await notepad(h,'Four');for(const {file} of [three,four])await outside(file);
 const own=h.store.seal;h.store.seal=async function(file){if(file===three.file)throw Error('refused');return own.call(this,file);};
 assert.equal((await h.store.sealLeftovers()).error.message,'refused');assert.equal((await record(h,three.id)).sealed,undefined);assert.equal((await record(h,four.id)).sealed,true);
});
test('a sealed record whose versions never went is finished, one that is done is not looked at again',async t=>{
 const h=await setup(t),{file,id}=await notepad(h);await outside(file);
 // Sealing got as far as the record and ended there.
 await h.store.transaction(index=>{const {versions}=index.records[id];index.records[id]={id,path:file,title:'Single',text:'',meta:{tags:[]},created:DAY,modified:DAY,attachments:[],sealed:true,versions};});
 await h.start();const result=await h.store.sealLeftovers();assert.deepEqual([result.sealed,result.freed,result.error],[1,[],null]);
 assert.deepEqual(everyFile(path.join(h.data,'notes-library','versions')),[]);assert.deepEqual(everyFile(path.join(h.data,'notes-library','objects')),[]);assert.deepEqual(everyFile(h.store.recoveryRoot),[]);assert.equal((await record(h,id)).versions,undefined);
 const again=t.mock.method(h.store,'seal');assert.equal((await h.store.sealLeftovers()).sealed,0);assert.equal(again.mock.callCount(),0);
});
test('a draft that was saved over the file goes too, also when its deletion was cut short',async t=>{
 const h=await setup(t),{file,id}=await notepad(h),draft={id:randomUUID(),path:null,text:textOf(''),meta,assets:{}};
 await h.store.draft({...draft,dirty:true});await h.store.draftSaved(draft.id,file);await outside(file);
 // The file's own record is done; only the draft is left.
 const purge=h.store.purgeNoteFiles;h.store.purgeNoteFiles=async()=>{throw Error('ended');};await assert.rejects(h.store.seal(file));h.store.purgeNoteFiles=purge;await h.store.transaction(index=>{delete index.records[id].versions;});
 assert.ok(fs.existsSync(path.join(h.store.recoveryRoot,draft.id+'.wm')));await h.start();await h.protect.sealLeft();
 assert.equal(fs.existsSync(path.join(h.store.recoveryRoot,draft.id+'.wm')),false);assert.deepEqual(await record(h,draft.id),{id:draft.id,path:null,deleted:'permanently-deleted'});
});
test('unsaved words that the file lacks: a locked file\'s copy stays, and becomes a Notepad once that can be told, which is said',async t=>{
 const h=await setup(t),{file,id}=await notepad(h,'Single',{dirty:true,text:'typed before a crash'});await outside(file);
 await h.start();await h.protect.sealLeft();const copy=path.join(h.store.recoveryRoot,id+'.wm');
 assert.ok(fs.existsSync(copy));assert.deepEqual((await record(h,id)).versions,[],'work remains');assert.deepEqual(h.late,[null]);assert.deepEqual(everyFile(path.join(h.data,'notes-library','versions')),[]);
 assert.equal(await seal.unlock(file,'pw'),true);await h.start({keys:true});await h.protect.sealLeft();
 assert.equal(fs.existsSync(copy),false);assert.deepEqual(await drafts(h.store),['typed before a crash']);assert.equal((await record(h,id)).versions,undefined);
 assert.deepEqual(h.late.slice(1),['"typed before a crash" was left from an earlier session and never saved. It is an unsaved Notepad without a password.']);
});
test('a copy that cannot be read because NoteMind is quitting is not taken for a damaged one',async t=>{
 const h=await setup(t),{file,id}=await notepad(h,'Single',{dirty:true,text:'typed before a crash'}),codec=require('../src/archive/archive-codec.cjs');await outside(file);await seal.unlock(file,'pw');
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
