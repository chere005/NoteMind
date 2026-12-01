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

/**
 * `lock(file, job)` runs job under the per-file lock saving takes; `openState(file)` is 'dirty' (unsaved edits), 'clean' or null;
 * `trash(file)` deletes a Notepad the way NoteMind does (Recently Deleted, Recycle Bin / Trash); `deletedItems()` lists Recently
 * Deleted ({path, deletedAt}); `readFacts(file)` gives a Notepad's {text, meta, id, kind} for the web reader's list; `onPulled(file)`
 * is told when a Notepad open without edits was rewritten (its tab reloads); `onNotify(what)` after a pass changed Notepads here.
 */
function createSyncHost({notesFolder,platform=process.platform,lock=(file,job)=>job(),openState=()=>null,trash=null,deletedItems=async()=>[],readFacts=null,onPulled=()=>{},onNotify=()=>{},log=()=>{}}){
 if(!notesFolder)throw Error('iCloud sync needs the NoteMind folder.');
 const fold=platform==='darwin'||platform==='win32'?name=>String(name).normalize('NFC').toLowerCase():name=>String(name);
 const names=new Map();   // key → name, from the last list and every change since
 const abs=name=>path.join(notesFolder,...name.split('/'));
 const nameOf=key=>{const name=names.get(key);if(!name)throw localError('This Notepad is not in the NoteMind folder.','GONE');return name;};
 const exists=file=>fsSync.existsSync(file);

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

 /** The files of a Markdown Notepad's picture folders, as {rel (beside the Notepad), file}. */
 async function companionFiles(name){
  if(!/\.md$/i.test(name))return [];
  const file=abs(name),dir=path.dirname(file),out=[];
  const walk=async(folder,rel,depth)=>{
   let entries;try{entries=await fs.readdir(folder,{withFileTypes:true});}catch(error){if(error.code==='ENOENT')return;throw error;}
   for(const entry of entries){
    if(entry.name.startsWith('.')||/\.tmp$/i.test(entry.name))continue;
    const full=path.join(folder,entry.name),inner=rel+'/'+entry.name;
    if(entry.isDirectory()){if(depth<DEPTH_LIMIT)await walk(full,inner,depth+1);}
    else if(entry.isFile()){out.push({rel:inner,file:full});if(out.length>COMPANION_FILES)throw Error(name+' has too many pictures to sync.');}
   }
  };
  for(const folder of new Set(markdownFolders(file)))await walk(path.join(dir,folder),folder,0);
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
  for(const {rel,file} of await companionFiles(name))companions.push({rel,bytes:new Uint8Array(await fs.readFile(file))});
  return {bytes,companions};
 }

 /** Write a file whole: beside it first, then renamed into place (keeping a hidden temporary out of every listing). */
 async function writeWhole(file,bytes){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=path.join(path.dirname(file),'.'+path.basename(file)+'.'+crypto.randomUUID()+'.tmp');
  try{await fs.writeFile(temp,bytes);await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
 }
 /** A Notepad's picture folders as the payload has them: its files written, any others in those folders removed. */
 async function writeCompanions(name,companions){
  const dir=path.dirname(abs(name)),keep=new Set();
  for(const {rel,bytes} of companions||[]){
   const target=path.join(dir,...rel.split('/'));
   if(path.relative(dir,target).startsWith('..'))continue;
   keep.add(fold(rel));
   await writeWhole(target,bytes);
  }
  for(const {rel,file} of await companionFiles(name))if(!keep.has(fold(rel)))await fs.rm(file,{force:true});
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
   const old=await companionFiles(from);
   if(fold(target)===key){await writeWhole(file,payload.bytes);await fs.rename(file,abs(target));}
   else{await writeWhole(abs(target),payload.bytes);await fs.rm(file,{force:true});}
   await writeCompanions(target,payload.companions);
   const written=new Set((payload.companions||[]).map(c=>fold(path.join(path.dirname(abs(target)),...c.rel.split('/')))));
   for(const {file:picture} of old)if(!written.has(fold(picture)))await fs.rm(picture,{force:true});
   if(/\.md$/i.test(from))for(const folder of new Set(markdownFolders(file)))await fs.rmdir(path.join(path.dirname(file),folder)).catch(()=>{});   // only when left empty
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
   const folders=/\.md$/i.test(from)?markdownFolders(file).map((folder,i)=>[path.join(path.dirname(file),folder),path.join(path.dirname(to),markdownFolders(to)[i])]):[];
   await fs.rename(file,to);
   for(const [a,b] of folders)if(exists(a)&&(!exists(b)||fold(a)===fold(b)&&a!==b))await fs.rename(a,b).catch(error=>log('picture folder of '+target+': '+error.message));
  });
  names.delete(key);names.set(fold(target),target);
  return {key:fold(target),name:target};
 }

 async function remove(key,{fingerprint:expected=null}={}){
  const name=nameOf(key),file=abs(name);
  if(!trash)throw Error('Deleting is not available here.');
  if(openState(file))throw localError(name+' is open.','BUSY');
  const folders=/\.md$/i.test(name)?markdownFolders(file).map(folder=>path.join(path.dirname(file),folder)):[];
  await lock(file,async()=>{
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
