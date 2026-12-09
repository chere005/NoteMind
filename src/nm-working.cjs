'use strict';
// Working copies of .nm files (docs/NM-FORMAT-v2.md section 7): folder allocation, working.json, the lock file, the
// source stamp, and crash-recovery classification. Packing itself lives in nm-pack.cjs.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const WORKING_FORMAT='notemind-working',LOCK_NAME='working.lock',STATE_NAME='working.json';
const TRANSIENT=new Set(['EPERM','EBUSY','EACCES']);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Windows: antivirus and indexers hold files briefly, so a rename can fail with EPERM/EBUSY/EACCES. Bounded retry (as ScrollMind).
async function renameWithRetry(from,to,{attempts=10,io=fsp}={}){
 for(let attempt=0;;attempt++){
  try{return await io.rename(from,to);}
  catch(error){
   if(process.platform!=='win32'||!TRANSIENT.has(error.code)||attempt>=attempts)throw error;
   const target=await io.stat(to).catch(()=>null);
   if(target?.isDirectory()&&!(await io.stat(from).catch(()=>null))?.isDirectory())throw Object.assign(Error('EISDIR: illegal operation on a directory, rename'),{code:'EISDIR'});
   await sleep(20*(attempt+1));
  }
 }
}
async function syncFile(file){const handle=await fsp.open(file,'r+');try{await handle.sync();}finally{await handle.close();}}
// Write a small file by temp + fsync + rename inside its own folder.
async function atomicWrite(file,data){
 const temp=file+'.'+randomUUID().slice(0,8)+'.tmp';
 try{await fsp.writeFile(temp,data);await syncFile(temp);await renameWithRetry(temp,file);}finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
// ---------- the stamp: file length + a hash of the authoritative ZIP central directory (section 7.2) ----------
const zip=require('./nm-zip.cjs');
async function takeStamp(file){
 const stat=await fsp.stat(file),archive=await zip.openArchive(file);
 try{return {path:file,size:stat.size,mtimeMs:Math.floor(stat.mtimeMs),directory:archive.cdHash};}finally{await archive.close();}
}
// A file matches a stamp when its length equals the stamp's and its authoritative directory hashes to the stamp's
// (equal path, size and time is the shortcut). With `packing` (an interrupted append) it is enough that a valid EOCD ends
// exactly at `from` with that directory: what follows was written by this working copy and is discarded by the next pack.
async function matchesStamp(file,stamp,{packing=null}={}){
 let stat;try{stat=await fsp.stat(file);}catch(error){if(error.code==='ENOENT')return false;throw error;}
 if(packing&&Number.isSafeInteger(packing.from)){
  if(stat.size<packing.from)return false;
  const source=await zip.FileSource.open(file);
  try{const found=await zip.candidateAt(source,packing.from-22);return !!found&&found.cdHash===stamp.directory;}catch{return false;}finally{await source.close();}
 }
 if(stat.size!==stamp.size)return false;
 if(Math.floor(stat.mtimeMs)===stamp.mtimeMs&&path.resolve(file).toLowerCase()===path.resolve(stamp.path).toLowerCase())return true;
 try{const archive=await zip.openArchive(file);try{return archive.cdHash===stamp.directory;}finally{await archive.close();}}catch{return false;}
}
// ---------- lock file ----------
const processAlive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code==='EPERM';}};
function readLock(folder){try{return JSON.parse(fs.readFileSync(path.join(folder,LOCK_NAME),'utf8'));}catch{return null;}}
function lockOwner(folder,{pid=process.pid,alive=processAlive}={}){
 const lock=readLock(folder);
 if(!lock||typeof lock.pid!=='number')return null;
 if(lock.pid===pid&&lock.host===os.hostname())return {...lock,self:true,live:true};
 return {...lock,self:false,live:lock.host===os.hostname()&&alive(lock.pid)};
}
function acquireLock(folder,{pid=process.pid,alive=processAlive}={}){
 const file=path.join(folder,LOCK_NAME),record={pid,host:os.hostname(),token:randomUUID(),started:new Date().toISOString()};
 for(let attempt=0;attempt<2;attempt++){
  try{fs.writeFileSync(file,JSON.stringify(record),{flag:'wx'});return {acquired:true,record};}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   const owner=lockOwner(folder,{pid,alive});
   if(owner&&(owner.live||owner.self))return {acquired:false,owner};
   fs.rmSync(file,{force:true});   // a dead owner's lock is the remains of a crash
  }
 }
 return {acquired:false,owner:lockOwner(folder,{pid,alive})};
}
const releaseLock=(folder,record)=>{const lock=readLock(folder);if(lock&&(!record||lock.token===record.token))fs.rmSync(path.join(folder,LOCK_NAME),{force:true});};
// ---------- working.json ----------
const validState=state=>state&&state.format===WORKING_FORMAT&&state.version===1&&typeof state.id==='string'&&state.source&&typeof state.source.path==='string'&&(state.source.size===null||Number.isFinite(state.source.size));
function readState(folder){try{const state=JSON.parse(fs.readFileSync(path.join(folder,STATE_NAME),'utf8'));return validState(state)?state:null;}catch{return null;}}
const writeState=(folder,state)=>atomicWrite(path.join(folder,STATE_NAME),JSON.stringify(state,null,2));
const newState=({id,source,now=new Date()})=>({format:WORKING_FORMAT,version:1,id,source,unpacked:now.toISOString(),changed:null,packed:null});
const later=(a,b)=>a!==null&&a!==undefined&&(b===null||b===undefined||Date.parse(a)>Date.parse(b));
// ---------- folder allocation ----------
const safeId=id=>String(id).replace(/[^\w-]/g,'_').slice(0,100)||'document';
// <root>/<manifest id>, with a numeric suffix when that name is held by a working copy of a different file.
function allocateFolder(root,id,sourcePath){
 const base=safeId(id);
 for(let n=0;n<1000;n++){
  const folder=path.join(root,n?base+'-'+(n+1):base);
  if(!fs.existsSync(folder)){fs.mkdirSync(folder,{recursive:true});return {folder,fresh:true};}
  const state=readState(folder);
  if(state&&path.resolve(state.source.path).toLowerCase()===path.resolve(sourcePath).toLowerCase())return {folder,fresh:false};
  if(!state&&!fs.readdirSync(folder).length)return {folder,fresh:true};
 }
 throw Error('Too many working folders for one document.');
}
// Every working folder under root: {folder,state,lock} (state null = unreadable).
function listWorking(root){
 let names=[];try{names=fs.readdirSync(root);}catch{return [];}
 return names.map(name=>path.join(root,name)).filter(folder=>{try{return fs.statSync(folder).isDirectory();}catch{return false;}}).map(folder=>({folder,state:readState(folder),lock:lockOwner(folder)}));
}
// Section 7.4. `current` is whether the .nm at source.path matches the stamp (or null when the file is missing).
function classify({state,matches,exists}){
 if(!state)return 'unreadable';
 if(!later(state.changed,state.packed)&&!state.packing)return 'clean';
 if(!exists)return 'orphan';
 return matches?'newer':'both';
}
module.exports={WORKING_FORMAT,LOCK_NAME,STATE_NAME,renameWithRetry,syncFile,atomicWrite,takeStamp,matchesStamp,acquireLock,releaseLock,lockOwner,readLock,readState,writeState,newState,later,allocateFolder,listWorking,classify,validState};
