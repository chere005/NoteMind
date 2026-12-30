'use strict';
// Reading and writing a version 2 .nm as a document in NoteMind's in-memory shape ({text, meta, assets}), through a working
// folder (docs/NM-FORMAT-v2.md sections 6 and 7). Version 1 files are read by the older codec and converted by write().
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs'),pack=require('./nm-pack.cjs'),compat=require('./nm-compat.cjs'),replacing=require('./replace-file.cjs'),sdb=require('./strokes-db.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
// 'v2' | 'v1' | null (not an archive, or not there). One that cannot be read now throws.
async function kind(file){
 let archive;try{archive=await zip.openArchiveCached(file,{patience:working.WAIT});}catch(error){if(error.syscall&&!replacing.absent(error,file))throw error;return null;}
 if(archive.profile==='project'){await archive.close();return null;}
 try{const entry=archive.byName.get('manifest.json');if(!entry)return 'v1';const manifest=JSON.parse((await zip.readEntry(archive,entry)).toString('utf8'));return manifest.version===2?'v2':'v1';}catch(error){if(error.syscall)throw error;return 'v1';}finally{await archive.close();}
}
const {partFile}=require('./short-names.cjs');
const bytesOf=value=>typeof value==='string'?Buffer.from(value,'base64'):value instanceof Uint8Array?Buffer.from(value.buffer,value.byteOffset,value.byteLength):null;
// Asset values in the document model: base64, bytes, or a raw descriptor ({rawAssetToken,bytes}) whose bytes the archive codec
// holds outside the model (archive-codec readRawAsset). Every writer reads them through these, a descriptor in bounded pieces.
const CHUNK=512*1024;
const isRaw=value=>!!value&&typeof value==='object'&&typeof value.rawAssetToken==='string'&&!ArrayBuffer.isView(value);
const defaultReadRaw=(descriptor,range)=>require('./archive-codec.cjs').readRawAsset(descriptor,range);
async function valueBytes(value,{readRaw=defaultReadRaw}={}){
 if(!isRaw(value))return bytesOf(value);
 const parts=[];for(let offset=0;offset<value.bytes;){const piece=await readRaw(value,{offset,length:Math.min(CHUNK,value.bytes-offset)});if(!piece?.byteLength)throw Error('The attachment ended early.');parts.push(Buffer.from(piece.buffer,piece.byteOffset,piece.byteLength));offset+=piece.byteLength;}
 return Buffer.concat(parts);
}
async function streamRaw(target,value,{readRaw=defaultReadRaw}={}){
 await fsp.mkdir(path.dirname(target),{recursive:true});
 const temp=partFile(target),handle=await fsp.open(temp,'w');let written=0;
 try{
  for(let offset=0;offset<value.bytes;){const piece=await readRaw(value,{offset,length:Math.min(CHUNK,value.bytes-offset)});if(!piece?.byteLength)throw Error('The attachment ended early.');await handle.write(piece,0,piece.byteLength,written);written+=piece.byteLength;offset+=piece.byteLength;}
  if(written!==value.bytes)throw Error('The attachment changed while it was being saved.');
  await handle.sync();await handle.close();await working.renameWithRetry(temp,target);
 }catch(error){await handle.close().catch(()=>{});await fsp.rm(temp,{force:true}).catch(()=>{});throw error;}
}
// The ink sidecars and PDF ink pages planEncode reads synchronously, read first (they may be raw descriptors).
async function readSidecars(doc,{readRaw,unchanged=()=>false}={}){
 const assets=doc.assets||{},names=new Set(Object.keys(assets).filter(name=>name.endsWith('.json'))),found=new Map();
 for(const info of Object.values(doc.meta?.attachments||{}))for(const page of Object.values(info?.reference?.pages||{}))if(page&&typeof page.asset==='string')names.add(page.asset);
 for(const name of names)if(assets[name]!==undefined&&!unchanged(name)){const bytes=await valueBytes(assets[name],{readRaw});if(bytes)found.set(name,bytes);}
 return found;
}
// A working folder for (id, file) that this writer may fill from scratch. A leftover folder for the same file that is not clean
// (unsaved changes, a crashed save's `packing` marker, a dead process's lock, or content without a readable state) is moved aside
// the way an opening session does, so recovery still offers it; it is never overwritten or deleted here.
async function claimFolder(workRoot,id,file){
 const {folder,fresh}=working.allocateFolder(workRoot,id,file);
 if(fresh)return folder;
 const owner=working.lockOwner(folder);if(owner&&(owner.live||owner.self))return folder;   // acquireLock refuses
 const state=working.readState(folder),dirty=!state||owner||working.later(state.changed,state.packed)||!!state.packing;
 if(!dirty){if(!await working.removeFolder(folder))await working.setAside(folder);await fsp.mkdir(folder,{recursive:true});return folder;}
 await working.setAside(folder);await fsp.mkdir(folder,{recursive:true});return folder;
}
// Section 6: before a version 1 file is replaced by its conversion its exact bytes are copied to <userData>/originals, flushed
// and verified. The conversion does not happen if that copy cannot be made.
async function backupOriginal(file,{root=defaultBackupRoot()}={}){
 const bytes=await fsp.readFile(file),digest=sha(bytes),stamp=new Date().toISOString().replace(/[:.]/g,'-');
 const name=path.basename(file).replace(/[^\w .()-]/g,'_').slice(0,120)+'.'+stamp+'.'+digest.slice(0,12)+'.original';
 const target=path.join(root,name),temp=target+'.tmp';
 try{
  await fsp.mkdir(root,{recursive:true});const handle=await fsp.open(temp,'wx');try{let at=0;while(at<bytes.length){const {bytesWritten}=await handle.write(bytes,at,bytes.length-at,at);if(!bytesWritten)throw Error('The backup write stopped.');at+=bytesWritten;}await handle.sync();}finally{await handle.close();}
  if(sha(await fsp.readFile(temp))!==digest)throw Error('The backup does not match the original.');
  await working.renameWithRetry(temp,target);await require('../main/fs-durability.cjs').syncDirectory(root).catch(()=>{});
 }catch(error){await fsp.rm(temp,{force:true}).catch(()=>{});throw Object.assign(Error('The original file could not be backed up before conversion, so it was not converted: '+error.message),{cause:error});}
 require('./lazy-assets.cjs').rememberOriginal(file,target);
 return target;
}
// File -> memory. assets:'lazy' (default) reads only manifest, document.md and what drawings need (their databases, read-only and
// straight from the archive, never unpacked): pictures and attachments are listed in `lazy` ({memory name: {entry, bytes}}) and
// read on demand (readAsset / streamAsset), ink sidecars are in `sidecars` (Map name -> Buffer). assets:'inline' also returns
// every picture and attachment as base64 in `assets` (what version 1 readers and tests expect).
async function read(file,{directory=require('node:os').tmpdir(),assets:mode='lazy',archive:given,documentText,manifest:held,prefix=''}={}){
 const opened=given?null:await zip.openArchive(file,{legacy:false}),archive=prefix&&!given?zip.prefixView(opened,prefix):given||opened;
 try{
  const manifest=JSON.parse((await zip.readEntry(archive,archive.byName.get('manifest.json'))).toString('utf8'));
  if(manifest.version!==2)throw Error('This is not a version 2 NoteMind file.');
  const text=typeof documentText==='string'?documentText:(await zip.readEntry(archive,archive.byName.get('document.md'))).toString('utf8');
  const entryNames=archive.entries.map(entry=>entry.name).filter(name=>name.startsWith('img/')||name.startsWith('assets/'));
  const load=name=>{const entry=archive.byName.get(name);return entry?zip.readEntrySync(file,entry):null;};
  const result=compat.readV2({text,entryNames,getDatabase:id=>load(compat.strokeEntryName(id)),readEntry:load,directory,unplaced:(held||manifest).unplaced,inkIds:archive.entries.map(entry=>compat.strokeEntryId(entry.name)).filter(Boolean)});
  const orphans=archive.entries.map(entry=>entry.name).filter(name=>name.startsWith('strokes/'));
  const base={id:manifest.id,created:manifest.created,text:result.text,meta:result.meta,problems:result.problems,orphans,stored:result.stored,dangling:result.dangling,loose:result.loose};
  if(mode==='lazy'){
   const lazy={};for(const [from,to] of result.names)if(!result.loose.has(to))lazy[to]={entry:from,bytes:archive.byName.get(from).size};
   return {...base,assets:{},lazy,sidecars:result.sidecars,names:result.names};
  }
  const assets={};
  for(const [from,to] of result.names)assets[to]=(await zip.readEntry(archive,archive.byName.get(from))).toString('base64');
  for(const [name,data] of result.sidecars)assets[name]=data.toString('base64');
  return {...base,assets};
 }finally{if(opened)await opened.close();}
}
// The strokes of a drawing that this version cannot show go along as they are, with the picture under them: `inkSource.find(id)` looks for
// them in the documents that are open (nm-open-files.cjs) and gives {data, pictures: [[entry name, bytes]]} or null. A drawing that named no
// strokes in the first place (`dangling`) loses nothing. Anything else stops the save: it says what would be left out.
const inkSource={find:async()=>null,dangling:()=>false};
const inkLost=({key,pdf},title)=>Object.assign(Error((pdf?'The ink on "':'The drawing "')+(title||key.split('/').pop())+'" could not be read, so it would be left out. Nothing was saved. Open the note it comes from and try again, or remove it from this note.'),{code:'INK_UNREAD'});
async function carryInk(doc,unread,{has=async()=>false,find=id=>inkSource.find(id),dangling=id=>inkSource.dangling(id)}={}){
 const carried=new Map(),problems=[];
 for(const item of unread){
  const name=compat.strokeEntryName(item.id);if(carried.has(name)||await has(item.id))continue;
  const found=await find(item.id);
  if(found){carried.set(name,found.data);for(const [picture,bytes] of found.pictures)carried.set(picture,bytes);}
  else if(item.present&&!dangling(item.id))throw inkLost(item,doc.meta?.attachments?.[item.key]?.title);
  else problems.push('The ink of '+item.key+' is in no file that is open.');
 }
 return {carried,problems};
}
// One picture or attachment: the whole entry, or a byte range of it (a stored entry is read by offset).
async function readAsset(file,entryName,{archive:given,prefix=''}={}){
 const archive=given||await zip.openArchive(file,{legacy:false});
 try{const entry=archive.byName.get(prefix+entryName);return entry?await zip.readEntry(archive,entry):null;}finally{if(!given)await archive.close();}
}
// The text of a .nm or .wm (version 1 or 2) for folder search: only document.md is read, through the authoritative directory
// (section 2.7), so pictures, attachments and stroke databases are neither read nor inflated. An archive the version 2 reader
// rejects falls back to the version 1 codec's whole-archive read, so every file search found before is still found. null: no text.
async function documentText(file){
 let archive;
 try{archive=await zip.openArchive(file,{legacy:true,profile:'nm'});}
 catch{return require('./zip.cjs').unpack(await fsp.readFile(file))['document.md']?.toString('utf8')??null;}
 try{const entry=archive.byName.get('document.md');return entry?(await zip.readEntry(archive,entry)).toString('utf8'):null;}finally{await archive.close();}
}
async function readAssetRange(file,entryName,offset,length,{prefix=''}={}){
 const archive=await zip.openArchiveCached(file,{legacy:false});
 try{
  const entry=archive.byName.get(prefix+entryName);if(!entry||!(entry.name.slice(prefix.length).startsWith('img/')||entry.name.slice(prefix.length).startsWith('assets/')))return null;
  offset=Math.max(0,Math.min(offset,entry.size));length=Math.max(0,Math.min(length,entry.size-offset));
  if(entry.method===0){await zip.locate(archive,entry);return length?await archive.source.read(entry.dataStart+offset,length):Buffer.alloc(0);}
  const parts=[];let at=0;
  for await(const piece of zip.streamEntry(archive,entry)){const end=at+piece.length;if(end>offset&&at<offset+length)parts.push(piece.subarray(Math.max(0,offset-at),Math.min(piece.length,offset+length-at)));at=end;if(at>=offset+length)break;}
  return Buffer.concat(parts);
 }finally{await archive.close();}
}
// Memory -> file. Builds the working folder content, then packs (append or compaction). `workRoot` holds <manifest id>/ folders.
async function write(doc,file,{workRoot=defaultWorkRoot(),directory=require('node:os').tmpdir(),hooks={},overwrite=false,readRaw=defaultReadRaw,backupRoot=defaultBackupRoot(),expected=null}={}){
 const sidecars=await readSidecars(doc,{readRaw}),origins=new Map();
 for(const id of new Set(compat.inkNames(doc)))origins.set(id,await inkSource.find(id,{like:holder=>holder.manifest.id===doc.id?1:0}));
 const plan=compat.planEncode(doc,{readSidecar:name=>sidecars.get(name)||null,directory,origin:id=>origins.get(id)||null});
 const {carried,problems}=await carryInk(doc,plan.unread);
 const id=String(doc.id||randomUUID()),created=doc.created||new Date().toISOString();
 const folder=await claimFolder(workRoot,id,file);
 const lock=working.acquireLock(folder);
 const given=hooks;hooks={...given,beforeConvert:async target=>{await backupOriginal(target,{root:backupRoot});await given.beforeConvert?.(target);}};
 if(!lock.acquired)throw Error('This document is being saved by another window.');
 try{
  await fsp.rm(path.join(folder,'strokes'),{recursive:true,force:true});await fsp.rm(path.join(folder,'img'),{recursive:true,force:true});await fsp.rm(path.join(folder,'assets'),{recursive:true,force:true});
  const put=async(name,data)=>{const target=path.join(folder,...name.split('/'));await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.writeFile(target,data);};
  await put('manifest.json',JSON.stringify({format:'notemind',version:2,id,created,...(plan.unplaced?{unplaced:plan.unplaced}:{})}));
  await put('document.md',plan.text);
  for(const [from,to] of plan.names){const value=doc.assets[from];if(isRaw(value)){await streamRaw(path.join(folder,...to.split('/')),value,{readRaw});continue;}const data=bytesOf(value);if(!data)throw Error('Asset '+from+' is not available.');await put(to,data);}
  for(const [name,data] of plan.backdrops)await put(name,data);
  for(const [inkId,data] of plan.databases)await put(compat.strokeEntryName(inkId),data);
  for(const [name,data] of carried)await put(name,data);
  let state=working.readState(folder);
  const exists=fs.existsSync(file);
  if(!state){state=working.newState({id,source:{path:file,size:null,mtimeMs:null,directory:null}});}
  state={...state,removed:[]};delete state.packing;
  if(exists&&!overwrite){try{state={...state,source:await working.takeStamp(file)};}catch(error){if(error.syscall)throw error;state={...state,source:{path:file,size:null,mtimeMs:null,directory:null}};}}
  // `expected`: the revision the caller judged. The file may have changed since.
  if(expected&&(!state.source.directory||require('./nm-revision.cjs').revisionOfStamp(state.source)!==expected))throw new pack.PackConflict('The file changed while it was being saved. Your draft is safe. Reopen it or use Save As to keep both.',{reason:'changed'});
  await working.writeState(folder,{...state,changed:new Date().toISOString()});
  // Everything not in the document is removed from the file as well.
  let removedNames=new Set();
  try{const archive=await zip.openArchive(file);try{for(const entry of archive.entries)removedNames.add(entry.name);}finally{await archive.close();}}catch(error){if(error.syscall&&!replacing.absent(error,file))throw error;}
  const result=await pack.pack({folder,target:file,removedNames,overwrite:overwrite||(exists&&!state.source.directory),hooks});
  await working.removeFolder(folder);   // a clean close deletes the working folder
  return {...result,problems:[...plan.problems,...problems]};
 }finally{working.releaseLock(folder,lock.record);}
}
// Duplicate: the live entries of a version 2 file as one new generation under a new identity (section 2.3), as bytes.
async function duplicateBytes(file,{id=randomUUID(),created=new Date().toISOString()}={}){
 const archive=await zip.openArchive(file,{legacy:false});
 try{
  const manifest=JSON.parse((await zip.readEntry(archive,archive.byName.get('manifest.json'))).toString('utf8'));if(manifest.version!==2)throw Error('This is not a version 2 NoteMind file.');
  const parts=[],directory=[];let at=0;
  for(const name of archive.entries.map(entry=>({name:entry.name})).sort(zip.byRank).map(item=>item.name)){
   const data=name==='manifest.json'?Buffer.from(JSON.stringify({...manifest,id,created})):await zip.readEntry(archive,archive.byName.get(name)),entry=zip.encodeEntry(name,data);
   entry.offset=at;parts.push(...entry.parts);at+=entry.length;directory.push({name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:entry.offset});
  }
  const dir=zip.encodeDirectory(directory);parts.push(...dir.parts,zip.encodeEocd(directory.length,dir.size,at));
  return Buffer.concat(parts);
 }finally{await archive.close();}
}
// Compact command: rewrite a version 2 file as one generation without dead space (section 2.7). Returns the sizes before and after.
async function compact(file,{workRoot=defaultWorkRoot()}={}){
 if(await kind(file)!=='v2')throw Error('Only a version 2 NoteMind file can be compacted.');
 const before=fs.statSync(file).size;
 const archive=await zip.openArchive(file,{legacy:false});let id;try{id=JSON.parse((await zip.readEntry(archive,archive.byName.get('manifest.json'))).toString('utf8')).id;}finally{await archive.close();}
 const folder=await claimFolder(workRoot,id,file),lock=working.acquireLock(folder);
 if(!lock.acquired)throw Error('This document is open; close it first.');
 try{
  const {directory}=await pack.unpack(file,folder),source=await working.takeStamp(file);if(source.directory!==directory)throw working.movedOn();
  await working.writeState(folder,{...working.newState({id,source}),changed:new Date().toISOString()});
  await pack.pack({folder,target:file,forceCompact:true});
 }finally{working.releaseLock(folder,lock.record);await working.removeFolder(folder);}
 return {before,after:fs.statSync(file).size};
}
// Of a project, nothing is in the folder but files another program had open when NoteMind closed (nm-working.cjs removeFolder), and the
// project, changed since, still has those as they were: what that program saved goes into the project as it is now. Its stamp, or null.
async function heldFilesOnly(folder,state,target){
 if(state?.profile!=='project'||state.packing||!working.later(state.changed,state.packed))return null;
 const held=new Set(Object.keys(working.readOpenFiles(folder)).map(ref=>'files/'+ref)),names=[...(await pack.scanFolder(folder,'project')).keys()],known=state.source.entries||{};
 if(!names.length||!names.every(name=>held.has(name)&&known[name]))return null;
 const stamp=await working.takeStamp(target).catch(()=>null);
 return stamp&&names.every(name=>String(stamp.entries[name])===String(known[name]))?stamp:null;
}
// Section 7.4: every working folder left behind (a crash, or a close that could not finish), classified. Folders whose lock is held
// by a live process are skipped, and so is all but `only` when it is given. status: clean | newer (the file is as this copy last saw it; pack it) | both (the file changed
// as well; the user chooses) | orphan (the file is gone) | unreadable.
async function scan(workRoot=defaultWorkRoot(),{alive,only=null}={}){
 const found=[];
 for(const item of working.listWorking(workRoot)){
  if(only&&item.folder!==only)continue;
  const owner=working.lockOwner(item.folder,alive?{alive}:{});
  if(owner&&(owner.live||owner.self))continue;
  let state=item.state;
  // A project's files that were open in another application: their edits are folded back in and count as unsaved changes.
  if(state?.profile==='project'&&(await working.foldOpenFiles(item.folder)).length){state={...state,changed:new Date().toISOString()};try{await working.writeState(item.folder,state);}catch{}}
  const target=state?.source?.path,exists=!!target&&fs.existsSync(target);
  let matches=false;if(state&&exists&&state.source.size!==null)try{matches=await working.matchesStamp(target,state.source,{packing:state.packing});}catch{continue;}   // it cannot be read now: nobody is asked about it
  const seen=target?replacing.look(target):null,stamp=exists?await heldFilesOnly(item.folder,state,target):null;
  if(stamp){state={...state,source:stamp,removed:[]};matches=true;try{await working.writeState(item.folder,state);}catch{}}
  found.push({folder:item.folder,state,target,status:working.classify({state,matches,exists}),seen,held:!!stamp});
 }
 return found.sort((a,b)=>a.held-b.held);   // what else was not saved into that project goes first: it fits only the file as it was
}
// Settle one scanned folder: 'pack' writes the unsaved changes into the file (overwriting a changed file when status is both), 'discard' deletes the folder.
async function settle(entry,action,{hooks={}}={}){
 if(action==='discard'||entry.status==='clean'){
  const owner=working.lockOwner(entry.folder);if(owner?.live&&!owner.self)throw Error('This document is open.');   // another window took it over while this one asked
  await working.removeFolder(entry.folder);return {action:'discard'};}
 if(action!=='pack'||entry.status==='unreadable')throw Error('Choose Pack or Discard.');
 const lock=working.acquireLock(entry.folder);if(!lock.acquired)throw Error('This document is open.');
 try{
  if(entry.state?.profile==='project')await working.foldOpenFiles(entry.folder);
  const stamp=entry.held?await heldFilesOnly(entry.folder,entry.state,entry.target):null;if(stamp)await working.writeState(entry.folder,{...entry.state,source:stamp,removed:[]});
  await pack.pack({folder:entry.folder,target:entry.target,removedNames:new Set(entry.state?.removed||[]),overwrite:entry.status!=='newer',seen:entry.seen,hooks});
 }finally{working.releaseLock(entry.folder,lock.record);}
 await working.removeFolder(entry.folder);return {action:'pack'};
}
// <userData>/open (NOTEMIND_DATA overrides userData), or a temporary folder where Electron is not available.
function userDataFolder(name){
 if(process.env.NOTEMIND_DATA)return path.join(process.env.NOTEMIND_DATA,name);
 try{const {app}=require('electron');if(app&&typeof app.getPath==='function')return path.join(app.getPath('userData'),name);}catch{}
 return path.join(require('node:os').tmpdir(),'notemind-'+name);
}
const defaultWorkRoot=()=>userDataFolder('open'),defaultBackupRoot=()=>userDataFolder('originals'),defaultReplacedRoot=()=>userDataFolder('replaced');
// The id inside a .nm or a project.
async function documentId(file){
 if(/\.nmpr$/i.test(file)){const {archive,project}=await require('./nm-project.cjs').readContainer(file);await archive.close();return project.id;}
 const archive=await zip.openArchive(file,{legacy:false});try{return JSON.parse((await zip.readEntry(archive,archive.byName.get('manifest.json'))).toString('utf8')).id;}finally{await archive.close();}
}
module.exports={inkSource,carryInk,documentId,duplicateBytes,kind,read,documentText,readAsset,readAssetRange,write,compact,scan,settle,sha,defaultReplacedRoot,defaultWorkRoot,defaultBackupRoot,backupOriginal,claimFolder,isRaw,valueBytes,streamRaw,readSidecars,defaultReadRaw};
