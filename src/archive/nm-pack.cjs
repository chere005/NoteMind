'use strict';
// Packing a working folder back into its .nm (docs/NM-FORMAT-v2.md section 7.3): the normal pack appends only the changed
// entries and a new central directory; a full rewrite (compaction) happens when the rules of 7.3 require it.
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs'),seal=require('./nm-seal.cjs');
const {PART}=require('./short-names.cjs'),replacing=require('./replace-file.cjs'),nodeFs=require('node:fs');
const INDEX_NAME='working.index.json',SNAPSHOT_DIR='.pack-tmp';
class PackConflict extends Error{constructor(message,details={}){super(message);this.name='PackConflict';this.code='TARGET_CHANGED';Object.assign(this,details);}}
// ---------- the working folder's own entries ----------
// A folder that cannot be listed, or a picture or file that no entry can be named after, stops the pack: it would be left out without a word.
async function scanFolder(folder,profile='nm'){
 const found=new Map(),project=profile==='project',content=project?/^(?:notes\/[^/]+\/(?:img|assets)\/|files\/[^/]+\/[^/]+$)/:/^(?:img|assets)\//,tops=project?['notes','files']:['img','assets','strokes'];
 const walk=async(relative)=>{
  let items;try{items=await fsp.readdir(path.join(folder,relative),{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
  for(const item of items){
   const name=relative?relative+'/'+item.name:item.name;
   if(item.isDirectory()){if(tops.includes(name.split('/')[0]))await walk(name);continue;}
   if(!item.isFile()||PART.test(item.name))continue;
   if(!zip.nameAllowed(name,{project})){if(content.test(name))throw Error('"'+item.name+'" has a name that cannot be saved, so nothing was written.');continue;}
   const file=path.join(folder,name),stat=await fsp.stat(file);found.set(name,{name,file,size:stat.size,mtimeMs:Math.floor(stat.mtimeMs)});
  }
 };
 await walk('');return found;
}
const readIndex=folder=>{try{return JSON.parse(fs.readFileSync(path.join(folder,INDEX_NAME),'utf8'));}catch{return {};}};
const writeIndex=(folder,known)=>working.atomicWrite(path.join(folder,INDEX_NAME),JSON.stringify(known));
// ---------- unpacking ----------
// Extract every live entry of a version 2 archive into `folder` (verified, never outside it).
const EAGER=['manifest.json','document.md'],PROJECT_EAGER=['project.json'];
const profileOf=(state,archive)=>state?.profile==='project'||archive?.profile==='project'?'project':'nm';
const eagerOf=profile=>profile==='project'?PROJECT_EAGER:EAGER;
async function unpack(target,folder,{names=EAGER}={}){
 const archive=await zip.openArchiveCached(target,{legacy:false});   // only the eager entries are read; each is checked as it is read
 try{
  const known={};
  for(const entry of archive.entries){
   if(!names.includes(entry.name))continue;
   const data=await zip.readEntry(archive,entry),file=path.join(folder,...entry.name.split('/'));
   await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(file,data);const stat=await fsp.stat(file);
   known[entry.name]={size:entry.size,mtimeMs:Math.floor(stat.mtimeMs),crc:entry.crc};
  }
  await writeIndex(folder,known);
  return {entries:archive.entries.length,scanned:archive.scanned,directory:archive.cdHash};
 }finally{await archive.close();}
}
// Unpack one more entry (a drawing's strokes database, when it is opened); a no-op when it is already in the folder.
async function materialize(target,folder,name){
 const file=path.join(folder,...name.split('/'));
 if(fs.existsSync(file))return file;
 const archive=await zip.openArchive(target,{legacy:false});
 try{
  const entry=archive.byName.get(name);if(!entry)return null;
  const data=await zip.readEntry(archive,entry);await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(file,data);
  const known=readIndex(folder),stat=await fsp.stat(file);known[name]={size:entry.size,mtimeMs:Math.floor(stat.mtimeMs),crc:entry.crc};await writeIndex(folder,known);return file;
 }finally{await archive.close();}
}
// Before a working copy replaces a file that changed behind it (overwrite, keep both, save as after a conflict), every entry of the
// generation it last saw that is not in the folder and was not deleted is unpacked into `folder`: the replacement must hold the
// whole document, and the changed file is not that generation. Each entry comes from that generation, still inside the file when
// the change was an append, or from the changed file when it holds the entry with the same CRC-32 and size. If any cannot be found
// nothing is written (code ENTRIES_UNAVAILABLE). `newest` (a project saved beside its file): a note the folder has no part of, and that the
// file no longer holds as it was, is taken as the file has it now, or left out when it was deleted there. `sourceGone` accepts a file that no longer exists (its entries are lost anyway).
async function keepKnownEntries({folder,target,state,removedNames=new Set(),sourceGone=false,newest=false}){
 const profile=profileOf(state);
 const stamp=state?.source;if(!stamp||stamp.size===null||stamp.size===undefined)return [];   // nothing came from a file: the folder is the document
 const present=await scanFolder(folder,profile),skip=name=>present.has(name)||removedNames.has(name)||(profile==='nm'&&EAGER.includes(name));
 let file=null,old=null,current=null;
 try{
  if(!fs.existsSync(target)){if(sourceGone)return [];}
  else{
   file=await zip.FileSource.open(target).catch(error=>{if(error.code==='SEAL_DAMAGED')return null;throw error;});
   const unread=error=>{if(error.syscall&&!replacing.absent(error,target))throw error;return null;},found=file&&await zip.candidateAt(file,stamp.size-22).catch(unread);
   if(found&&found.cdHash===stamp.directory)old={source:file,...found,byName:new Map(found.entries.map(entry=>[entry.name,entry]))};
   current=await zip.openArchive(target,{legacy:false}).catch(unread);
  }
  const catalog=stamp.entries||(old?working.catalogOf(old.entries):null),missing=[],kept=[];
  if(!catalog)throw Object.assign(Error('The file changed outside NoteMind and this working copy cannot tell which pictures, attachments and drawings belong to it, so nothing was written. Your changes are kept.'),{code:'ENTRIES_UNAVAILABLE',missing:[]});
  const at=name=>path.join(folder,...name.split('/')),put=async(name,data)=>{await fsp.mkdir(path.dirname(at(name)),{recursive:true});await fsp.writeFile(at(name),data);kept.push(name);};
  const noteOf=name=>/^notes\/[^/]+\//.exec(name)?.[0]||name,edited=new Set(),changed=new Set();
  // A note that was only open is in the folder as the file had it: it does not count as edited, and is taken as the file has it now.
  for(const [name,item] of present){const known=catalog[name];if(newest&&known&&known[1]===item.size&&zip.crc32(await fsp.readFile(item.file))===known[0])continue;edited.add(noteOf(name));}
  for(const [name,[crc,size]] of Object.entries(catalog)){
   if(changed.has(noteOf(name)))continue;
   if(skip(name)){const now=current?.byName.get(name);if(newest&&current&&present.has(name)&&!edited.has(noteOf(name))&&/^notes\//.test(name)&&!(now&&now.crc===crc&&now.size===size))changed.add(noteOf(name));continue;}
   let data=null;
   for(const archive of [old,current]){const entry=archive?.byName.get(name);if(!entry||entry.crc!==crc||entry.size!==size)continue;try{data=await zip.readEntry(archive,entry);break;}catch(error){if(error.syscall)throw error;}}
   if(data)await put(name,data);
   else if(newest&&current&&!edited.has(noteOf(name)))changed.add(noteOf(name));
   else if(newest&&current?.byName.has(name))await put(name,await zip.readEntry(current,current.byName.get(name)));
   else missing.push(name);
  }
  for(const note of changed){
   for(const name of present.keys())if(noteOf(name)===note)await fsp.rm(at(name),{force:true});
   for(const name of kept.filter(name=>noteOf(name)===note)){await fsp.rm(at(name),{force:true});kept.splice(kept.indexOf(name),1);}
   for(const entry of current.entries)if(noteOf(entry.name)===note&&!removedNames.has(entry.name))await put(entry.name,await zip.readEntry(current,entry));
  }
  if(missing.length)throw Object.assign(Error('The file changed outside NoteMind and no longer holds '+missing.join(', ')+', so it was not replaced: that would lose '+(missing.length===1?'it':'them')+'. Your changes are kept.'),{code:'ENTRIES_UNAVAILABLE',missing});
  return kept;
 }finally{await current?.close().catch(()=>{});await file?.close().catch(()=>{});}
}
// Stored pictures and attachments are read straight from the archive by byte range, never unpacked.
async function readFromArchive(target,name){
 const archive=await zip.openArchive(target,{legacy:false});
 try{const entry=archive.byName.get(name);return entry?await zip.readEntry(archive,entry):null;}finally{await archive.close();}
}
async function manifestOf(archive){
 const entry=archive.byName.get(archive.profile==='project'?'project.json':'manifest.json');if(!entry)return null;
 try{return JSON.parse((await zip.readEntry(archive,entry)).toString('utf8'));}catch(error){if(error.syscall)throw error;return null;}
}
// A project's own version: 3 is the one this pack writes; a higher one is never written.
const currentOf=(profile,manifest)=>!!manifest&&(profile==='project'?manifest.version===3&&manifest.format==='notemind-project':manifest.version===2);
// ---------- the pack ----------
// options: {folder, target, snapshot(name)->path|null (a consistent file for an open database), dirty:Set(name), forceCompact,
//           overwrite (the user chose to replace a changed target), hooks:{before?,after?(step)}, now}
async function pack(options){
 let ino;try{ino=replacing.look(options.target)?.ino;}catch{}   // then the pack says what is wrong
 try{return await packOnce(options,ino);}catch(error){throw vanished(error,options.target,ino);}
}
async function packOnce(options,ino){
 const {folder,target,snapshot=async()=>null,dirty=new Set(),overwrite=false,removedNames=new Set(),hooks={},now=()=>new Date(),raw=new Map()}=options,forceCompact=options.forceCompact===true||overwrite;

 const state=working.readState(folder);if(!state)throw Error('The working copy is unreadable.');
 let profile=options.profile||profileOf(state);
 const after=async step=>{await hooks.after?.(step);};
 let archive=null,fileLength=0;
 const exists=await fsp.stat(target).then(stat=>{fileLength=stat.size;return true;},error=>{if(error.code==='ENOENT')return false;if(error.code==='SEAL_DAMAGED')return true;throw error;});
 // 1. The target must still be what this working copy last wrote or read. Asked again right before the file is changed: the program
 // it had to wait for may have been writing a new version there.
 const sealedAs=async()=>{const lock=await seal.sealedId(target);if(lock&&lock!==seal.coverOf(target))throw new seal.SealError('This file is password protected. Open it and enter its password first.','SEAL_LOCKED');};
 // An overwrite replaces the version whoever chose it was asked about (`seen` of the conflict), else the file as it is now. One that came since is asked about.
 const agreed=!overwrite?null:options.seen!==undefined?options.seen:replacing.look(target);
 const assertSame=async packing=>{
  await sealedAs();
  if(overwrite){if(!replacing.same(replacing.look(target),agreed))throw goneFrom(target,null,replacing.unplugged(target));return;}
  if(state.source&&state.source.size!==null){if(!(await working.matchesStamp(target,state.source,{packing})))throw goneFrom(target,null,replacing.unplugged(target));}
  else if(fs.existsSync(target))throw new PackConflict('A file already exists at the target.',{reason:'exists',seen:replacing.look(target)});
 };
 await assertSame(state.packing);
 try{
  // Replacing a changed file: the folder first gets every entry of the generation it last saw (nothing may be dropped).
  if(overwrite)await keepKnownEntries({folder,target,state,removedNames});
  // An interrupted append left bytes after `from`: they are discarded before anything else (section 7.3, step 4). matchesStamp
  // has already refused a tail that ends in a directory of its own (a later writer's generation): that is an external change.
  if(exists&&state.packing&&!overwrite&&Number.isSafeInteger(state.packing.from)&&fileLength>state.packing.from){await truncateTo(target,state.packing.from,()=>assertSame(state.packing));fileLength=state.packing.from;}
  // A file that cannot be read now is not an empty one: replacing it would drop every picture that was never unpacked.
  if(exists){try{archive=await zip.openArchive(target,{patience:working.WAIT});}catch(error){if(error.syscall)throw error;archive=null;}}
  // The directory this pack builds on must be the generation the working copy was stamped with: a reader that lists from the
  // directory alone and the full reader here could otherwise settle on different generations of a damaged file (section 2.7).
  if(archive&&!overwrite&&state.source?.directory&&archive.cdHash!==state.source.directory)throw goneFrom(target);
  if(archive&&archive.profile==='project')profile='project';
  const manifest=archive?await manifestOf(archive):null,isV2=!!archive&&archive.profile===profile&&currentOf(profile,manifest);
  if(profile==='project'&&manifest&&manifest.version>3&&archive.profile==='project')throw Object.assign(Error('This project was written by a newer NoteMind and is read only.'),{code:'PROJECT_READ_ONLY'});
  // 2. Snapshot and change set.
  await hooks.before?.(dirty);
  const folderEntries=await scanFolder(folder,profile),known=readIndex(folder),tempRoot=path.join(folder,SNAPSHOT_DIR);
  const current=new Map(),changed=new Map();   // name -> {data,crc,size} for entries whose content must be written
  const live=isV2?archive.byName:new Map();
  try{
   for(const [name,item] of folderEntries){
    const inArchive=live.get(name),remembered=known[name];
    const sure=inArchive&&item.size>=262144&&!dirty.has(name)&&remembered&&remembered.size===item.size&&remembered.mtimeMs===item.mtimeMs&&remembered.crc===inArchive.crc&&inArchive.size===item.size;
    if(sure){current.set(name,{unchanged:true,entry:inArchive,item});continue;}
    // A target that will be rewritten whole (not a current archive yet) streams its entries: nothing is held in memory.
    if(!isV2&&profile==='project'&&!/(^|\/)strokes\/[^/]+$/.test(name)){const crc=await crcOfFile(item.file);changed.set(name,{lazyFile:item.file,crc,size:item.size});current.set(name,{changed:true,item});continue;}
    let file=item.file;
    if(/(^|\/)strokes\/[^/]+$/.test(name)){const snap=await snapshot(name,tempRoot);if(snap)file=snap;}
    const data=await fsp.readFile(file),crc=zip.crc32(data);
    if(inArchive&&inArchive.size===data.length&&inArchive.crc===crc){current.set(name,{unchanged:true,entry:inArchive,item:{...item,size:data.length},crc});continue;}
    changed.set(name,{data,crc,size:data.length});current.set(name,{changed:true,item});
   }
  }finally{}
  // Entries copied from another archive as raw bytes (section 8.2, notes in and out): compressed data and CRC-32 are reused.
  for(const [name,value] of raw){
   if(!zip.nameAllowed(name,{project:true})&&!zip.nameAllowed(name))throw Error('Invalid entry name: '+name);
   changed.set(name,{read:value.read,method:value.method,crc:value.crc,csize:value.csize,size:value.size});current.set(name,{changed:true,item:null});
  }
  // An entry that is in the archive but not unpacked is kept as is; only an explicit deletion removes it.
  const removed=[...live.keys()].filter(name=>!folderEntries.has(name)&&removedNames.has(name));
  // An overwrite keeps nothing of the changed file that the folder (filled by keepKnownEntries) does not have.
  if(!overwrite)for(const [name,entry] of live)if(!folderEntries.has(name)&&!removedNames.has(name))current.set(name,{unchanged:true,entry,item:null});
  // A reader refuses a file with two names that are one on most disks.
  const lower=new Map();for(const name of current.keys()){const key=name.toLowerCase(),other=lower.get(key);if(other!==undefined)throw Error('"'+other+'" and "'+name+'" differ in case only, so nothing was saved.');lower.set(key,name);}
  if(isV2&&!changed.size&&!removed.length&&!forceCompact){
   await rememberAll(folder,folderEntries,current);await cleanup(tempRoot);
   const next={...state,packed:now().toISOString()};delete next.packing;await working.writeState(folder,next);
   return {mode:'none',changed:[],removed:[]};
  }
  // 3. Append or compact.
  let mode='compact',plan=null,volume=null;
  // A protected file is one encrypted envelope written from start to end: it is never appended to.
  if(isV2&&!forceCompact&&!overwrite&&!seal.coverOf(target)&&volumes.get(volume=volumeOf(target))!=='whole'&&!archive.scanned&&fileLength===archive.validEnd&&(profile==='project'?await startsAtZero(target):firstAtZero(archive))){
   plan=planAppend(archive,changed,current,removed,fileLength);
   if(plan.dead<=0.5*plan.length&&plan.length<=(profile==='project'?zip.PROJECT_LIMITS.file:zip.LIMITS.file))mode='append';
  }
  // An append is refused by a file that is read only. Replacing the file asks only its folder, and the mark would be gone: it is asked here.
  if(mode==='compact'&&exists)try{await (await working.briefly(()=>fsp.open(target,'r+'))).close();}catch(error){
   // Windows says the same of a file that another program is deleting.
   if(ino!==undefined&&at(target)?.ino!==ino)throw goneFrom(target);
   throw ['EPERM','EACCES','EROFS'].includes(error.code)?working.readOnlyError(target):error;
  }
  // A version 1 file is replaced by its conversion: the original goes into version history first (section 6).
  if(mode==='compact'&&exists&&!isV2)await hooks.beforeConvert?.(target);
  let stamp;
  if(mode==='append'){stamp=await doAppend({folder,target,volume,state,archive,plan,changed,current,removed,profile,hooks:{after},now,assertSame});if(!stamp){
   // Refused by the drive. The archive may have been closed for the append.
   mode='compact';const {cdHash}=archive;await archive.close();archive=await zip.openArchive(target,{patience:working.WAIT});if(archive.cdHash!==cdHash)throw goneFrom(target);
  }}
  if(!stamp){stamp=await doCompact({folder,target,state,folderEntries,changed,current,live,archive,removedNames,profile,hooks:{after},assertSame});archive=null;}
  const next={...working.readState(folder),source:stamp,packed:now().toISOString()};delete next.packing;
  await working.writeState(folder,next);
  await rememberAll(folder,folderEntries,current,changed);await cleanup(tempRoot);
  return {mode,changed:[...changed.keys()],removed,stamp};
 }finally{if(archive)await archive.close().catch(()=>{});}
}
// A project's first entry (project.json) moves at every change, so its archive starts at offset 0 with whatever local header is there.
async function startsAtZero(file){const handle=await fsp.open(file,'r');try{const head=Buffer.alloc(4);await handle.read(head,0,4,0);return head.readUInt32LE(0)===0x04034b50;}finally{await handle.close();}}
const firstAtZero=archive=>archive.entries.length===0||Math.min(...archive.entries.map(entry=>entry.offset))===0;
async function crcOfFile(file){
 const handle=await fsp.open(file,'r'),buffer=Buffer.allocUnsafe(1024*1024);let crc=0;
 try{for(;;){const {bytesRead}=await handle.read(buffer,0,buffer.length,null);if(!bytesRead)break;crc=zip.crc32(buffer.subarray(0,bytesRead),crc);}}finally{await handle.close();}
 return crc;
}
async function cleanup(dir){await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{});}
// ---------- drives that take no appends ----------
// How a volume is written, for as long as NoteMind runs, once an append failed there. 'place': it refuses every append (a network share seen from
// Windows, perhaps a cloud drive); the file is written at a position, as nothing else is possible, and looked at directly before the first byte.
// 'whole': it refuses that too, or what was read back was not what was written, so every save there replaces the file.
const volumes=new Map(),volumeOf=file=>{const full=path.resolve(file);return nodeFs.statSync(full,{bigint:true}).dev+(process.platform==='win32'?'|'+path.parse(full).root.toLowerCase():'');};   // Windows numbers every share 0
const NOT_THE_DRIVE=new Set(['ENOENT','ENOSPC','EDQUOT','EFBIG','EROFS','EIO','EBUSY']);
async function truncateTo(file,length,assertSame){
 const checked=at(file),handle=await replacing.beside(file)||await working.briefly(()=>fsp.open(file,'r+'));
 try{await assertSame();await replacing.seams.step?.('checked',{file});if(!holds(handle,file,checked))throw goneFrom(file);nodeFs.ftruncateSync(handle.fd,length);await handle.sync();}finally{await handle.close();}
}
// ---------- what is at the path while it is written in place ----------
// Another program can put its version there at any moment. Looked at synchronously, with nothing between the look and the write.
// With its folder it is the drive that is gone, and no other program has done anything: then that is the error (`error`, or that of the folder).
const goneFrom=(file,error,away=replacing.away(file))=>{
 if(away)return error?.syscall&&error.code!=='MOVED_ON'?error:away;
 let seen=null;try{seen=replacing.look(file);}catch{}return new PackConflict('The file was changed by something else.',{reason:fs.existsSync(file)?'changed':'missing',seen});
};
// Deleted while it was being read or opened (Windows refuses to open it until the last program has closed it), or another file has the name now and the
// drive ended the one that was open. `ino`: the number of the file the pack began with.
const deleting=(error,file,ino)=>ino!==undefined&&working.TRANSIENT.has(error?.code)&&error.path===file&&at(file)?.ino!==ino&&!replacing.away(file);
const vanished=(error,file,ino)=>['ENOENT','MOVED_ON'].includes(error?.code)&&error.path===file||replacing.lostTo(error,file,ino)||deleting(error,file,ino)?goneFrom(file,error):error;
const factsOf=stat=>({dev:String(stat.dev),ino:String(stat.ino),size:String(stat.size),mtimeNs:String(stat.mtimeNs)});
function at(file){try{return factsOf(nodeFs.statSync(file,{bigint:true}));}catch(error){if(error.code==='ENOENT'||process.platform==='win32'&&working.TRANSIENT.has(error.code))return null;throw error;}}   // Windows: deleted, but still open somewhere
const quietAt=file=>{try{return at(file);}catch{return null;}};
// The facts of the open file, when the path still leads to it, and it has the length (and, before anything is written, also the time) we know. Windows may number a drive
// differently for a handle and for a path.
function holds(handle,file,{size,mtimeNs,ino}={}){
 let held;const named=at(file);
 // A cloud drive can end the open file when another one takes its place.
 try{held=factsOf(nodeFs.fstatSync(handle.fd,{bigint:true}));}catch(error){if(!named||named.size!==String(size)||mtimeNs!==undefined&&named.mtimeNs!==mtimeNs||ino!==undefined&&named.ino!==ino)return false;throw error;}
 return !!named&&held.ino===named.ino&&(process.platform==='win32'||held.dev===named.dev)&&held.size===String(size)&&named.size===held.size&&(mtimeNs===undefined||held.mtimeNs===mtimeNs&&named.mtimeNs===mtimeNs)&&held;
}
// The path is opened afresh: the old directory still ends where it did, and ours ends the file.
async function wrote(file,{from,old,directory,own}){
 let found=false;
 try{const source=await zip.FileSource.open(file,{patience:working.WAIT});try{found=String(source.size)===own.size&&(await zip.candidateAt(source,from-22))?.cdHash===old&&(await zip.candidateAt(source,source.size-22))?.cdHash===directory;}finally{await source.close();}}
 catch(error){if(error.syscall)throw vanished(error,file,own.ino);}
 if(found)return;
 const now=at(file);if(now&&now.ino===own.ino&&now.size===own.size&&now.mtimeNs===own.mtimeNs)volumes.set(volumeOf(file),'whole');   // and nobody else was there
 throw goneFrom(file);
}
// The stamp of what we wrote, when that is what is at the path. Some drives correct the time later: then the directory tells.
async function confirmed(file,stamp,own){
 const now=at(file);if(!now||now.size!==own.size)throw goneFrom(file);
 if(now.mtimeNs===own.mtimeNs)return stamp;
 const there=await working.takeStamp(file).catch(error=>{if(error.syscall&&!replacing.absent(error,file))throw error;return null;});if(there?.size!==stamp.size||there.directory!==stamp.directory)throw goneFrom(file);
 return there;
}
// What was appended to another program's version is taken off again, if nothing follows it. `cut` is the same file, opened with the right to shorten
// it. Where that fails our bytes stay at the end; the conflict is what counts.
function takeBack(fd,cut,bytes){
 try{
  const node=number=>nodeFs.fstatSync(number,{bigint:true}),one=node(fd),two=node(cut);if(one.ino!==two.ino||one.dev!==two.dev)return;
  const {size}=nodeFs.fstatSync(fd),end=Buffer.alloc(bytes.length);
  if(size>=bytes.length&&nodeFs.readSync(fd,end,0,end.length,size-end.length)===end.length&&end.equals(bytes)&&nodeFs.fstatSync(fd).size===size)nodeFs.ftruncateSync(cut,size-end.length);
 }catch{}
}
const hashOf=parts=>{const hash=createHash('sha256');for(const part of parts)hash.update(part);return hash.digest('hex');};
const breathe=()=>new Promise(resolve=>setImmediate(resolve));
// What an append would produce: the new entries after the old end, then the directory and EOCD.
function planAppend(archive,changed,current,removed,fileLength){
 const encoded=[],directory=[];let offset=fileLength;
 for(const [name,value] of changed){const entry=value.read?zip.encodeRawEntry(name,value,null):zip.encodeEntry(name,value.data);if(value.read)entry.read=value.read;entry.offset=offset;offset+=entry.length;encoded.push(entry);directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});}
 for(const [name,value] of current)if(value.unchanged){const entry=value.entry;directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});}
 const dir=zip.encodeDirectory(directory),length=offset+dir.size+22;
 const dead=length-zip.liveBytes(directory)-dir.size-22;
 return {encoded,directory,dir,dataEnd:offset,length,dead,count:directory.length};
}
// Resolves to null when the drive refuses to be written like this and nothing was written.
async function doAppend({folder,target,volume,state,archive,plan,changed,profile='nm',hooks,now,assertSame}){
 const from=archive.validEnd,directory=hashOf(plan.dir.parts),{step}=replacing.seams;
 if(plan.count>(profile==='project'?zip.PROJECT_LIMITS.entries:zip.LIMITS.entries))throw Error('The document has too many entries.');
 // 4. Record that an append is in progress, durably, before the file is touched.
 await working.writeState(folder,{...state,packing:{from,directory}});
 const placed=replacing.alone(target)||volumes.has(volume),close=async()=>{if(cut!==handle)await cut?.close();cut=null;await handle?.close();handle=null;};
 let handle,cut,checked,sole=false,begun=false;const first=String(archive.source.ino);
 // Never because of another program: a drive ends the open file when another one takes the name.
 const refused=error=>at(target)?.ino!==first?goneFrom(target,error):Object.assign(error,{notThisWay:!begun&&!!error.code&&!NOT_THE_DRIVE.has(error.code)});
 try{
  checked=at(target);handle=cut=await replacing.beside(target);sole=!!handle;
  // Opened for appending: whatever another program does in the last instant, our bytes go behind its bytes and never over them. Not where nobody else
  // may write: such a drive takes no appends, or takes no notice of them.
  if(!handle)try{handle=await working.briefly(()=>fsp.open(target,placed?'r+':nodeFs.constants.O_RDWR|nodeFs.constants.O_APPEND));}
  catch(error){if(at(target)?.ino!==first)throw goneFrom(target);if(placed||NOT_THE_DRIVE.has(error.code))throw error;await (await fsp.open(target,'r+')).close();throw refused(error);}   // it can be written, but not like this
  // Windows gives such a handle no right to shorten the file. Opened now, it stays the same file whatever the path leads to later.
  cut||=process.platform==='win32'&&!placed?await working.briefly(()=>fsp.open(target,'r+')):handle;
  if(!placed)checked=at(target);   // else before the waiting: what was done meanwhile is seen too
  try{await assertSame();}catch(error){await working.writeState(folder,{...state,packing:undefined});throw error;}   // nothing was appended
  await hooks.after('packing');await step?.('checked',{file:target});
  if(!holds(handle,target,checked))throw goneFrom(target);
  // 5. New and changed entries, starting right after the old EOCD.
  let end=from;
  const put=async bytes=>{
   for(let done=0;done<bytes.length;){
    // Nobody else can write into a file that is open like this, and a drive that lets another one take its name ends it: looked at once more at the end.
    if(!sole&&!holds(handle,target,{size:end}))throw goneFrom(target);
    step?.('looked',{file:target});
    // Windows: a drive that takes no notice of the appending writes at the position, which is then the right one.
    let n;try{n=nodeFs.writeSync(handle.fd,bytes,done,Math.min(1024*1024,bytes.length-done),placed||process.platform==='win32'?end:null);}catch(error){throw refused(error);}
    if(!n)throw Error('The archive write stopped.');
    const size=sole&&begun?end+n:nodeFs.fstatSync(handle.fd).size;if(size===from&&end===from)throw refused(Object.assign(Error('The drive wrote nothing.'),{code:'ENOTSUP'}));
    begun=true;
    if(size!==end+n){takeBack(handle.fd,cut.fd,bytes.subarray(done,done+n));throw goneFrom(target);}
    done+=n;end+=n;if(done<bytes.length)await breathe();
   }
  };
  for(const entry of plan.encoded){const parts=entry.read?[...entry.parts,await entry.read()]:entry.parts;if(entry.length<1024*1024)await put(Buffer.concat(parts));else for(const part of parts)await put(part);await step?.('writing',{file:target});}
  await hooks.after('entries-written');
  // 6. Entry data reaches the disk before any directory refers to it.
  await handle.sync();await hooks.after('entries-synced');
  // 7. The new central directory and a 22-byte EOCD with no comment.
  const directoryOffset=end;
  await put(Buffer.concat([...plan.dir.parts,zip.encodeEocd(plan.count,plan.dir.size,directoryOffset)]));
  await hooks.after('directory-written');
  // 8.
  await handle.sync();await hooks.after('directory-synced');await step?.('written',{file:target});
  // The stamp is of what was written, never of whatever is at the path now. Both directories are read back: a program that wrote into the same
  // file meanwhile left other bytes there, and a drive can have said more than it did.
  const own=holds(handle,target,{size:end});if(!own)throw goneFrom(target);
  await close();await wrote(target,{from,old:archive.cdHash,directory,own});
  return await confirmed(target,{path:target,size:end,mtimeMs:Number(BigInt(own.mtimeNs)/1000000n),directory,entries:working.catalogOf(plan.directory)},own);
 }catch(caught){
  const error=vanished(caught,target,first);
  // Closed first: with that handle open, a share goes on giving a wrong length. Whether the file is still ours is checked again before it is replaced.
  if(error.notThisWay){await close().catch(()=>{});volumes.set(volume,placed?'whole':'place');await working.writeState(folder,{...state,packing:undefined});return null;}
  // Nor is a change believed that is not there any more once it is closed: the file is replaced then, checked again like every other.
  if(error.code==='TARGET_CHANGED'&&!begun){
   await close().catch(()=>{});const now=quietAt(target);
   if(now?.ino===first&&now.size===String(from)&&now.mtimeNs===checked?.mtimeNs&&await assertSame().then(()=>true,()=>false)){await working.writeState(folder,{...state,packing:undefined});return null;}
  }
  // Not our file any more, or not ours alone. No tail there is ours to cut off: the working copy keeps the changes, and the person is asked.
  // Nor is there any where nothing was written: the next save would take what another program appends for ours.
  if(error.code==='TARGET_CHANGED'||error.syscall&&!begun&&quietAt(target)?.size===String(from))await working.writeState(folder,{...state,packing:undefined});
  throw error;
 }finally{if(cut!==handle)await cut?.close().catch(()=>{});await handle?.close().catch(()=>{});}
}
async function writeAll(handle,buffer,position){let done=0;while(done<buffer.length){const {bytesWritten}=await handle.write(buffer,done,buffer.length-done,position+done);if(!bytesWritten)throw Error('The archive write stopped.');done+=bytesWritten;}}
// A complete single-generation archive in a temporary file beside the target, flushed, then renamed over it.
async function doCompact({folder,target,state,folderEntries,changed,current,archive,removedNames,profile='nm',hooks,assertSame}){
 const project=profile==='project',limits=project?{entries:zip.PROJECT_LIMITS.entries,contents:zip.PROJECT_LIMITS.contents,file:zip.PROJECT_LIMITS.file}:zip.LIMITS,required=project?['project.json']:['document.md','manifest.json'];
 const retained=[...current].filter(([name,value])=>!folderEntries.has(name)&&value.unchanged&&value.entry&&archive).map(([name])=>name);
const rawNames=[...changed].filter(([,value])=>value.read).map(([name])=>name);
 const names=[...new Set([...folderEntries.keys(),...retained,...rawNames])].map(name=>({name})).sort(zip.byRank).map(item=>item.name);
 if(names.length>limits.entries)throw Error('The document has too many entries.');
 if(!required.every(name=>names.includes(name)))throw Error('The working copy is incomplete.');
 await fsp.mkdir(path.dirname(target),{recursive:true});
 const temp=require('./short-names.cjs').beside(target,'.'+randomUUID().slice(0,8)+'.tmp','.');
 let handle,total=0;
 try{
  handle=await fsp.open(temp,'wx');let at=0;const directory=[];
  for(const name of names){
   const value=changed.get(name);
   // A project copies the entries it did not touch as raw bytes (section 8.2, working copy 5): nothing is inflated or deflated again.
   let entry,size;
   if(value?.read){entry=zip.encodeRawEntry(name,value,await value.read());size=value.size;}
   else if(project&&!value&&!folderEntries.has(name)){const source=current.get(name).entry;entry=zip.encodeRawEntry(name,source,await zip.readRaw(archive,source));size=source.size;}
   else{
    const data=value?(value.data??await fsp.readFile(value.lazyFile)):folderEntries.has(name)?await fsp.readFile(folderEntries.get(name).file):await zip.readEntry(archive,current.get(name).entry);
    if(!value&&folderEntries.has(name)){const crcCheck=zip.crc32(data);const live=current.get(name);if(live?.entry&&live.entry.crc!==crcCheck)throw Error('The working copy changed while it was being packed.');}
    entry=zip.encodeEntry(name,data);size=data.length;
   }
   total+=size;if(total>limits.contents)throw Error('The document is too large.');
   entry.offset=at;
   for(const part of entry.parts){await writeAll(handle,part,at);at+=part.length;}
   directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});
  }
  const dir=zip.encodeDirectory(directory),directoryOffset=at;
  for(const part of dir.parts){await writeAll(handle,part,at);at+=part.length;}
  await writeAll(handle,zip.encodeEocd(directory.length,dir.size,directoryOffset),at);at+=22;
  if(at>limits.file)throw Error('The document is too large.');
  await hooks.after('compact-written');
  await handle.sync();await handle.close();handle=null;if(archive)await archive.close().catch(()=>{});
  // Its stamp is made of the bytes written here, before they get their name.
  const stamp={path:target,size:at,mtimeMs:0,directory:hashOf(dir.parts),entries:working.catalogOf(directory)};
  let own;try{({own}=await replacing.replaceFile(temp,target,{verify:()=>assertSame()}));}catch(error){throw error.code==='FILE_CHANGED'?goneFrom(target):error;}
  stamp.mtimeMs=Number(BigInt(own.mtimeNs)/1000000n);
  await hooks.after('compact-renamed');
  return await confirmed(target,stamp,own);
 }finally{await handle?.close().catch(()=>{});await fsp.rm(temp,{force:true}).catch(()=>{});}
}
// Size and time are the ones scanFolder saw BEFORE the entry was read: a file changed while it was being packed then differs at the
// next pack and is read again, instead of being taken for the content that was packed.
async function rememberAll(folder,entries,current,changed=new Map()){
 const known={};
 for(const [name,item] of entries){
  if(!fs.existsSync(item.file))continue;
  const value=changed.get(name),previous=current.get(name);
  const crc=value?value.crc:previous?.entry?.crc??previous?.crc;
  if(crc===undefined)continue;
  known[name]={size:value?value.size:item.size,mtimeMs:item.mtimeMs,crc};
 }
 await writeIndex(folder,known);
}
// Dead space and live bytes of an existing archive file (for tests and the Compact command).
async function deadSpace(file){
 const archive=await zip.openArchive(file);
 try{const stat=await fsp.stat(file);return {length:stat.size,dead:stat.size-zip.liveBytes(archive.entries)-archive.cdSize-22,scanned:archive.scanned};}finally{await archive.close();}
}
module.exports={volumes,volumeOf,pack,keepKnownEntries,unpack,materialize,readFromArchive,EAGER,scanFolder,deadSpace,PackConflict,INDEX_NAME,SNAPSHOT_DIR,readIndex,writeIndex};
