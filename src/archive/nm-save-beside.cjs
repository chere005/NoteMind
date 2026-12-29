'use strict';
// A .nm is saved through its working copy in NoteMind's data folder. When that disk is full, one save makes the working copy beside the file instead:
// the file may be on a disk with room. The same sessions write it, so what they carry over and refuse is the same.
const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),fsp=require('node:fs/promises'),{randomUUID}=require('node:crypto');
const {ownerRunning,ownerRecord}=require('./lock-owner.cjs');
// The folder beside the file, what it holds, and the record of whose it is. `done`: the file has all of it.
const PREFIX='.notemind-save-',LEFT=/^\.notemind-save-[A-Za-z0-9]{6}$/,OWNER='.owner.json',TEMP=/^(?:notemind-ink-|nm-)[0-9a-f-]{36}\.sqlite(?:-journal|-wal|-shm)?$/,DAY=24*60*60*1000;
const mark=(root,record)=>fsp.writeFile(path.join(root,OWNER),JSON.stringify(record));
async function remove(root,done=null){
 if(done)await mark(root,{...done,done:true}).catch(()=>{});
 // The record goes last: until then the next clean-up knows the rest.
 for(const at of [path.join(root,'open'),root])await fsp.rm(at,{recursive:true,force:true,maxRetries:5,retryDelay:50});
}
async function hasRoom(folder){
 const file=path.join(folder,'.room-'+randomUUID());
 try{await fsp.mkdir(folder,{recursive:true});await fsp.writeFile(file,Buffer.alloc(1024*1024));return true;}catch{return false;}finally{await fsp.rm(file,{force:true}).catch(()=>{});}
}
// Resolves to {revision, packed}. The open working copy of the file, older than `doc`, is let go.
async function saveBeside(doc,file,{sessions,readRaw,replaceAll=false}){
 const {NmSessions}=require('./nm-session.cjs'),shared=sessions.get(file);
 if(shared&&!replaceAll&&await fsp.access(file).then(()=>true,()=>false)&&!await sessions.revisionCheck(file,doc.revision))throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(path.dirname(file),PREFIX))),owner={path:file,started:new Date().toISOString(),...ownerRecord()};
 let done=null;
 try{
  await mark(root,owner);
  const own=new NmSessions({workRoot:path.join(root,'open'),tempDirectory:root,setTimer:()=>null,clearTimer(){}});
  const {session,packed}=await own.save(doc,file,{pack:true,replaceAll,readRaw,interactive:false}),revision=session.revision;
  await session.close({interactive:false});done=owner;if(shared)await shared.close({discard:true});
  return {revision,packed};
 }finally{await remove(root,done);}
}
// Whether the file holds everything the working copy does.
async function inFile(folder,file){
 const zip=require('./nm-zip.cjs');let archive;
 try{
  archive=await zip.openArchive(file,{legacy:false});
  for(const [name,item] of await require('./nm-pack.cjs').scanFolder(folder)){
   if(name==='manifest.json')continue;
   const entry=archive.byName.get(name);if(!entry||entry.size!==item.size||entry.crc!==zip.crc32(await require('./nm-seal.cjs').fsp.readFile(item.file)))return false;
  }
  return true;
 }catch{return false;}finally{await archive?.close().catch(()=>{});}
}
// NoteMind was ended during a save beside `file`: the folder goes when the file is next opened or saved. Never one that is in use, that belongs to
// another file or that has something else in it, nor one that holds what the file does not: `ask(entry)` offers those changes like any others left
// behind (nm-recovery.cjs), and without it they stay. Resolves to the answers.
async function clearLeft(file,{ask=null}={}){
 const working=require('./nm-working.cjs'),seal=require('./nm-seal.cjs'),nmdoc=require('./nm-document.cjs'),{keyOf}=require('./nm-session.cjs'),dir=path.dirname(file),results=[];
 if(!/\.(nm|wm)$/i.test(file))return results;
 // The folder can have been moved since, or be seen from another computer: only the name counts.
 const mine=at=>typeof at==='string'&&keyOf(path.join(dir,at.split(/[\\/]/).pop()))===keyOf(file);
 const ended=(record,written)=>record?.host===os.hostname()&&Number.isInteger(record.pid)?!ownerRunning(record,written):Date.now()-written>DAY;
 for(const name of (await fsp.readdir(dir).catch(()=>[])).filter(name=>LEFT.test(name)))try{
  const root=path.join(dir,name),open=path.join(root,'open'),stat=await fsp.lstat(root);
  if(!stat.isDirectory()||(await fsp.readdir(root)).some(item=>item!=='open'&&item!==OWNER&&!TEMP.test(item)))continue;
  const owner=await fsp.readFile(path.join(root,OWNER),'utf8').then(JSON.parse,error=>{if(error.code==='ENOENT')return null;throw error;});
  if(owner&&(!mine(owner.path)||!ended(owner,(await fsp.stat(path.join(root,OWNER))).mtimeMs)))continue;
  const folders=working.listWorking(open);
  // An earlier NoteMind left no record. Its working copies say whose they are.
  if(!owner&&(!folders.length||!folders.every(({folder,state})=>mine(state?.source.path)&&ended(working.readLock(folder),stat.mtimeMs))))continue;
  let keep=false;
  if(!owner?.done)for(const {folder} of folders){
   const at=path.join(folder,working.STATE_NAME);if(!fs.existsSync(at))continue;   // the file was still being unpacked
   const lock=working.readLock(folder);if(lock&&!ended(lock,stat.mtimeMs)){keep=true;continue;}
   const salt=seal.coverOf(file),sealed=!!salt&&await seal.sealedId(at)===salt;if(sealed)seal.cover(folder,salt);
   try{
    const state=working.readState(folder);if(!state){keep=true;continue;}
    const unsaved=working.later(state.changed,state.packed)||!!state.packing;
    if(!unsaved&&state.packed||await inFile(folder,file))continue;
    if(ask&&unsaved)for(const entry of await nmdoc.scan(open,{only:folder}))results.push(await ask(entry));
    if(fs.existsSync(folder))keep=true;
   }finally{if(sealed)seal.uncover(folder);}
  }
  if(!keep)await remove(root,owner||{path:file,started:new Date(stat.mtimeMs).toISOString(),...ownerRecord()});
 }catch{}   // it stays, and is looked at again the next time
 return results;
}
module.exports={hasRoom,saveBeside,clearLeft};
