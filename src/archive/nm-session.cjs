'use strict';
const DESCRIBE_AT_ONCE=32;
// Open .nm documents as working copies held for a whole editing session (docs/NM-FORMAT-v2.md section 7).
//
// Opening unpacks only manifest.json and document.md into <userData>/open/<id>/, takes the folder's lock and keeps it until the
// document is closed. Edits are written into the folder; stroke databases appear in it only when a drawing's strokes change,
// and pictures and attachments are read from the .nm by offset (never unpacked to be shown). The folder is packed back (an
// append of the entries whose content changed) 30 s after the last change, every `packMinutes` while there are unpacked
// changes, on explicit Save, on closing the document and on quit. A document that was only viewed is never packed. A clean
// close deletes the folder; a close or quit that cannot finish keeps it for recovery (section 7.4).
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,nodeFsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const seal=require('./nm-seal.cjs'),inkIds=require('./nm-ink.cjs'),zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs'),pack=require('./nm-pack.cjs'),compat=require('./nm-compat.cjs'),nmdoc=require('./nm-document.cjs'),nmrevision=require('./nm-revision.cjs');
const DEBOUNCE_MS=30*1000,QUIT_DEADLINE_MS=20*1000,CHUNK=512*1024;
const keyOf=file=>{const resolved=path.resolve(file);return process.platform==='win32'||process.platform==='darwin'?resolved.toLowerCase():resolved;};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const lazyAssets=require('./lazy-assets.cjs');
const isRaw=value=>!!value&&typeof value==='object'&&typeof value.rawAssetToken==='string'&&!ArrayBuffer.isView(value);
// What identifies a value in the document model without reading it: a raw descriptor by its token, a string by its digest.
const fingerprint=value=>value?.unloaded?value.unloaded:isRaw(value)?'raw:'+value.rawAssetToken:lazyAssets.isLazy(value)?'lazy:'+value.key:typeof value==='string'?'b64:'+sha(value):ArrayBuffer.isView(value)?'bin:'+sha(Buffer.from(value.buffer,value.byteOffset,value.byteLength)):'none:'+randomUUID();
const later=working.later,BACKDROP=/^img\/backdrop-[0-9a-f]{16}\./;
const unlinkQuiet=file=>fsp.rm(file,{force:true}).catch(()=>{});
const defaultReadRaw=(descriptor,{offset,length})=>require('./archive-codec.cjs').readRawAsset(descriptor,{offset,length});
const copyOwned=async(source,target)=>{await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.copyFile(source,target);};

// ---------- a working copy that is exported as a document of its own (keep both, save-as after a conflict, orphans) ----------
// The folder's entries plus every other live entry of the source .nm (when it still exists), under a new identity.
async function exportWorkingCopy(options){
 const {folder,state}=options,run=state?.profile==='project'?exportProjectWorkingCopy:exportNoteWorkingCopy;
 // The password can be forgotten while a dialog waits or this runs (protect.cjs lock): what is read then is encrypted, and no copy of the text.
 const readable=()=>{if(fs.existsSync(path.join(folder,working.STATE_NAME))&&!working.readState(folder))throw Error('The password of "'+path.basename(state?.source?.path||folder)+'" is needed again. Open the file to go on.');};
 readable();
 const file=await run(options);
 try{readable();}catch(error){await fsp.rm(file,{force:true}).catch(()=>{});throw error;}
 return file;
}
async function exportNoteWorkingCopy({folder,state,target,removed=[]}){
 const temp=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-export-'));
 if(state?.source?.path){seal.coverLike(temp,state.source.path);}
 try{
  const id=randomUUID(),copy=async name=>{const from=path.join(folder,...name.split('/'));if(fs.existsSync(from))await copyOwned(from,path.join(temp,...name.split('/')));};
  const walk=async relative=>{let items=[];try{items=await fsp.readdir(path.join(folder,relative),{withFileTypes:true});}catch{return;}for(const item of items){const name=relative?relative+'/'+item.name:item.name;if(item.isDirectory()){if(['img','assets','strokes'].includes(name.split('/')[0]))await walk(name);}else if(item.isFile()&&zip.nameAllowed(name))await copy(name);}};
  await walk('');
  let manifest={format:'notemind',version:2,created:new Date().toISOString()};
  try{manifest={...manifest,...JSON.parse(fs.readFileSync(path.join(folder,'manifest.json'),'utf8'))};}catch{}
  manifest.id=id;await fsp.writeFile(path.join(temp,'manifest.json'),JSON.stringify(manifest));
  if(!fs.existsSync(path.join(temp,'document.md')))await fsp.writeFile(path.join(temp,'document.md'),'');
  // Every entry of the generation this copy last saw, from that generation or an unchanged copy in the file as it is now; refused
  // (nothing written) when the file changed and no longer holds one. A file that is gone altogether has nothing left to keep.
  const source=state?.source?.path;
  if(source)await pack.keepKnownEntries({folder:temp,target:source,state,removedNames:new Set(removed),sourceGone:true});
  let file=target;
  for(let n=2;fs.existsSync(file);n++){const ext=path.extname(target);file=target.slice(0,target.length-ext.length)+' '+n+ext;}
  if(!seal.coverLike(file,temp))seal.uncover(file);
  await working.writeState(temp,{...working.newState({id,source:{path:file,size:null,mtimeMs:null,directory:null}}),changed:new Date().toISOString()});
  await fsp.mkdir(path.dirname(file),{recursive:true});
  await pack.pack({folder:temp,target:file});
  return file;
 }finally{await fsp.rm(temp,{recursive:true,force:true}).catch(()=>{});seal.uncover(temp);}
}

// The tree may be newer or older than the entries: what it names and the folder does not have is taken from the file as it is now, or leaves the tree.
async function completeTree(folder,project,source,removed){
 const nmproject=require('./nm-project.cjs'),has=name=>fs.existsSync(path.join(folder,...name.split('/'))),named=nmproject.references(project.items),notes=named.notes.filter(id=>!has('notes/'+id+'/document.md')),files=named.files.filter(ref=>!has('files/'+ref));
 if(!notes.length&&!files.length)return;
 const gone=new Set([...notes.map(id=>'n:'+id),...files.map(ref=>'f:'+ref)]);
 let archive=null;try{archive=fs.existsSync(source)?await zip.openArchive(source,{legacy:false}):null;}catch{}
 try{for(const entry of archive?.entries||[]){
  if(removed.has(entry.name))continue;
  const note=/^notes\/([^/]+)\/(.+)$/.exec(entry.name),wanted=note?notes.includes(note[1]):entry.name.startsWith('files/')&&files.includes(entry.name.slice(6));if(!wanted)continue;
  const to=path.join(folder,...entry.name.split('/'));if(!fs.existsSync(to)){await fsp.mkdir(path.dirname(to),{recursive:true});await fsp.writeFile(to,await zip.readEntry(archive,entry));}
  if(note&&note[2]==='document.md')gone.delete('n:'+note[1]);else if(!note)gone.delete('f:'+entry.name.slice(6));
 }}finally{await archive?.close();}
 const prune=items=>items.filter(item=>{const kind=nmproject.kindOf(item);if(kind==='group'){item.items=prune(item.items||[]);return true;}return kind==='note'?!gone.has('n:'+item.note):kind==='file'?!gone.has('f:'+item.file):true;});
 project.items=prune(project.items);
}

// The same for a project's working folder (section 8.2): every entry of the folder and of the generation it last saw, as a project of
// its own under a new identity.
async function exportProjectWorkingCopy({folder,state,target,removed=[]}){
 const temp=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-export-'));
 if(state?.source?.path){seal.coverLike(temp,state.source.path);}
 try{
  await working.foldOpenFiles(folder);
  const id=randomUUID(),found=await pack.scanFolder(folder,'project');
  for(const [name,item] of found)await copyOwned(item.file,path.join(temp,...name.split('/')));
  const source=state?.source?.path;
  if(source)await pack.keepKnownEntries({folder:temp,target:source,state,removedNames:new Set(removed),sourceGone:true,newest:true});
  let project;try{project=JSON.parse(fs.readFileSync(path.join(temp,'project.json'),'utf8'));}catch{project=require('./nm-project.cjs').newProject();}
  if(source)await completeTree(temp,project,source,new Set(removed));
  project.id=id;await fsp.writeFile(path.join(temp,'project.json'),JSON.stringify(project,null,2));
  let file=target;
  for(let n=2;fs.existsSync(file);n++){const ext=path.extname(target);file=target.slice(0,target.length-ext.length)+' '+n+ext;}
  if(!seal.coverLike(file,temp))seal.uncover(file);
  await working.writeState(temp,{...working.newState({id,source:{path:file,size:null,mtimeMs:null,directory:null}}),profile:'project',changed:new Date().toISOString()});
  await fsp.mkdir(path.dirname(file),{recursive:true});
  await pack.pack({folder:temp,target:file,profile:'project'});
  return file;
 }finally{await fsp.rm(temp,{recursive:true,force:true}).catch(()=>{});seal.uncover(temp);}
}

class Session{
 constructor(manager,{file,folder,lock,manifest,readOnly=false,exists}){
  Object.assign(this,{manager,file,prefix:'',key:keyOf(file),folder,lock,manifest,readOnly,exists,closed:false,closing:null,blocked:false,keepFolder:false,tail:Promise.resolve(),debounce:null,interval:null});
  this.served=new Map();this.known=new Map();this.inks=new Map();this.loaded=false;this.removed=new Set();this.dirty=new Set();this.revisions=new Set();this.issued=new Map();this.lastError=null;this.asking=null;
 }
 get state(){return working.readState(this.folder);}
 // The archive this document's entries are read from; a note of a project reads its own `notes/<id>/` part as if it were a .nm.
 // Listed from its central directory (nm-zip openArchiveCached): each entry's local header is read with the entry.
 openArchive(){return zip.openArchiveCached(this.file,{legacy:false}).then(archive=>this.prefix?zip.prefixView(archive,this.prefix,{close:true}):archive);}
 get id(){return this.manifest.id;}
 get hasUnpacked(){const state=this.state;return !!state&&(later(state.changed,state.packed)||!!state.packing);}
 // The revision of the .nm as this working copy last saw it (section 7.2 stamp), never a hash of the file.
 get revision(){const source=this.state?.source;return source&&source.size!==null?nmrevision.revisionOfStamp(source):null;}
 owns(revision){return !!revision&&this.revisions.has(revision);}
 enqueue(run){const next=this.tail.then(run,run);this.tail=next.then(()=>{},()=>{});return next;}
 noteRevision(){const revision=this.revision;if(revision)this.revisions.add(revision);return revision;}
 // ----- reading -----
 // The document in the in-memory shape {id,created,text,meta,assets}. Pictures and attachments are read from the .nm only when
 // `adopt` (or this method's own base64 fallback) asks for them; ink sidecars come from the drawings' databases read straight
 // from the archive, so nothing is materialised in the working folder.
 async document({adopt,adoptSidecar}={}){
  const text=await this.readText();
  if(!this.exists){return {id:this.manifest.id,created:this.manifest.created,text,meta:{},assets:{},problems:[],orphans:[]};}
  const archive=await this.openArchive();
  try{
   const read=await nmdoc.read(this.file,{assets:'lazy',archive,documentText:text});
   const assets={};this.served.clear();this.known.clear();this.issued.clear();this.rememberInks(read.meta);this.loaded=true;
   // Listed many at a time (on a cloud drive each picture's header is a round trip), with sizes kept between sessions.
   const lazy=Object.entries(read.lazy),values=new Array(lazy.length),sizes=require('../main/picture-sizes.cjs').shared(),now=lazyAssets.probeNow(read.text,lazy.map(([name])=>name)),later=[];
   for(let at=0;at<lazy.length;at+=DESCRIBE_AT_ONCE)await Promise.all(lazy.slice(at,at+DESCRIBE_AT_ONCE).map(async([name,{entry,bytes}],index)=>{
    const load=async()=>zip.readEntry(archive,archive.byName.get(entry));
    values[at+index]=adopt?await adopt({name,entry,bytes,read:load,describe:async()=>{const asset=await lazyAssets.describe({file:this.file,prefix:this.prefix,archive,name,entryName:entry,sizes,probe:!sizes||now.has(name)});if(!asset.width&&!now.has(name))later.push({name,entryName:entry});return asset;}}):(await load()).toString('base64');
   }));
   lazyAssets.fillSizes({file:this.file,prefix:this.prefix,entries:later,sizes,text:read.text});
   lazy.forEach(([name,{entry}],index)=>{const value=values[index];this.known.set(name,entry);assets[name]=value;this.served.set(name,fingerprint(value));if(isRaw(value))this.issued.set(value.rawAssetToken,name);});
   for(const [name,data] of read.sidecars){const value=adoptSidecar?await adoptSidecar({name,bytes:data.length,read:async()=>data}):data.toString('base64');assets[name]=value;this.served.set(name,fingerprint(value));if(isRaw(value))this.issued.set(value.rawAssetToken,name);}
   return {id:this.manifest.id,created:this.manifest.created,text:read.text,meta:read.meta,assets,problems:read.problems,orphans:read.orphans};
  }finally{await archive.close();}
 }
 async readText(){return fs.readFileSync(path.join(this.folder,'document.md'),'utf8');}
 // A drawing's stroke database from the archive into the working folder (first time its strokes are needed, section 7.1).
 async materializeInk(id){
  if(!this.exists)return null;
  const name=compat.strokeEntryName(id),target=path.join(this.folder,...name.split('/'));if(fs.existsSync(target))return target;
  const archive=await this.openArchive();
  try{const entry=archive.byName.get(name);if(!entry)return null;const data=await zip.readEntry(archive,entry);await fsp.mkdir(path.dirname(target),{recursive:true});await working.atomicWrite(target,data);return target;}finally{await archive.close();}
 }
 // A picture or attachment by byte range, straight from the .nm (a stored entry is a byte range at a known offset).
 async readAssetRange(name,offset=0,length=CHUNK){
  const entry=this.known.get(name)||(name.startsWith('img/')||name.startsWith('assets/')?name:null);
  if(!entry)return null;
  const local=path.join(this.folder,...entry.split('/'));
  if(fs.existsSync(local)){const handle=await fsp.open(local,'r');try{const {size}=await handle.stat(),count=Math.max(0,Math.min(length,size-offset)),buffer=Buffer.alloc(count);if(count)await handle.read(buffer,0,count,offset);return buffer;}finally{await handle.close();}}
  if(!this.exists)return null;
  return nmdoc.readAssetRange(this.file,entry,offset,length,{prefix:this.prefix});
 }
 // A save that comes before this session served the document (a file converted from version 1, or saved from a tab opened
 // before) still needs to know which pictures and attachments the file holds, to remove the ones the document dropped, and which
 // stroke database each drawing has, so an unchanged drawing keeps its ink id (and its strokes) instead of losing them.
 async ensureKnown(){
  if(this.loaded||!this.exists)return;
  const text=await this.readText(),read=await nmdoc.read(this.file,{assets:'lazy',documentText:text,prefix:this.prefix});
  for(const [name,{entry}] of Object.entries(read.lazy))if(!this.known.has(name))this.known.set(name,entry);
  this.rememberInks(read.meta);this.loaded=true;
 }
 rememberInks(meta,names=null){
  const back=names?new Map([...names].map(([memory,target])=>[target,memory])):null;
  for(const [key,pane] of Object.entries(meta?.graphicsPanes||{}))if(pane&&typeof pane==='object'&&inkIds.validInkId(pane.ink))this.inks.set(back?.get(key)||key,pane.ink);
 }
 // The document as planEncode should see it: a drawing whose pane lost (or never had) its ink id gets the one it has in the file.
 withInks(doc){
  const panes=doc.meta?.graphicsPanes;if(!panes||typeof panes!=='object')return doc;
  let meta=null;
  for(const [key,pane] of Object.entries(panes))if(pane&&typeof pane==='object'&&!inkIds.validInkId(pane.ink)&&this.inks.has(key)){meta ||= structuredClone(doc.meta);meta.graphicsPanes[key].ink=this.inks.get(key);}
  return meta?{...doc,meta}:doc;
 }
 // What the file holds and the window never loaded is not a removal (its note came from a recovery copy while the file could not be
 // opened): the entries it names in `unloadedAssets`, and any its text still shows, are put back as they are in the file.
 withUnloaded(doc){
  const assets=doc.assets||{},missing=[...this.known.keys()].filter(name=>!Object.hasOwn(assets,name));if(!missing.length)return doc;
  const named=new Set(doc.unloadedAssets||[]),{md}=require('../document/document-renderer.cjs'),unused=new Set(require('../shared/prune-replaced-assets.js')(md,{...doc,assets:Object.fromEntries(missing.map(name=>[name,'']))},missing).removed);
  const kept=missing.filter(name=>named.has(name)||!unused.has(name));if(!kept.length)return doc;
  for(const name of kept)if(!this.served.has(name))this.served.set(name,'entry:'+this.known.get(name));
  return {...doc,assets:{...assets,...Object.fromEntries(kept.map(name=>[name,{unloaded:this.served.get(name)}]))}};
 }
 // The pictures under these drawings (their names are only in the stroke databases), or null when a database cannot be read.
 async backdropsOf(inks,databases){
  const found=new Set(),archive=this.exists?await this.openArchive():null;
  try{
   for(const id of inks){
    const name=compat.strokeEntryName(id),local=path.join(this.folder,...name.split('/')),entry=archive?.byName.get(name),bytes=databases.get(id)||(fs.existsSync(local)?fs.readFileSync(local):entry?await zip.readEntry(archive,entry):null);
    if(!bytes)continue;
    const source=compat.openBytes(bytes,{directory:this.manager.tempDirectory});
    try{const drawing=source.handle.readDrawing({strokes:false});if(!drawing||drawing.unreadable)return null;for(const page of drawing.pages)if(page.backdrop)found.add(page.backdrop);}finally{source.close();}
   }
   return found;
  }catch{return null;}finally{await archive?.close();}
 }
 // ----- writing into the working folder -----
 async bytesOf(value,{readRaw=defaultReadRaw}={}){
  if(typeof value==='string')return Buffer.from(value,'base64');
  if(ArrayBuffer.isView(value))return Buffer.from(value.buffer,value.byteOffset,value.byteLength);
  if(isRaw(value))return nmdoc.valueBytes(value,{readRaw});
  if(lazyAssets.isLazy(value))return lazyAssets.readAll(value);
  return null;
 }
 // Large raw descriptors are streamed into the folder in bounded pieces, never held whole.
 streamTo(target,value,{readRaw=defaultReadRaw}={}){
  if(!lazyAssets.isLazy(value))return nmdoc.streamRaw(target,value,{readRaw});
  // A picture that was listed but never read: copied from the file in bounded pieces (a moved or copied picture, a Save As).
  return (async()=>{
   await fsp.mkdir(path.dirname(target),{recursive:true});
   const temp=target+'.'+randomUUID().slice(0,8)+'.part',handle=await fsp.open(temp,'w');let written=0;
   try{for await(const piece of lazyAssets.stream(value)){await handle.write(piece,0,piece.byteLength,written);written+=piece.byteLength;}
    if(written!==value.bytes)throw Error('The attachment changed while it was being saved.');
    await handle.sync();await handle.close();await working.renameWithRetry(temp,target);
   }catch(error){await handle.close().catch(()=>{});await fsp.rm(temp,{force:true}).catch(()=>{});throw error;}
  })();
 }
 // Make the folder hold `doc`. Only what differs is written; returns {changed}. `replaceAll` (Save As over an existing file)
 // removes every entry of the old file the document does not have.
 applyDocument(doc,options={}){return this.enqueue(()=>this.applyNow(doc,options));}
 async applyNow(doc,{readRaw=defaultReadRaw,replaceAll=false}={}){
  if(this.closed)throw Error('This document is closed.');
  if(this.readOnly)throw Error('This document is open in another NoteMind window.');
  if(!this.state)throw Error('The working copy is unreadable.');   // its key is gone: nothing is written in the clear
  await this.ensureKnown();doc=this.withInks(replaceAll&&!doc.unloadedAssets?doc:this.withUnloaded(doc));   // a Save As over another file replaces all of it
  const assets=doc.assets||{},folder=this.folder;
  // Ink sidecars that changed are read whole (they are the drawing); the rest never leave the model.
  const unchanged=name=>this.served.has(name)&&assets[name]!==undefined&&this.served.get(name)===fingerprint(assets[name]);
  const candidates=new Set(Object.keys(assets).filter(name=>name.endsWith('.json')));
  for(const info of Object.values(doc.meta?.attachments||{}))for(const page of Object.values(info?.reference?.pages||{}))if(page&&typeof page.asset==='string')candidates.add(page.asset);
  const sidecars=new Map();
  for(const name of candidates)if(assets[name]!==undefined&&!unchanged(name)){const bytes=await this.bytesOf(assets[name],{readRaw});if(bytes)sidecars.set(name,bytes);}
  // A changed drawing whose database is in the file is updated stroke by stroke in the working folder (section 7.1: it is unpacked
  // the first time its strokes are needed); a missing or damaged database is rebuilt whole.
  const strokeFile=id=>path.join(folder,'strokes',id+'.sqlite');
  for(const name of sidecars.keys()){if(!name.endsWith('.json'))continue;const key=name.slice(0,-5),id=this.inks.get(key)||doc.meta?.graphicsPanes?.[key]?.ink;if(inkIds.validInkId(id)&&!fs.existsSync(strokeFile(id)))await this.materializeInk(id);}
  const plan=compat.planEncode(doc,{readSidecar:name=>sidecars.get(name)||null,directory:this.manager.tempDirectory,unchanged,deltaBase:id=>fs.existsSync(strokeFile(id))?strokeFile(id):null});
  this.rememberInks(plan.meta,plan.names);
  let changed=false;
  const put=async(name,data)=>{const target=path.join(folder,...name.split('/'));await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.writeFile(target,data);this.dirty.add(name);changed=true;};
  // document.md
  const textBytes=Buffer.from(plan.text,'utf8'),documentFile=path.join(folder,'document.md');let existing=null;try{existing=fs.readFileSync(documentFile);}catch{}
  if(!existing||!existing.equals(textBytes)){await working.atomicWrite(documentFile,textBytes);this.dirty.add('document.md');changed=true;}
  // manifest.json: the identity is the document's (a copy made outside NoteMind gets a new one here, section 2.3)
  const id=String(doc.id||this.manifest.id);
  if(id!==this.manifest.id||!fs.existsSync(path.join(folder,'manifest.json'))){this.manifest={...this.manifest,id};await working.atomicWrite(path.join(folder,'manifest.json'),JSON.stringify(this.manifest));this.manager.rename(this,id);this.dirty.add('manifest.json');changed=true;}
  // pictures and attachments
  const nextKnown=new Map(),removed=new Set(this.removed);
  for(const [name,target] of plan.names){
   const value=assets[name],print=fingerprint(value),previous=this.known.get(name),was=this.served.get(name);
   if(was===print&&(previous===target||BACKDROP.test(previous)&&!plan.text.includes(target))){nextKnown.set(name,previous);continue;}   // a drawing names its backdrop as it is
   if(was===print&&previous){   // the same bytes under another name (a picture became a link or the reverse)
    const from=path.join(folder,...previous.split('/')),to=path.join(folder,...target.split('/'));
    if(fs.existsSync(from))await copyOwned(from,to);else if(this.exists){await fsp.mkdir(path.dirname(to),{recursive:true});await fsp.writeFile(to,await nmdoc.readAsset(this.file,previous,{prefix:this.prefix}));}
    this.dirty.add(target);removed.add(previous);changed=true;nextKnown.set(name,target);continue;
   }
   if(isRaw(value)||lazyAssets.isLazy(value))await this.streamTo(path.join(folder,...target.split('/')),value,{readRaw});else{const data=await this.bytesOf(value,{readRaw});if(!data)throw Error('Asset '+name+' is not available.');await put(target,data);}
   this.dirty.add(target);changed=true;if(previous&&previous!==target)removed.add(previous);
   nextKnown.set(name,target);
  }
  for(const [name,data] of plan.backdrops)await put(name,data);
  for(const [inkId,data] of plan.databases)await put(compat.strokeEntryName(inkId),data);
  for(const [inkId,{file,pane}] of plan.deltas){
   const before=fs.readFileSync(file),sealed=!!seal.coverOf(file),work=sealed?path.join(this.manager.tempDirectory,'notemind-ink-'+randomUUID()+'.sqlite'):file;
   try{
    if(sealed)await fsp.writeFile(work,before,{mode:0o600});
    if(require('./strokes-db.cjs').updateDatabase(work,pane)){const after=fs.readFileSync(work);if(!before.equals(after)){if(sealed)await fsp.writeFile(file,after);this.dirty.add(compat.strokeEntryName(inkId));changed=true;}}
    else await put(compat.strokeEntryName(inkId),compat.buildDatabase(pane,{directory:this.manager.tempDirectory}));
   }finally{if(sealed)await unlinkQuiet(work);}
  }
  // what the model no longer has
  const targets=new Set(nextKnown.values());
  for(const [name,target] of this.known)if(!nextKnown.has(name)&&!targets.has(target)){removed.add(target);changed=true;}
  const inks=[...Object.values(plan.meta.graphicsPanes||{}).map(pane=>pane?.ink),...Object.values(plan.meta.attachments||{}).map(info=>info?.inkId||info?.reference?.id)].filter(inkIds.validInkId);
  if(replaceAll&&this.exists){
   const archive=await this.openArchive();   // a project's note sees only its own entries
   // A drawing the plan leaves as it is (unchanged, or changed stroke by stroke) keeps its database: Save As over the note's own file.
   try{const keep=new Set([...targets,...plan.backdrops.keys(),...[...plan.databases.keys(),...inks].map(compat.strokeEntryName),'manifest.json','document.md']);for(const entry of archive.entries)if(!keep.has(entry.name)){removed.add(entry.name);changed=true;}}finally{await archive.close();}
  }
  for(const name of targets)removed.delete(name);
  // The picture under a drawing goes only when the drawing goes, whoever asked for it (an earlier version may have moved it to assets/).
  const pictures=[...removed].filter(name=>BACKDROP.test(name.replace(/^assets\//,'img/')));
  if(pictures.length){const used=await this.backdropsOf(inks,plan.databases);for(const name of pictures)if(!used||used.has(name.replace(/^assets\//,'img/')))removed.delete(name);}
  for(const name of removed)if(!this.removed.has(name))await unlinkQuiet(path.join(folder,...name.split('/')));   // left in the folder it would be packed again
  // remember what the document now is, so the next save writes only what differs
  for(const name of Object.keys(assets)){if(plan.names.has(name)||plan.consumed.has(name))this.served.set(name,fingerprint(assets[name]));}
  for(const name of [...this.served.keys()])if(!(name in assets))this.served.delete(name);
  this.known=nextKnown;
  if(removed.size!==this.removed.size||[...removed].some(name=>!this.removed.has(name)))changed=true;
  this.removed=removed;
  if(changed)await this.markChanged();
  return {changed,problems:plan.problems};
 }
 async markChanged(){
  const state=this.state;if(!state)throw Error('The working copy is unreadable.');
  let at=this.manager.now();if(state.packed&&!(at.getTime()>Date.parse(state.packed)))at=new Date(Date.parse(state.packed)+1);
  await working.writeState(this.folder,{...state,id:this.manifest.id,changed:at.toISOString(),removed:[...this.removed]});
  this.schedule();
 }
 // ----- timers (section 7.3) -----
 schedule(){
  const manager=this.manager;if(this.closed||this.readOnly)return;
  this.blocked=false;
  if(this.debounce)manager.clearTimer(this.debounce);
  this.debounce=manager.setTimer(()=>this.timedPack('debounce'),manager.debounceMs);this.debounce?.unref?.();
  if(!this.interval){this.interval=manager.setTimer(()=>this.timedPack('interval'),Math.max(1,manager.packMinutes())*60*1000);this.interval?.unref?.();}
 }
 clearTimers(){const manager=this.manager;if(this.debounce)manager.clearTimer(this.debounce);if(this.interval)manager.clearTimer(this.interval);this.debounce=this.interval=null;}
 timedPack(reason){
  this.clearTimers();if(this.closed||this.blocked)return Promise.resolve(null);
  return this.pack({reason}).catch(error=>{this.lastError=error;this.manager.report('pack',this,error);if(!this.closed&&!this.blocked&&error.code!=='TARGET_CHANGED')this.schedule();return null;});
 }
 // ----- packing -----
 // Pack the unpacked changes into the .nm. Skipped when nothing changed since the last pack (a document that was only viewed is
 // never rewritten). A target that changed behind this working copy's back is put to the user (section 7.3 step 1).
 pack({reason='save',interactive=true,overwrite=false}={}){return this.enqueue(()=>this.packNow({reason,interactive,overwrite}));}
 async packNow({reason,interactive,overwrite}){
  if(this.closed&&reason!=='close')return {mode:'none',skipped:true};
  if(this.readOnly)return {mode:'none',skipped:true};
  const state=this.state;if(!state)throw Error('The working copy is unreadable.');
  if(!overwrite&&!later(state.changed,state.packed)&&!state.packing)return {mode:'none',skipped:true};
  this.clearTimers();if(reason!=='close')await this.keepRemoved();
  let result;
  try{
   result=await this.manager.packImpl({folder:this.folder,target:this.file,...await this.packOptions(),overwrite,hooks:this.manager.hooks});
  }catch(error){
   if(seal.coverOf(this.folder)&&!fs.existsSync(this.file)){this.gone=true;await nodeFsp.writeFile(path.join(this.folder,working.GONE_NAME),this.file).catch(failed=>this.manager.report('gone',this,failed));}
   if(error.code!=='TARGET_CHANGED')throw this.lastError=await this.refused(error);
   this.blocked=true;this.lastError=error;
   if(!interactive||!this.manager.resolveConflict)throw error;
   const choice=await (this.asking||=Promise.resolve(this.manager.resolveConflict(this,error)).finally(()=>{this.asking=null;}));
   if(choice?.action==='overwrite'){this.blocked=false;return this.packNow({reason,interactive:false,overwrite:true});}
   if(choice?.action==='saveAs'&&choice.file){const saved=await exportWorkingCopy({folder:this.folder,state:this.state,target:choice.file,removed:[...this.removed]});await this.discardNow();return {mode:'saved-as',file:saved,discarded:true};}
   if(choice?.action==='discard'){await this.discardNow();return {mode:'discarded',discarded:true};}
   error.decidedLater=true;throw error;   // 'wait': the folder stays and nothing is written; the user already answered the dialog
  }
  this.blocked=false;this.lastError=null;await this.afterPacked();
  this.noteRevision();this.manager.packed(this,result);
  return result;
 }
 // A .nm that may not be changed, or whose folder takes no new file, is said to be read only. The working copy goes on taking changes.
 async refused(error){return this.exists&&['EPERM','EACCES','EROFS'].includes(error.code)&&(error.syscall==='open'||await working.readOnlyFile(this.file))?Object.assign(working.readOnlyError(this.file),{cause:error}):error;}
 async fileReadOnly(){return this.exists&&(this.lastError?.code==='FILE_READ_ONLY'||await working.readOnlyFile(this.file));}
 // What a pack takes out of the .nm can come back (Undo, a paste): a copy stays in the working folder until the document is closed.
 async keepRemoved(){
  const names=[...this.removed].filter(name=>/^(img|assets)\//.test(name));if(!this.exists||!names.length)return;
  let archive;
  try{
   archive=await this.openArchive();
   for(const name of names){
    const entry=archive.byName.get(name);if(!entry)continue;
    const copy=path.join(this.folder,'.kept',entry.crc+'-'+entry.size);
    if(!fs.existsSync(copy)){const data=await zip.readEntry(archive,entry);await fsp.mkdir(path.dirname(copy),{recursive:true});await fsp.writeFile(copy,data);}
    lazyAssets.rememberRemoved(entry,copy);
   }
  }catch{}finally{await archive?.close().catch(()=>{});}   // no copy is no reason not to save
 }
 // The tab stays open while this working copy takes the place of another (a rename, Save As): the copies in that one's folder come along.
 async takeKept(folder){
  if(this.readOnly)return;
  const folders=[folder];try{for(const name of fs.readdirSync(path.join(folder,'notes')))folders.push(path.join(folder,'notes',name));}catch{}   // a project's notes keep their own
  for(const from of folders){
   let names=[];try{names=fs.readdirSync(path.join(from,'.kept'));}catch{continue;}
   for(const name of names)try{
    const copy=path.join(this.folder,'.kept',name),[crc,size]=name.split('-').map(Number);
    await copyOwned(path.join(from,'.kept',name),copy);lazyAssets.rememberRemoved({crc,size},copy);
   }catch(error){this.manager.report('kept',this,error);}
  }
 }
 // The key its file has by now: what is typed next can be read with the password the file asks for, also after a crash.
 takeKey(key){return this.enqueue(async()=>{if(!this.closed&&seal.coverOf(this.folder)!==key)await rekey(this.folder,key);});}
 // The packed working folder steps aside with those copies: clean, so the next start would delete it, and still locked, so nothing takes it
 // for a leftover before. null: there is nothing to hand over, or the folder is in use.
 async stepAside(){
  const holds=folder=>{try{return fs.readdirSync(path.join(folder,'.kept')).length>0;}catch{return false;}};
  let notes=[];try{notes=fs.readdirSync(path.join(this.folder,'notes'));}catch{}
  if(!holds(this.folder)&&!notes.some(name=>holds(path.join(this.folder,'notes',name))))return null;
  return working.setAside(this.folder).catch(()=>null);
 }
 // What a pack of this working folder is told: the entries removed and the ones known to have changed.
 async packOptions(){return {removedNames:this.removed,dirty:this.dirty};}
 async afterPacked(){
  this.removed=new Set();this.dirty=new Set();this.exists=true;
  if(this.gone){this.gone=false;await nodeFsp.rm(path.join(this.folder,working.GONE_NAME),{force:true}).catch(()=>{});}
  const kept=this.state;if(kept?.removed?.length)await working.writeState(this.folder,{...kept,removed:[]});
  await this.releaseUnpacked();
 }
 // Entries that are now in the .nm leave the folder: it holds only what is being edited (section 7.1).
 async releaseUnpacked(){
  for(const dir of ['strokes','img','assets'])await fsp.rm(path.join(this.folder,dir),{recursive:true,force:true}).catch(()=>{});
  try{const index=pack.readIndex(this.folder);for(const name of Object.keys(index))if(!['manifest.json','document.md'].includes(name))delete index[name];await pack.writeIndex(this.folder,index);}catch{}
 }
 // A read-only session (another process owns the folder) never touches the folder or its lock.
 async discardNow(){this.clearTimers();lazyAssets.cancelFill(this.file,this.prefix);this.closed=true;if(!this.readOnly){working.releaseLock(this.folder,this.lock?.record);await working.removeFolder(this.folder);}this.manager.forget(this);}
 // ----- closing -----
 // Final pack, then the folder is deleted. If the pack cannot finish the error is raised and the folder is KEPT for recovery.
 // `handOver`: the document stays open and another working copy follows. The copies keepRemoved made are then in `aside`, for its
 // takeKept; the caller deletes that folder.
 close({discard=false,interactive=true,handOver=false}={}){
  if(this.closing)return this.closing;
  const run=async()=>{
   this.clearTimers();
   if(this.readOnly||discard){await this.discardNow();return {closed:true,discarded:discard};}
   try{
    if(handOver)await this.keepRemoved();
    const result=await this.packNow({reason:'close',interactive,overwrite:false});
    if(result?.discarded)return {closed:true,...result};
    this.closed=true;lazyAssets.cancelFill(this.file,this.prefix);
    if(this.keepFolder)return {closed:true,kept:true,reason:'The quit deadline passed.'};
    const aside=handOver?await this.stepAside():null;
    if(!aside){working.releaseLock(this.folder,this.lock?.record);await working.removeFolder(this.folder);}
    this.manager.forget(this);
    return {closed:true,...result,...(aside?{aside}:{})};
   }catch(error){
    this.closed=true;this.keepFolder=true;this.lastError=error;
    working.releaseLock(this.folder,this.lock?.record);this.manager.forget(this);
    throw error;
   }
  };
  this.closing=this.enqueue(run);return this.closing;
 }
}

// Encrypt a working folder, as it is, with `key`. Each file is replaced in one step and stays readable, since both keys are held; working.json goes
// last, for a folder that cannot tell its file is left alone. The copies that other programs have open (files/<id>/open) are plain and stay as they are.
async function rekey(folder,key){
 const files=(await fsp.readdir(folder,{recursive:true,withFileTypes:true})).filter(item=>item.isFile()&&item.name!==working.LOCK_NAME).map(item=>path.join(item.parentPath,item.name)),last=path.join(folder,working.STATE_NAME);
 const old=seal.coverOf(folder);seal.cover(folder,key);
 try{for(const file of [...files.filter(file=>file!==last),last])if(seal.coverOf(file))await working.atomicWrite(file,await fsp.readFile(file));}
 catch(error){if(old&&seal.isUnlocked(old))seal.cover(folder,old);throw error;}   // tried again when the file is next opened or saved
}

class NmSessions{
 constructor({workRoot=nmdoc.defaultWorkRoot(),packMinutes=()=>5,debounceMs=DEBOUNCE_MS,setTimer=setTimeout,clearTimer=clearTimeout,now=()=>new Date(),packImpl=require('./nm-pack-host.cjs').packInWorker,hooks={},resolveConflict=null,onReport=null,tempDirectory=os.tmpdir()}={}){
  Object.assign(this,{workRoot,packMinutes,debounceMs,setTimer,clearTimer,now,packImpl,hooks,resolveConflict,onReport,tempDirectory});
  this.sessions=new Map();this.opening=new Map();this.ids=new Map();
 }
 get(file){const session=this.sessions.get(keyOf(file));return session&&!session.closed?session:null;}
 list(){return [...this.sessions.values()].filter(session=>!session.closed);}
 report(kind,session,error){try{this.onReport?.({kind,file:session?.file,error});}catch{}}
 packed(session,result){this.onPacked?.(session,result);}
 forget(session){if(this.sessions.get(session.key)===session)this.sessions.delete(session.key);if(this.ids.get(session.manifest.id)?.key===session.key)this.ids.delete(session.manifest.id);}
 rename(session,id){if(this.ids.get(session.manifest.id)?.key===session.key)this.ids.delete(session.manifest.id);this.ids.set(id,{key:session.key,file:session.file});}
 // Open (or join) the working copy of `file`. A new path starts an empty document that exists only once it is first packed.
 open(file,options={}){
  const key=keyOf(file),pending=(this.opening.get(key)||Promise.resolve()).catch(()=>{}).then(()=>this.openNow(file,options));
  this.opening.set(key,pending);return pending.finally(()=>{if(this.opening.get(key)===pending)this.opening.delete(key);});
 }
 // `listing`: read for the library only (notes-ipc.cjs scan). It never closes what a window has open; its own working copy, which
 // nobody edits, is read again each time.
 async openNow(file,{fresh=false,create=false,listing=false}={}){
  file=path.resolve(file);const key=keyOf(file),existing=this.sessions.get(key);
  if(existing&&!existing.closed){
   if(listing&&!existing.listing)throw Error('This file is open.');
   if(!fresh){existing.listing=false;return await this.rekeyed(existing)||existing;}
   await existing.close({discard:true});
  }
  await require('./nm-seal.cjs').require(file);
  const exists=fs.existsSync(file);
  if(!exists&&!create)throw Object.assign(Error('The file does not exist.'),{code:'ENOENT'});
  let manifest={format:'notemind',version:2,id:randomUUID(),created:this.now().toISOString()};
  if(exists){
   const archive=await zip.openArchiveCached(file,{legacy:false});   // listed from its directory: no read per entry before the text shows
   try{const entry=archive.byName.get('manifest.json');if(!entry)throw Error('This is not a version 2 NoteMind file.');manifest=JSON.parse((await zip.readEntry(archive,entry)).toString('utf8'));if(manifest.version!==2)throw Error('This is not a version 2 NoteMind file.');}finally{await archive.close();}
  }
  // Section 2.3: a copy made outside NoteMind keeps its id; the copy known later gets a new one at its next pack.
  const first=this.ids.get(manifest.id);let renewed=false;
  if(first&&first.key!==key&&fs.existsSync(first.file)){manifest={...manifest,id:randomUUID()};renewed=true;}
  const {folder,fresh:isFresh}=working.allocateFolder(this.workRoot,manifest.id,file);
  if(!isFresh)await this.settleLeftover(folder,file);
  const lock=working.acquireLock(folder);
  if(!lock.acquired){
   // Another process owns the working copy: this one reads the file and cannot edit it.
   const session=new Session(this,{file,folder,lock:null,manifest,readOnly:true,exists});session.listing=listing;this.sessions.set(key,session);return session;
  }
  try{
   await fsp.mkdir(folder,{recursive:true});
   if(exists){await pack.unpack(file,folder);if(renewed)await working.atomicWrite(path.join(folder,'manifest.json'),JSON.stringify(manifest));}
   else{await fsp.writeFile(path.join(folder,'manifest.json'),JSON.stringify(manifest));await fsp.writeFile(path.join(folder,'document.md'),'');}
   const source=exists?await working.takeStamp(file):{path:file,size:null,mtimeMs:null,directory:null};
   await working.writeState(folder,{...working.newState({id:manifest.id,source,now:this.now()}),removed:[]});
  }catch(error){working.releaseLock(folder,lock.record);await fsp.rm(folder,{recursive:true,force:true}).catch(()=>{});throw error;}
  const session=new Session(this,{file,folder,lock,manifest,exists});session.listing=listing;
  if(renewed)session.renewed=true;
  session.noteRevision();this.sessions.set(key,session);this.ids.set(manifest.id,{key,file});
  return session;
 }
 // The file has another password than its working copy (given again after it changed elsewhere, or its first): the copy is packed and made anew with that key.
 async rekeyed(existing){
  const key=seal.coverOf(existing.file);if(existing.readOnly||!key||seal.coverOf(existing.folder)===key||await seal.sealedId(existing.file)!==key)return null;
  const state=existing.state;if(!state||state.source.size===null)return null;
  // Another program has a file of the project open in that folder, or the file has other content too, which the user is asked about: the folder stays.
  if(existing.openFiles?.size||!await working.matchesStamp(existing.file,state.source,{packing:state.packing})){await existing.takeKey(key).catch(error=>this.report('key',existing,error));return null;}
  try{await existing.pack({reason:'save',interactive:false});}catch{return null;}
  const {aside=null}=await existing.close({interactive:false,handOver:true}),next=await this.openNow(existing.file);
  if(aside){await next.takeKept(aside);await working.removeFolder(aside);}
  for(const revision of existing.revisions)next.revisions.add(revision);   // the open tabs hold these: it is still their document
  return next;
 }
 // A folder that is still there for this file when it is opened: clean ones are deleted, anything with unsaved changes is
 // moved aside (never deleted) so that recovery can still offer it.
 async settleLeftover(folder,file){
  const state=working.readState(folder),again=()=>{if(!seal.coverOf(file))seal.uncover(folder);return fsp.mkdir(folder,{recursive:true});};   // not with the key of a password that has been removed
  if(!state){const names=fs.readdirSync(folder);if(names.length){await working.setAside(folder);await again();}return;}
  const owner=working.lockOwner(folder);if(owner&&(owner.live&&!owner.self))return;   // a live owner: acquireLock decides
  const exists=fs.existsSync(file);let matches=false;if(exists&&state.source.size!==null)matches=await working.matchesStamp(file,state.source,{packing:state.packing});
  const status=working.classify({state,matches,exists});
  if(status==='clean'){if(!await working.removeFolder(folder))await working.setAside(folder);await again();return;}
  await working.setAside(folder);await again();
 }
 // Open the document in the in-memory shape; see Session.document.
 async openDocument(file,{fresh=false,listing=false,adopt,adoptSidecar}={}){
  const session=await this.open(file,{fresh,listing}),doc=await session.document({adopt,adoptSidecar});
  return {session,doc,revision:session.revision};
 }
 // Apply a document to the file's working copy; `pack` packs now (explicit Save), otherwise the timers do (autosave).
 async save(doc,file,{pack:packNow=false,readRaw,replaceAll=false,interactive=true}={}){
  const session=await this.open(file,{create:true});
  const applied=await session.applyDocument(doc,{readRaw,replaceAll});
  let packed=null;
  if(packNow)packed=await session.pack({reason:'save',interactive});
  return {session,applied,packed,revision:session.revision};
 }
 // The revision cache's view of an open file (section 7.2): the working copy's own stamp decides, never a hash of the file.
 async revisionCheck(file,expected){
  const session=this.get(file);if(!session||session.readOnly)return null;
  const state=session.state;if(!state||state.source.size===null)return null;
  let matches=false;try{matches=await working.matchesStamp(file,state.source,{packing:state.packing});}catch{return null;}
  if(!matches)return null;
  const current=session.revision;
  if(expected&&!session.owns(expected))return null;
  return {revision:current,stamp:null,changed:false};
 }
 // Quit: every session is packed and closed. A session that cannot finish in time keeps its folder and is reported.
 async closeAll({deadlineMs=QUIT_DEADLINE_MS}={}){
  const sessions=this.list(),report={closed:[],kept:[]};
  if(!sessions.length)return report;
  let timer;const expired=new Promise(resolve=>{timer=this.setTimer(()=>resolve('deadline'),deadlineMs);timer?.unref?.();});
  const finished=new Set();
  const jobs=sessions.map(session=>session.close({interactive:false}).then(result=>{finished.add(session);if(result?.kept)report.kept.push({file:session.file,folder:session.folder,error:result.reason});else report.closed.push(session.file);},error=>{finished.add(session);report.kept.push({file:session.file,folder:session.folder,error:error.message||String(error),code:error.code,failed:true});}));
  const outcome=await Promise.race([Promise.all(jobs).then(()=>'done'),expired]);
  this.clearTimer(timer);
  if(outcome==='deadline')for(const session of sessions)if(!finished.has(session)){session.keepFolder=true;session.clearTimers();report.kept.push({file:session.file,folder:session.folder,error:'Saving did not finish in time; the working copy was kept.'});}
  if(report.kept.length)this.report('quit-kept',null,Object.assign(Error('Some documents could not be saved before quitting: '+report.kept.map(item=>item.file).join(', ')),{report}));
  return report;
 }
 dispose(){for(const session of this.sessions.values())session.clearTimers();}
}
module.exports={NmSessions,Session,rekey,exportWorkingCopy,fingerprint,isRaw,keyOf,DEBOUNCE_MS,QUIT_DEADLINE_MS};
