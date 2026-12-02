// The NoteMind folder as Sync with iCloud (src/icloud-sync.cjs) sees it: every Notepad (.nm, .wm, .md, .txt, .py) in
// Documents/NoteMind and its folders, a Markdown Notepad with the files of its picture folders. A Notepad's name is its place in the
// folder ('/'-separated) and its key is that name as this computer compares names (Mac and Windows ignore case). It changes files
// the way NoteMind's iCloud Drive copy does: whole files written beside and renamed into place, under the same per-file lock saving
// takes, never over unsaved edits; a deletion that arrives goes through NoteMind's own delete (Recently Deleted, then the Recycle
// Bin / Trash).
'use strict';
const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {cleanName}=require('./icloud-sync.cjs');

const NOTE=/\.(nm|wm|md|txt|py)$/i;
/** NoteMind's own working folders inside the NoteMind folder (the same list as src/icloud-copy.cjs): never Notepads. */
const WORKING_FOLDERS=new Set(['asset sources','backups','devices','image search work','installation backups','pdf markup']);
const VISIT_LIMIT=20000,DEPTH_LIMIT=10,COMPANION_FILES=1000;
const markdownFolders=file=>{const {sidecarFolder,legacyFolder}=require('./markdown-files.cjs');return [sidecarFolder(file),legacyFolder(file)];};
const localError=(message,code)=>Object.assign(Error(message),{code});
const LINK_TEXT_BYTES=8*1024*1024;
/** Ask iCloud to bring an evicted file back to this Mac (best effort; Windows downloads on access). */
function requestDownload(file,platform){
 if(platform!=='darwin')return;
 try{const child=require('node:child_process').spawn('brctl',['download',file],{stdio:'ignore'});child.on('error',()=>{});child.unref();}catch{}
}
/** The picture folders beside a Markdown Notepad its writing links to ("Trip-1a2b.assets/x.png"), as folder names. */
function linkedFolders(text){
 const out=new Set();
 let links=[];try{links=require('./markdown-files.cjs').references(text);}catch{return [];}
 for(const url of links){
  if(typeof url!=='string'||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(url))continue;
  let decoded;try{decoded=decodeURIComponent(url.split(/[?#]/)[0]);}catch{continue;}
  const parts=decoded.replace(/^(?:\.\/)+/,'').split('/');
  if(parts.length>1&&/\.assets$/i.test(parts[0])&&!parts[0].startsWith('.')&&!/[\\:]/.test(parts[0]))out.add(parts[0]);
 }
 return [...out];
}

/**
 * `lock(file, job)` runs job under the per-file lock saving takes; `openState(file)` is 'dirty' (unsaved edits), 'clean' or null;
 * `trash(file)` deletes a Notepad the way NoteMind does (Recently Deleted, Recycle Bin / Trash); `discard(file)` moves a picture a
 * revision no longer has to the Recycle Bin / Trash (without it, the file is removed); `download(file)` asks iCloud Drive for an
 * evicted picture; `deletedItems()` lists Recently
 * Deleted ({path, deletedAt}); `readFacts(file)` gives a Notepad's {text, meta, id, kind} for the web reader's list; `onPulled(file)`
 * is told when a Notepad open without edits was rewritten (its tab reloads); `onNotify(what)` after a pass changed Notepads here.
 */
function createSyncHost({notesFolder,platform=process.platform,lock=(file,job)=>job(),openState=()=>null,trash=null,discard=null,download=requestDownload,deletedItems=async()=>[],readFacts=null,onPulled=()=>{},onNotify=()=>{},log=()=>{}}){
 if(!notesFolder)throw Error('iCloud sync needs the NoteMind folder.');
 const fold=platform==='darwin'||platform==='win32'?name=>String(name).normalize('NFC').toLowerCase():name=>String(name);
 const names=new Map();   // key → name, from the last list and every change since
 const abs=name=>path.join(notesFolder,...name.split('/'));
 const nameOf=key=>{const name=names.get(key);if(!name)throw localError('This Notepad is not in the NoteMind folder.','GONE');return name;};
 const exists=file=>fsSync.existsSync(file);
 /**
  * A Markdown Notepad's own picture folders, as names beside it: the sidecar folder (named with a hash of its file name) always;
  * the old-layout folder ("A-B.assets") only when it is not another Notepad's. Two names can share that folder ("A B.md" and
  * "A-B.md"): then it is this Notepad's only when its notemind.json names it (sourceName), and otherwise no one's here; sync never
  * removes, moves or sends it as this Notepad's (src/markdown-files.cjs and markdown-version-source.cjs read it the same way).
  */
 async function ownFolders(file){
  if(!/\.md$/i.test(file))return [];
  const [sidecar,legacy]=markdownFolders(file),dir=path.dirname(file),me=fold(path.basename(file));
  if(fold(sidecar)===fold(legacy))return [sidecar];
  let sourceName;
  try{const meta=path.join(dir,legacy,'notemind.json'),stat=await fs.stat(meta);if(stat.isFile()&&stat.size<=1024*1024){const value=JSON.parse(await fs.readFile(meta,'utf8'));if(value&&typeof value.sourceName==='string'&&value.sourceName)sourceName=value.sourceName;}}catch{}
  if(sourceName!==undefined)return fold(sourceName)===me?[sidecar,legacy]:[sidecar];
  let entries;try{entries=await fs.readdir(dir);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return [sidecar,legacy];throw error;}
  const {legacyFolder}=require('./markdown-files.cjs');
  // A sibling iCloud Drive moved off this Mac (".A-B.md.icloud") is still a Notepad here: it shares the folder all the same.
  for(const entry of entries){const sibling=/^\.(.+)\.icloud$/.exec(entry)?.[1]??entry;if(fold(sibling)!==me&&/\.md$/i.test(sibling)&&fold(legacyFolder(sibling))===fold(legacy))return [sidecar];}
  return [sidecar,legacy];
 }
 const drop=file=>discard?Promise.resolve(discard(file)).catch(error=>{if(exists(file))throw error;}):fs.rm(file,{force:true});

 /** A name this folder can hold and lists again: no hidden parts, no picture folder, not one of NoteMind's working folders. */
 function localName(name){
  const parts=cleanName(name).split('/').map(part=>part.replace(/^\.+/,'_'));
  for(let i=0;i<parts.length-1;i++)if(/\.assets$/i.test(parts[i]))parts[i]+=' folder';
  if(parts.length>1&&WORKING_FOLDERS.has(parts[0].toLowerCase()))parts[0]+=' (synced)';
  return parts.join('/');
 }
 /** This name, or "Name (2).ext" and on when another file has it here. */
 function freeName(name,except=null){
  const dot=name.lastIndexOf('.'),stem=name.slice(0,dot),ext=name.slice(dot);
  for(let n=1;n<1000;n++){
   const candidate=n>1?stem+' ('+n+')'+ext:name,key=fold(candidate);
   if(key===except||!exists(abs(candidate))&&!names.has(key))return candidate;
  }
  throw Error('No free name for '+name);
 }

 /**
  * The files of a Markdown Notepad's picture folders, as {rel (beside the Notepad), file}: the folders named for it and any other
  * picture folder beside it its writing links to (one left under an old name by a rename in Finder or Explorer). A picture iCloud
  * Drive's Optimize Storage moved off this Mac (".x.png.icloud") makes the whole Notepad unavailable until it downloads, so a
  * revision never goes up without it.
  */
 async function companionFiles(name,text=null){
  if(!/\.md$/i.test(name))return [];
  const file=abs(name),dir=path.dirname(file),out=[],evicted=[];
  if(text==null)try{const stat=await fs.stat(file);if(stat.size<=LINK_TEXT_BYTES)text=await fs.readFile(file,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  const walk=async(folder,rel,depth)=>{
   let entries;try{entries=await fs.readdir(folder,{withFileTypes:true});}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return;throw error;}
   for(const entry of entries){
    const placeholder=/^\.(.+)\.icloud$/.exec(entry.name);
    if(placeholder&&!entry.isDirectory()){if(!exists(path.join(folder,placeholder[1])))evicted.push(path.join(folder,placeholder[1]));continue;}
    if(entry.name.startsWith('.')||/\.tmp$/i.test(entry.name))continue;
    const full=path.join(folder,entry.name),inner=rel+'/'+entry.name;
    if(entry.isDirectory()){if(depth<DEPTH_LIMIT)await walk(full,inner,depth+1);}
    else if(entry.isFile()){out.push({rel:inner,file:full});if(out.length>COMPANION_FILES)throw Error(name+' has too many pictures to sync.');}
   }
  };
  const folders=new Map();
  for(const folder of [...await ownFolders(file),...(text==null?[]:linkedFolders(text))])if(!folders.has(fold(folder)))folders.set(fold(folder),folder);
  for(const folder of folders.values())await walk(path.join(dir,folder),folder,0);
  if(evicted.length){
   for(const picture of evicted)try{download(picture,platform);}catch{}
   throw localError('Pictures of '+name+' are not downloaded from iCloud Drive yet.','UNAVAILABLE');
  }
  return out.sort((a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0);
 }

 async function fingerprint(key){
  const name=nameOf(key),stat=await fs.stat(abs(name));
  const parts=[stat.size+':'+stat.mtimeMs];
  for(const {rel,file} of await companionFiles(name)){const s=await fs.stat(file);parts.push(rel+':'+s.size+':'+s.mtimeMs);}
  return parts.length===1?parts[0]:crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
 }
 async function read(key){
  const name=nameOf(key);
  const bytes=new Uint8Array(await fs.readFile(abs(name)));
  const companions=[];
  const text=/\.md$/i.test(name)&&bytes.length<=LINK_TEXT_BYTES?Buffer.from(bytes).toString('utf8'):null;
  for(const {rel,file} of await companionFiles(name,text))companions.push({rel,bytes:new Uint8Array(await fs.readFile(file))});
  return {bytes,companions};
 }

 /** Write a file whole: beside it first, then renamed into place (keeping a hidden temporary out of every listing). */
 async function writeWhole(file,bytes){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=path.join(path.dirname(file),'.'+path.basename(file)+'.'+crypto.randomUUID()+'.tmp');
  try{await fs.writeFile(temp,bytes);await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
 }
 /**
  * The picture folders sync may remove files from for a Notepad taking this revision: only its own (named for it). Never a
  * folder its text, old or new, merely links to or its companion list merely names: that may be another Notepad's (a copy made
  * in Finder or Explorer links the original's, a revision may newly link it), and a revision that never had that Notepad's
  * latest pictures must not take them. A picture left there is a stray at worst, never a loss.
  */
 const ownedFolders=async name=>new Set((await ownFolders(abs(name))).map(fold));
 const topFolder=rel=>fold(rel.split('/')[0]);
 /** A Notepad's picture folders as the payload has them: its files written, any others in the folders it owns removed. */
 async function writeCompanions(name,companions){
  const dir=path.dirname(abs(name)),keep=new Set(),owned=await ownedFolders(name);
  for(const {rel,bytes} of companions||[]){
   const target=path.join(dir,...rel.split('/'));
   if(path.relative(dir,target).startsWith('..'))continue;
   keep.add(fold(rel));
   await writeWhole(target,bytes);
  }
  for(const {rel,file} of await companionFiles(name))if(!keep.has(fold(rel))&&owned.has(topFolder(rel)))await drop(file);
 }

 async function list(){
  if(!exists(notesFolder))throw localError('The NoteMind folder is not here.','UNAVAILABLE');
  const out=[];let visited=0;
  names.clear();
  const walk=async(dir,rel,depth)=>{
   const entries=await fs.readdir(dir,{withFileTypes:true});   // a folder that cannot be read stops the pass: nothing reads as deleted
   for(const entry of entries){
    if(++visited>VISIT_LIMIT)throw localError('There are too many files in the NoteMind folder to sync.','UNAVAILABLE');
    const inner=rel?rel+'/'+entry.name:entry.name;
    if(entry.isDirectory()){
     if(entry.name.startsWith('.')||/\.assets$/i.test(entry.name)||!rel&&WORKING_FOLDERS.has(entry.name.toLowerCase()))continue;
     if(depth<DEPTH_LIMIT)await walk(path.join(dir,entry.name),inner,depth+1);
     continue;
    }
    // A Notepad iCloud Drive's Optimize Storage moved out of the Documents folder (".Name.md.icloud"): unavailable, never deleted.
    const evicted=/^\.(.+)\.icloud$/.exec(entry.name);
    if(evicted&&NOTE.test(evicted[1])){const name=rel?rel+'/'+evicted[1]:evicted[1];if(!exists(path.join(dir,evicted[1]))){out.push({key:fold(name),name,unavailable:true});names.set(fold(name),name);}continue;}
    if(entry.name.startsWith('.')||/\.tmp$/i.test(entry.name)||!entry.isFile()||!NOTE.test(entry.name))continue;
    out.push({key:fold(inner),name:inner});names.set(fold(inner),inner);
   }
  };
  await walk(notesFolder,'',0);
  // Deleted in NoteMind (Recently Deleted): a deliberate deletion, sent to iCloud however many there are.
  let deleted=[];try{deleted=await deletedItems();}catch(error){log('Recently Deleted could not be read: '+(error?.message??error));}
  for(const item of Array.isArray(deleted)?deleted:[]){
   if(typeof item?.path!=='string')continue;
   const rel=path.relative(notesFolder,item.path);
   if(!rel||rel.startsWith('..')||path.isAbsolute(rel))continue;
   const name=rel.split(path.sep).join('/');
   out.push({key:fold(name),name,deleted:true,deletedAt:item.deletedAt,folder:!NOTE.test(name)});
  }
  return out;
 }

 async function create({name,payload}){
  const target=freeName(localName(name)),key=fold(target),file=abs(target);
  await lock(file,async()=>{
   if(exists(file))throw localError('A file appeared at '+target+'.','LOCAL_CHANGED');
   await writeCompanions(target,payload.companions);
   await writeWhole(file,payload.bytes);
  });
  names.set(key,target);
  return {key,name:target};
 }

 async function replace(key,{payload,name},{fingerprint:expected=null}={}){
  const from=nameOf(key),file=abs(from);
  const wanted=name&&name!==from?localName(name):from;
  const target=fold(wanted)===key?wanted:freeName(wanted);
  if(target!==from&&openState(file))throw localError(from+' is open.','BUSY');
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   if(openState(file)==='dirty')throw localError(from+' has unsaved edits.','BUSY');   // waits: once saved, it is a change here
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(from+' changed here.','LOCAL_CHANGED');
   if(target===from){await writeCompanions(from,payload.companions);await writeWhole(file,payload.bytes);return;}
   // Renamed and rewritten elsewhere: the new version goes in at its new place, then the old file and picture folders go.
   const old=await companionFiles(from),ownList=await ownFolders(file),own=new Set(ownList.map(fold));   // decided before the move
   if(fold(target)===key){await writeWhole(file,payload.bytes);await fs.rename(file,abs(target));}
   else{await writeWhole(abs(target),payload.bytes);await fs.rm(file,{force:true});}
   await writeCompanions(target,payload.companions);
   // Only pictures in the old Notepad's own folders go; a folder its old text merely linked may be another Notepad's.
   const written=new Set((payload.companions||[]).map(c=>fold(path.join(path.dirname(abs(target)),...c.rel.split('/')))));
   for(const {rel,file:picture} of old)if(own.has(topFolder(rel))&&!written.has(fold(picture))&&exists(picture))await drop(picture);
   if(/\.md$/i.test(from))for(const folder of new Set(ownList))await fs.rmdir(path.join(path.dirname(file),folder)).catch(()=>{});   // only when left empty
  });
  names.delete(key);names.set(fold(target),target);
  if(target===from)try{onPulled(file);}catch{}
  return {key:fold(target),name:target};
 }

 async function rename(key,name){
  const from=nameOf(key),wanted=localName(name);
  if(wanted===from)return {key,name:from};
  const file=abs(from);
  if(openState(file))throw localError(from+' is open.','BUSY');
  const caseOnly=fold(wanted)===key,target=caseOnly?wanted:freeName(wanted);
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   const to=abs(target);
   await fs.mkdir(path.dirname(to),{recursive:true});
   // Its picture folders follow it, except one its writing links to by name (renamed in Finder or Explorer elsewhere): moving
   // that one would break the links.
   let linked=new Set();
   if(/\.md$/i.test(from))try{const stat=await fs.stat(file);if(stat.size<=LINK_TEXT_BYTES)linked=new Set(linkedFolders(await fs.readFile(file,'utf8')).map(fold));}catch{}
   // Only folders that are its own go, and only to a name that is free for it: an old-layout folder another Notepad shares
   // ("A B.md" and "A-B.md") stays where it is, and one is never moved onto a name another Notepad there would claim.
   const mine=new Set((await ownFolders(file)).map(fold));
   const folders=/\.md$/i.test(from)?markdownFolders(file).map((folder,i)=>[folder,path.join(path.dirname(file),folder),path.join(path.dirname(to),markdownFolders(to)[i])]).filter(([folder])=>mine.has(fold(folder))&&!linked.has(fold(folder))).map(([,a,b])=>[a,b]):[];
   await fs.rename(file,to);
   const theirs=new Set((await ownFolders(to)).map(fold));
   for(const [a,b] of folders)if(theirs.has(fold(path.basename(b)))&&exists(a)&&(!exists(b)||fold(a)===fold(b)&&a!==b))await fs.rename(a,b).catch(error=>log('picture folder of '+target+': '+error.message));
  });
  names.delete(key);names.set(fold(target),target);
  return {key:fold(target),name:target};
 }

 async function remove(key,{fingerprint:expected=null}={}){
  const name=nameOf(key),file=abs(name);
  if(!trash)throw Error('Deleting is not available here.');
  if(openState(file))throw localError(name+' is open.','BUSY');
  let folders=[];
  await lock(file,async()=>{
   folders=(await ownFolders(file)).map(folder=>path.join(path.dirname(file),folder));
   if(!exists(file))return;
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(name+' changed here.','LOCAL_CHANGED');
  });
  await trash(file);
  for(const folder of new Set(folders))if(exists(folder))await trash(folder).catch(error=>log('picture folder of '+name+': '+error.message));
  names.delete(key);
 }

 async function facts(key,payload){
  const name=nameOf(key);
  if(readFacts)return readFacts(abs(name));
  return {text:/\.(md|txt|py)$/i.test(name)?Buffer.from(payload.bytes).toString('utf8'):'',meta:{kind:name.slice(name.lastIndexOf('.')+1).toLowerCase()}};
 }

 return {list,fingerprint,read,create,replace,rename,remove,facts,notify:what=>onNotify(what),fileOf:abs,fold,localName};
}

const digest=async bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

/** The sync's memory of what it last agreed with iCloud, kept with the app's own files. */
function jsonStore(file){
 return {
  async load(){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return null;}},
  async save(value){
   await fs.mkdir(path.dirname(file),{recursive:true});
   const temporary=file+'.'+crypto.randomUUID()+'.tmp';
   await fs.writeFile(temporary,JSON.stringify(value)+'\n');
   await fs.rename(temporary,file);
  },
 };
}

/** This computer's name, as the other computers' conflict copies call it. */
const deviceName=()=>{
 const name=os.hostname().replace(/\.local$/i,'').replace(/[-_]+/g,' ').trim();
 return (name||(process.platform==='win32'?'Windows PC':'Mac')).slice(0,32);
};

module.exports={createSyncHost,digest,jsonStore,deviceName,WORKING_FOLDERS};
