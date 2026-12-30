'use strict';
// Working copies of .nm files (docs/NM-FORMAT-v2.md section 7): folder allocation, working.json, the lock file, the
// source stamp, and crash-recovery classification. Packing itself lives in nm-pack.cjs.
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const seal=require('./nm-seal.cjs'),{ownerRunning,ownerRecord}=require('./lock-owner.cjs');
const WORKING_FORMAT='notemind-working',LOCK_NAME='working.lock',STATE_NAME='working.json';
const TRANSIENT=new Set(['EPERM','EBUSY','EACCES']);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Windows: antivirus and indexers hold files briefly, so a rename can fail with EPERM/EBUSY/EACCES. Bounded retry (as ScrollMind).
// `before` repeats the checks a rename depends on ahead of every try. `free`: only to a name that is free at the moment of the rename (EEXIST).
// A person's file that is replaced goes through replace-file.cjs instead.
async function renameWithRetry(from,to,{attempts=10,io=fsp,platform=process.platform,before=null,free=false}={}){
 for(let attempt=0;;attempt++){
  try{await before?.();return await (free?require('./replace-file.cjs').moveNew(from,to):io.rename(from,to));}
  catch(error){
   if(platform!=='win32'||!TRANSIENT.has(error.code)||attempt>=attempts)throw error;
   const target=await io.stat(to).catch(()=>null);
   if(target?.isDirectory()&&!(await io.stat(from).catch(()=>null))?.isDirectory())throw Object.assign(Error('EISDIR: illegal operation on a directory, rename'),{code:'EISDIR'});
   await sleep(20*(attempt+1));
  }
 }
}
// The same for any other single step, and what it takes together where a file is opened to be read (replace-file.cjs afresh).
const WAIT=1100;
async function briefly(run,{attempts=10,platform=process.platform}={}){
 for(let attempt=0;;attempt++)try{return await run();}catch(error){if(platform!=='win32'||!TRANSIENT.has(error.code)||attempt>=attempts)throw error;await sleep(20*(attempt+1));}
}
// Whether this user may not change `file` (its read-only mark, its permissions, a read-only drive), as opposed to a file in use now.
// Opening it for writing is the only sure test on Windows; nothing is written.
async function readOnlyFile(file){try{await (await fsp.open(file,'r+')).close();return false;}catch(error){return ['EPERM','EACCES','EROFS'].includes(error.code);}}
// Whether another program has `file` open in a way that keeps it from being written, or with `remove` from being deleted (Windows;
// elsewhere nothing does). Giving a file the name it has asks Windows for the same right as deleting it, and changes nothing.
async function inUse(file,{remove=false}={}){try{await (await fsp.open(file,'r+')).close();if(remove)await fsp.rename(file,file);return false;}catch(error){return error.code==='EBUSY';}}
const readOnlyError=file=>Object.assign(Error('"'+path.basename(file)+'" is read only. Your changes are kept in NoteMind but are not in the file. Use Save As to save them as another file.'),{code:'FILE_READ_ONLY'});
async function syncFile(file){const handle=await fsp.open(file,'r+');try{await handle.sync();}finally{await handle.close();}}
// Write a small file by temp + fsync + rename inside its own folder.
async function atomicWrite(file,data){
 const temp=file+'.'+randomUUID().slice(0,8)+'.tmp';
 try{await fsp.writeFile(temp,data);await syncFile(temp);await renameWithRetry(temp,file);}finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
// ---------- the stamp: file length + a hash of the authoritative ZIP central directory (section 7.2) ----------
const zip=require('./nm-zip.cjs');
// `entries` ({name:[crc,size]}) records what this generation holds, so that an overwrite after an external change can tell which
// entries it must carry over and whether a changed file still holds them unchanged (nm-pack keepKnownEntries).
const catalogOf=entries=>Object.fromEntries(entries.map(entry=>[entry.name,[entry.crc,entry.size]]));
const {movedOn,absent}=require('./replace-file.cjs');
async function takeStamp(file){
 const stat=await fsp.stat(file),archive=await zip.openArchiveCached(file,{patience:WAIT});
 try{return {path:file,size:stat.size,mtimeMs:Math.floor(stat.mtimeMs),directory:archive.cdHash,entries:catalogOf(archive.entries)};}finally{await archive.close();}
}
// Whether bytes after `from` end in a complete central directory of their own: then a writer appended a whole generation after an
// interrupted append of ours, and truncating at `from` would discard it. `own` is the hash of the directory our append planned
// (packing.directory): a crash after writing it leaves that one, which is ours to redo.
async function tailHasDirectory(source,from,{own=null}={}){
 const signature=Buffer.from([0x50,0x4b,0x05,0x06]),BLOCK=1024*1024;let end=source.size;
 while(end>from){
  const start=Math.max(from,end-BLOCK-3),block=await source.read(start,end-start);
  for(let at=block.length-4;at>=0;at--){if(block[at]!==0x50||!block.subarray(at,at+4).equals(signature))continue;const found=await zip.candidateAt(source,start+at).catch(()=>null);if(found&&found.cdOffset>=from&&found.cdHash!==own)return true;}
  if(start===from)break;end=start+3;
 }
 return false;
}
// A file matches a stamp when its length equals the stamp's and its authoritative directory hashes to the stamp's
// (equal path, size and time is the shortcut). With `packing` (an interrupted append) it is enough that a valid EOCD ends
// exactly at `from` with that directory: what follows was written by this working copy and is discarded by the next pack.
async function matchesStamp(file,stamp,{packing=null}={}){
 let stat;try{stat=await fsp.stat(file);}catch(error){if(['ENOENT','SEAL_DAMAGED'].includes(error.code))return false;throw error;}   // not what we wrote: another program did that
 if(packing&&Number.isSafeInteger(packing.from)){
  if(stat.size<packing.from)return false;
  const source=await zip.FileSource.open(file);
  try{const found=await zip.candidateAt(source,packing.from-22);if(!found||found.cdHash!==stamp.directory)return false;return !(source.size>packing.from&&await tailHasDirectory(source,packing.from,{own:packing.directory||null}));}catch(error){if(error.syscall)throw error;return false;}finally{await source.close();}
 }
 if(stat.size!==stamp.size)return false;
 if(Math.floor(stat.mtimeMs)===stamp.mtimeMs&&path.resolve(file).toLowerCase()===path.resolve(stamp.path).toLowerCase())return true;
 try{const archive=await zip.openArchiveCached(file,{patience:WAIT});try{return archive.cdHash===stamp.directory;}finally{await archive.close();}}catch(error){if(error.syscall&&!absent(error,file))throw error;return false;}   // one that cannot be read now is not another one
}
// ---------- lock file ----------
const processAlive=(pid,lock)=>ownerRunning(lock);
function readLock(folder){try{return JSON.parse(fs.readFileSync(path.join(folder,LOCK_NAME),'utf8'));}catch{return null;}}
function lockOwner(folder,{pid=process.pid,alive=processAlive}={}){
 const lock=readLock(folder);
 if(!lock||typeof lock.pid!=='number')return null;
 const here=lock.host===os.hostname();
 // This process may have been given the number of the one that crashed.
 if(lock.pid===pid&&here&&(pid!==process.pid||ownerRunning(lock)))return {...lock,self:true,live:true};
 return {...lock,self:false,live:here&&alive(lock.pid,lock)};
}
function acquireLock(folder,{pid=process.pid,alive=processAlive}={}){
 const file=path.join(folder,LOCK_NAME),record={...(pid===process.pid?ownerRecord():{pid,host:os.hostname()}),token:randomUUID(),started:new Date().toISOString()};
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
// A lock that is refused for now goes with its folder, or is a dead owner's once this process ends.
const releaseLock=(folder,record)=>{const lock=readLock(folder);if(lock&&(!record||lock.token===record.token))try{fs.rmSync(path.join(folder,LOCK_NAME),{force:true});}catch(error){if(!TRANSIENT.has(error.code))throw error;}};
// ---------- working.json ----------
const validState=state=>state&&state.format===WORKING_FORMAT&&state.version===1&&typeof state.id==='string'&&state.source&&typeof state.source.path==='string'&&(state.source.size===null||Number.isFinite(state.source.size));
function readState(folder){try{const state=JSON.parse(fs.readFileSync(path.join(folder,STATE_NAME),'utf8'));return validState(state)?state:null;}catch{return null;}}
const writeState=(folder,state)=>atomicWrite(path.join(folder,STATE_NAME),JSON.stringify(state,null,2));
const newState=({id,source,now=new Date()})=>({format:WORKING_FORMAT,version:1,id,source,unpacked:now.toISOString(),changed:null,packed:null});
const later=(a,b)=>a!==null&&a!==undefined&&(b===null||b===undefined||Date.parse(a)>Date.parse(b));
// Beside the encrypted state of a protected file: the path of that file, which was gone when the last changes should have gone into it. Without it
// the next start could not tell whose changes these are, nor ask for the password (main/protect.cjs offerGone).
const GONE_NAME='.gone';
// ---------- folder allocation ----------
const safeId=id=>String(id).replace(/[^\w-]/g,'_').slice(0,100)||'document';
// <root>/<manifest id>, with a numeric suffix when that name is held by a working copy of a different file.
// `not`: folders that must be left alone.
function allocateFolder(root,id,sourcePath,{not=new Set()}={}){
 const base=safeId(id);
 for(let n=0;n<1000;n++){
  const folder=path.join(root,n?base+'-'+(n+1):base);if(not.has(folder))continue;
  const held=seal.coverOf(folder),covered=seal.coverLike(folder,sourcePath);   // a protected file's working copy is encrypted with its key
  const fresh=()=>{if(!covered)seal.uncover(folder);fs.mkdirSync(folder,{recursive:true});return {folder,fresh:true};};   // nor with the key of a password that has been removed: nobody could read it after a crash
  if(!fs.existsSync(folder))return fresh();
  const state=readState(folder);
  if(state&&path.resolve(state.source.path).toLowerCase()===path.resolve(sourcePath).toLowerCase())return {folder,fresh:false};
  if(!state&&!fs.readdirSync(folder).length)return fresh();
  if(covered){if(held)seal.cover(folder,held);else seal.uncover(folder);}   // another document's, perhaps open: it goes on with its own key
 }
 throw Error('Too many working folders for one document.');
}
// A leftover folder that must not be reused or deleted: renamed beside itself, where recovery (listWorking) still finds it.
async function setAside(folder){const target=folder+'.aside-'+Date.now()+'-'+randomUUID().slice(0,6);await renameWithRetry(folder,target);return target;}
// Delete a working folder that is no longer needed. Failing to is no failure of the save, close or open it follows: what another program
// still holds is marked clean, so nothing offers it as unsaved work and the next start deletes it. The whole call is repeated for about a
// second: the retries of fs.rm itself (maxRetries) multiply with every folder level, to a quarter of an hour for a project's file.
async function removeFolder(folder){
 const state=readState(folder);
 // That program can still save into a project's file it has open. Such files stay, so the next start finds and offers what it saved.
 if(state&&await keepOpenElsewhere(folder,state))return false;
 for(let attempt=0;;attempt++)try{await fsp.rm(folder,{recursive:true,force:true});return true;}
 catch(error){
  if(attempt<10&&(TRANSIENT.has(error.code)||error.code==='ENOTEMPTY')){await sleep(20*(attempt+1));continue;}
  if(state)await writeState(folder,{...state,changed:null,packing:undefined}).catch(()=>{});return false;
 }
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
// Files of a project opened in another application live as files/<id>/open/<name>; open.json records them ({ref:name}) so a crash
// recovery or an export can fold their edits back in (section 8.2, working copy 2).
const OPEN_NAME='open.json';
function readOpenFiles(folder){try{const value=JSON.parse(fs.readFileSync(path.join(folder,OPEN_NAME),'utf8'));return value&&typeof value==='object'&&!Array.isArray(value)?value:{};}catch{return {};}}
async function writeOpenFiles(folder,map){if(!Object.keys(map).length){await fsp.rm(path.join(folder,OPEN_NAME),{force:true});return;}await atomicWrite(path.join(folder,OPEN_NAME),JSON.stringify(map));}
// The recorded open files: {ref, shown: the copy the other application has, held: the entry it belongs to}.
function openCopies(folder){
 return Object.entries(readOpenFiles(folder)).flatMap(([ref,name])=>{
  if(typeof name!=='string'||!/^[^/\\]+\/[^/\\]+$/.test(ref)||ref.split('/').some(part=>part==='..'||part==='.')||/[\\/]/.test(name)||name==='..'||name==='.')return [];
  const [id,segment]=ref.split('/');return [{ref,shown:path.join(folder,'files',id,'open',name),held:path.join(folder,'files',id,segment)}];
 });
}
// What other programs have open there, without open.json, which cannot be read when its password is gone: {id, copy}. The files that programs keep
// beside a document while it is open are left out.
function shownCopies(folder){
 const names=dir=>{try{return fs.readdirSync(dir,{withFileTypes:true});}catch{return [];}};
 return names(path.join(folder,'files')).flatMap(({name:id})=>names(path.join(folder,'files',id,'open')).filter(item=>item.isFile()&&!/^(~\$|~WR.*\.tmp$|\.~lock\.|\._|\.DS_Store$)/i.test(item.name)).map(item=>({id,copy:path.join(folder,'files',id,'open',item.name)})));
}
// The ones another program still has open, or has a file of its own open beside, so that the folder cannot be deleted: {ref:name}.
async function openElsewhere(folder){
 const map={};
 for(const {ref,shown} of openCopies(folder))for(const name of await fsp.readdir(path.dirname(shown)).catch(()=>[]))if(await inUse(path.join(path.dirname(shown),name),{remove:true})){map[ref]=path.basename(shown);break;}
 return map;
}
// Leave nothing in the folder but those files and what foldOpenFiles compares them with. false: there are none. Of changes that were
// discarded nothing is offered again: only what the program saves from now on.
async function keepOpenElsewhere(folder,state){
 const map=await openElsewhere(folder),ids=Object.keys(map).map(ref=>ref.split('/')[0]);if(!ids.length)return false;
 if(later(state.changed,state.packed)||state.packing)await foldOpenFiles(folder).catch(()=>{});
 await writeState(folder,{...state,changed:null,packing:undefined,removed:[]}).catch(()=>{});
 const clear=async(dir,keep)=>{for(const name of await fsp.readdir(dir).catch(()=>[]))if(!keep.includes(name))await fsp.rm(path.join(dir,name),{recursive:true,force:true}).catch(()=>{});};
 await writeOpenFiles(folder,map).catch(()=>{});await clear(folder,[STATE_NAME,OPEN_NAME,'files']);await clear(path.join(folder,'files'),ids);
 return true;
}
// Copy every recorded open file whose copy differs from the held entry back over it.
async function foldOpenFiles(folder){
 const folded=[];
 for(const {ref,shown,held} of openCopies(folder)){
  let bytes;try{bytes=await fsp.readFile(shown);}catch{continue;}
  let same=false;try{same=bytes.equals(await fsp.readFile(held));}catch{}
  if(!same){await fsp.mkdir(path.dirname(held),{recursive:true});await fsp.writeFile(held,bytes);folded.push(ref);}
 }
 return folded;
}
module.exports={WAIT,movedOn,GONE_NAME,shownCopies,readOpenFiles,writeOpenFiles,openElsewhere,foldOpenFiles,setAside,removeFolder,tailHasDirectory,catalogOf,WORKING_FORMAT,LOCK_NAME,STATE_NAME,TRANSIENT,renameWithRetry,briefly,readOnlyFile,inUse,readOnlyError,syncFile,atomicWrite,takeStamp,matchesStamp,acquireLock,releaseLock,lockOwner,readLock,readState,writeState,newState,later,allocateFolder,listWorking,classify,validState};
