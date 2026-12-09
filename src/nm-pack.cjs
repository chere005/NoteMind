'use strict';
// Packing a working folder back into its .nm (docs/NM-FORMAT-v2.md section 7.3): the normal pack appends only the changed
// entries and a new central directory; a full rewrite (compaction) happens when the rules of 7.3 require it.
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs');
const INDEX_NAME='working.index.json',SNAPSHOT_DIR='.pack-tmp';
class PackConflict extends Error{constructor(message,details={}){super(message);this.name='PackConflict';this.code='TARGET_CHANGED';Object.assign(this,details);}}
// ---------- the working folder's own entries ----------
async function scanFolder(folder){
 const found=new Map();
 const walk=async(relative)=>{
  let items;try{items=await fsp.readdir(path.join(folder,relative),{withFileTypes:true});}catch{return;}
  for(const item of items){
   const name=relative?relative+'/'+item.name:item.name;
   if(item.isDirectory()){if(['img','assets','strokes'].includes(name.split('/')[0]))await walk(name);continue;}
   if(!item.isFile()||!zip.nameAllowed(name))continue;
   const file=path.join(folder,name),stat=await fsp.stat(file);found.set(name,{name,file,size:stat.size,mtimeMs:Math.floor(stat.mtimeMs)});
  }
 };
 await walk('');return found;
}
const readIndex=folder=>{try{return JSON.parse(fs.readFileSync(path.join(folder,INDEX_NAME),'utf8'));}catch{return {};}};
const writeIndex=(folder,known)=>working.atomicWrite(path.join(folder,INDEX_NAME),JSON.stringify(known));
// ---------- unpacking ----------
// Extract every live entry of a version 2 archive into `folder` (verified, never outside it).
const EAGER=['manifest.json','document.md'];
async function unpack(target,folder,{names=EAGER}={}){
 const archive=await zip.openArchive(target,{legacy:false});
 try{
  const known={};
  for(const entry of archive.entries){
   if(!names.includes(entry.name))continue;
   const data=await zip.readEntry(archive,entry),file=path.join(folder,...entry.name.split('/'));
   await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.writeFile(file,data);const stat=await fsp.stat(file);
   known[entry.name]={size:entry.size,mtimeMs:Math.floor(stat.mtimeMs),crc:entry.crc};
  }
  await writeIndex(folder,known);
  return {entries:archive.entries.length,scanned:archive.scanned};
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
// Stored pictures and attachments are read straight from the archive by byte range, never unpacked.
async function readFromArchive(target,name){
 const archive=await zip.openArchive(target,{legacy:false});
 try{const entry=archive.byName.get(name);return entry?await zip.readEntry(archive,entry):null;}finally{await archive.close();}
}
async function manifestOf(archive){
 const entry=archive.byName.get('manifest.json');if(!entry)return null;
 try{return JSON.parse((await zip.readEntry(archive,entry)).toString('utf8'));}catch{return null;}
}
// ---------- the pack ----------
// options: {folder, target, snapshot(name)->path|null (a consistent file for an open database), dirty:Set(name), forceCompact,
//           overwrite (the user chose to replace a changed target), hooks:{before?,after?(step)}, now}
async function pack(options){
 const {folder,target,snapshot=async()=>null,dirty=new Set(),overwrite=false,removedNames=new Set(),hooks={},now=()=>new Date()}=options,forceCompact=options.forceCompact===true||overwrite;
 const state=working.readState(folder);if(!state)throw Error('The working copy is unreadable.');
 const after=async step=>{await hooks.after?.(step);};
 let archive=null,fileLength=0;
 const exists=await fsp.stat(target).then(stat=>{fileLength=stat.size;return true;},error=>{if(error.code==='ENOENT')return false;throw error;});
 // 1. The target must still be what this working copy last wrote or read.
 if(!overwrite){
  if(state.source&&state.source.size!==null){if(!(await working.matchesStamp(target,state.source,{packing:state.packing})))throw new PackConflict('The file was changed by something else.',{reason:exists?'changed':'missing'});}
  else if(exists)throw new PackConflict('A file already exists at the target.',{reason:'exists'});
 }
 try{
  // An interrupted append left bytes after `from`: they are discarded before anything else (section 7.3, step 4).
  if(exists&&state.packing&&!overwrite&&Number.isSafeInteger(state.packing.from)&&fileLength>state.packing.from){await truncateTo(target,state.packing.from);fileLength=state.packing.from;}
  if(exists){try{archive=await zip.openArchive(target);}catch{archive=null;}}
  const manifest=archive?await manifestOf(archive):null,isV2=!!archive&&manifest&&manifest.version===2;
  // 2. Snapshot and change set.
  await hooks.before?.(dirty);
  const folderEntries=await scanFolder(folder),known=readIndex(folder),tempRoot=path.join(folder,SNAPSHOT_DIR);
  const current=new Map(),changed=new Map();   // name -> {data,crc,size} for entries whose content must be written
  const live=isV2?archive.byName:new Map();
  try{
   for(const [name,item] of folderEntries){
    const inArchive=live.get(name),remembered=known[name];
    const sure=inArchive&&item.size>=262144&&!dirty.has(name)&&remembered&&remembered.size===item.size&&remembered.mtimeMs===item.mtimeMs&&remembered.crc===inArchive.crc&&inArchive.size===item.size;
    if(sure){current.set(name,{unchanged:true,entry:inArchive,item});continue;}
    let file=item.file;
    if(name.startsWith('strokes/')){const snap=await snapshot(name,tempRoot);if(snap)file=snap;}
    const data=await fsp.readFile(file),crc=zip.crc32(data);
    if(inArchive&&inArchive.size===data.length&&inArchive.crc===crc){current.set(name,{unchanged:true,entry:inArchive,item:{...item,size:data.length},crc});continue;}
    changed.set(name,{data,crc,size:data.length});current.set(name,{changed:true,item});
   }
  }finally{}
  // An entry that is in the archive but not unpacked is kept as is; only an explicit deletion removes it.
  const removed=[...live.keys()].filter(name=>!folderEntries.has(name)&&removedNames.has(name));
  for(const [name,entry] of live)if(!folderEntries.has(name)&&!removedNames.has(name))current.set(name,{unchanged:true,entry,item:null});
  if(isV2&&!changed.size&&!removed.length&&!forceCompact){
   await rememberAll(folder,folderEntries,current);await cleanup(tempRoot);
   const next={...state,packed:now().toISOString()};delete next.packing;await working.writeState(folder,next);
   return {mode:'none',changed:[],removed:[]};
  }
  // 3. Append or compact.
  let mode='compact',plan=null;
  if(isV2&&!forceCompact&&!overwrite&&!archive.scanned&&fileLength===archive.validEnd&&firstAtZero(archive)){
   plan=planAppend(archive,changed,current,removed,fileLength);
   if(plan.dead<=0.5*plan.length&&plan.length<=zip.LIMITS.file)mode='append';
  }
  // A version 1 file is replaced by its conversion: the original goes into version history first (section 6).
  if(mode==='compact'&&exists&&!isV2)await hooks.beforeConvert?.(target);
  if(mode==='append')await doAppend({folder,target,state,archive,plan,changed,current,removed,hooks:{after},now});
  else{await doCompact({folder,target,state,folderEntries,changed,current,live,archive,removedNames,hooks:{after},now,exists});archive=null;}
  const stamp=await working.takeStamp(target),refreshed=await scanFolder(folder);
  const next={...working.readState(folder),source:stamp,packed:now().toISOString()};delete next.packing;
  await working.writeState(folder,next);
  await rememberAll(folder,refreshed,current,changed);await cleanup(tempRoot);
  return {mode,changed:[...changed.keys()],removed,stamp};
 }finally{if(archive)await archive.close().catch(()=>{});}
}
const firstAtZero=archive=>archive.entries.length===0||Math.min(...archive.entries.map(entry=>entry.offset))===0;
async function cleanup(dir){await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{});}
async function truncateTo(file,length){const handle=await fsp.open(file,'r+');try{await handle.truncate(length);await handle.sync();}finally{await handle.close();}}
// What an append would produce: the new entries after the old end, then the directory and EOCD.
function planAppend(archive,changed,current,removed,fileLength){
 const encoded=[],directory=[];let offset=fileLength;
 for(const [name,value] of changed){const entry=zip.encodeEntry(name,value.data);entry.offset=offset;offset+=entry.length;encoded.push(entry);directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});}
 for(const [name,value] of current)if(value.unchanged){const entry=value.entry;directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});}
 const dir=zip.encodeDirectory(directory),length=offset+dir.size+22;
 const dead=length-zip.liveBytes(directory)-dir.size-22;
 return {encoded,directory,dir,dataEnd:offset,length,dead,count:directory.length};
}
async function doAppend({folder,target,state,archive,plan,changed,hooks,now}){
 const from=archive.validEnd;
 if(plan.count>zip.LIMITS.entries)throw Error('The document has too many entries.');
 // 4. Record that an append is in progress, durably, before the file is touched.
 await working.writeState(folder,{...state,packing:{from}});
 let handle;
 try{
  handle=await fsp.open(target,'r+');await hooks.after('packing');
  // 5. New and changed entries, starting right after the old EOCD.
  let at=from;
  for(const entry of plan.encoded)for(const part of entry.parts){await writeAll(handle,part,at);at+=part.length;}
  await hooks.after('entries-written');
  // 6. Entry data reaches the disk before any directory refers to it.
  await handle.sync();await hooks.after('entries-synced');
  // 7. The new central directory and a 22-byte EOCD with no comment.
  const directoryOffset=at;
  for(const part of plan.dir.parts){await writeAll(handle,part,at);at+=part.length;}
  await writeAll(handle,zip.encodeEocd(plan.count,plan.dir.size,directoryOffset),at);at+=22;
  await hooks.after('directory-written');
  // 8.
  await handle.sync();await hooks.after('directory-synced');
 }finally{await handle?.close().catch(()=>{});}
}
async function writeAll(handle,buffer,position){let done=0;while(done<buffer.length){const {bytesWritten}=await handle.write(buffer,done,buffer.length-done,position+done);if(!bytesWritten)throw Error('The archive write stopped.');done+=bytesWritten;}}
// A complete single-generation archive in a temporary file beside the target, flushed, then renamed over it.
async function doCompact({folder,target,state,folderEntries,changed,current,archive,removedNames,hooks}){
 const retained=[...current].filter(([name,value])=>!folderEntries.has(name)&&value.unchanged&&value.entry&&archive).map(([name])=>name);
 const names=[...new Set([...folderEntries.keys(),...retained])].map(name=>({name})).sort(zip.byRank).map(item=>item.name);
 if(names.length>zip.LIMITS.entries)throw Error('The document has too many entries.');
 if(!names.includes('document.md')||!names.includes('manifest.json'))throw Error('The working copy is incomplete.');
 await fsp.mkdir(path.dirname(target),{recursive:true});
 const temp=path.join(path.dirname(target),'.'+path.basename(target)+'.'+randomUUID().slice(0,8)+'.tmp');
 let handle,total=0;
 try{
  handle=await fsp.open(temp,'wx');let at=0;const directory=[];
  for(const name of names){
   const value=changed.get(name),data=value?value.data:folderEntries.has(name)?await fsp.readFile(folderEntries.get(name).file):await zip.readEntry(archive,current.get(name).entry);
   if(!value&&folderEntries.has(name)){const crcCheck=zip.crc32(data);const live=current.get(name);if(live?.entry&&live.entry.crc!==crcCheck)throw Error('The working copy changed while it was being packed.');}
   total+=data.length;if(total>zip.LIMITS.contents)throw Error('The document is too large.');
   const entry=zip.encodeEntry(name,data);entry.offset=at;
   for(const part of entry.parts){await writeAll(handle,part,at);at+=part.length;}
   directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});
  }
  const dir=zip.encodeDirectory(directory),directoryOffset=at;
  for(const part of dir.parts){await writeAll(handle,part,at);at+=part.length;}
  await writeAll(handle,zip.encodeEocd(directory.length,dir.size,directoryOffset),at);at+=22;
  if(at>zip.LIMITS.file)throw Error('The document is too large.');
  await hooks.after('compact-written');
  await handle.sync();await handle.close();handle=null;if(archive)await archive.close().catch(()=>{});
  await working.renameWithRetry(temp,target);await hooks.after('compact-renamed');
 }finally{await handle?.close().catch(()=>{});await fsp.rm(temp,{force:true}).catch(()=>{});}
}
async function rememberAll(folder,entries,current,changed=new Map()){
 const known={};
 for(const [name,item] of entries){
  const stat=await fsp.stat(item.file).catch(()=>null);if(!stat)continue;
  const value=changed.get(name),previous=current.get(name);
  const crc=value?value.crc:previous?.entry?.crc??previous?.crc;
  if(crc===undefined)continue;
  known[name]={size:value?value.size:stat.size,mtimeMs:Math.floor(stat.mtimeMs),crc};
 }
 await writeIndex(folder,known);
}
// Dead space and live bytes of an existing archive file (for tests and the Compact command).
async function deadSpace(file){
 const archive=await zip.openArchive(file);
 try{const stat=await fsp.stat(file);return {length:stat.size,dead:stat.size-zip.liveBytes(archive.entries)-archive.cdSize-22,scanned:archive.scanned};}finally{await archive.close();}
}
module.exports={pack,unpack,materialize,readFromArchive,EAGER,scanFolder,deadSpace,PackConflict,INDEX_NAME,SNAPSHOT_DIR,readIndex,writeIndex};
