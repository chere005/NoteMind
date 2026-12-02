// Sync Notepads with iCloud Drive: two-way sync between NoteMind's Notepads and iCloud Drive/NoteMind, so a Mac and a PC
// signed in to the same iCloud Drive keep the same Notepads. Each Notepad NoteMind saves, and every Notepad in the NoteMind
// folder, is copied there in the same folders. A copy changed on another computer is brought back into its original when
// the original has not changed since the last sync (an open Notepad without unsaved edits reloads). When both changed, or
// the Notepad is open with unsaved edits, neither is overwritten: the iCloud version is saved beside the original as
// "Name (iCloud).ext", an ordinary Notepad from then on, and the conflict is logged and shown beside the filename. A Notepad
// that appears in iCloud Drive/NoteMind comes into the NoteMind folder at the same place (never over an existing file). A
// copy deleted elsewhere moves its unchanged original (the Notepad file alone: a Markdown file's picture folders stay where they
// are, here and in iCloud Drive) to the Recycle Bin / Trash once it has stayed missing for ten minutes
// and two looks, never a permanent delete (nothing happens without iCloud Drive, an evicted ".Name.ext.icloud" placeholder
// counts as present, and when many go missing within an hour none are moved); a copy moved or renamed in iCloud Drive
// (the same content under a new name) moves its original the same way (while a new evicted Notepad there has not downloaded,
// no missing copy's original is moved or recycled). A Notepad deleted here removes its copy (not while
// its folder or drive is unreachable). The first sync of a Notepad (also after updating from 1.4) keeps both when the copy
// differs. An evicted copy is downloaded before a change here goes out (after a few tries, the change is kept beside the
// Notepad as "Name (this computer).ext" instead). Names that differ only in case are one Notepad on Mac and Windows; two
// Notepads that would share a copy name get "Name (2).ext". Unsaved Notepads (drafts kept only in the app's library) are copied
// one way, by title, into iCloud Drive/NoteMind/Drafts: Drafts never comes back. A Markdown Notepad's picture folders sync file
// by file against each file's last synced size and SHA-256 (never by which time is newer; both changed keeps both, "x (iCloud).png"). What was synced, with a fingerprint of the
// content last synced (size, time, SHA-256), is per computer in the app's data folder. Remote changes are noticed by
// watching the folder, by a 30-second fallback poll, when the window is focused and at startup. Off until turned on
// (File > Sync Notepads with iCloud Drive).
'use strict';
const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

const NOTE_EXTENSIONS=new Set(['.nm','.wm','.md','.txt','.py']);
/** NoteMind's own working folders inside the NoteMind folder: never Notepads. */
const WORKING_FOLDERS=new Set(['asset sources','backups','devices','image search work','installation backups','pdf markup']);
const SETTLE_MS=1500,FLUSH_LIMIT_MS=15000,VISIT_LIMIT=20000,DEPTH_LIMIT=10;
/** Where unsaved Notepads' copies go, inside the copied folder. */
const DRAFTS_FOLDER='Drafts',NAME_BYTES=120,DRAFT_RETRY_MS=5000,DRAFT_RETRIES=5;
/** Watch changes promptly, and poll as a fallback for filesystem providers that omit events. */
const WATCH_SETTLE_MS=1200,POLL_MS=30000,FOCUS_GAP_MS=10000;
/** More originals than this to recycle in one pass (or more than this share of the synced ones) looks like iCloud, not a person: recycle none. */
const RECYCLE_LIMIT=3,RECYCLE_SHARE=0.2,RECYCLE_WINDOW_MS=3600000;
/** A copy has to stay missing this long, over this many passes, before its original is recycled (iCloud can hide files for a moment). */
const MISSING_MS=600000,MISSING_PASSES=2;
/** Passes a change here waits for an evicted copy to download before it is kept beside the Notepad instead. */
const DEFER_LIMIT=5;
const BIN=process.platform==='darwin'?'Trash':'Recycle Bin';

/** Where iCloud Drive lives on this computer, or null when it does not. */
function iCloudDriveRoot(home,platform=process.platform){
 if(platform==='darwin')return path.join(home,'Library','Mobile Documents','com~apple~CloudDocs');
 if(platform==='win32')return path.join(home,'iCloudDrive');
 return null;
}
const inside=(file,dir)=>{const rel=path.relative(dir,file);return rel!==''&&!rel.startsWith('..')&&!path.isAbsolute(rel);};
const isNote=file=>NOTE_EXTENSIONS.has(path.extname(file).toLowerCase())&&!path.basename(file).startsWith('.');
const exists=file=>fsSync.existsSync(file);
/** macOS keeps a file iCloud has evicted from this Mac as a hidden ".Name.ext.icloud" placeholder. */
const placeholderOf=file=>path.join(path.dirname(file),'.'+path.basename(file)+'.icloud');
/** Ask iCloud to bring an evicted copy back to this Mac (best effort; Windows downloads on access). */
function requestDownload(file,platform=process.platform){
 if(platform!=='darwin')return;
 try{const child=require('node:child_process').spawn('brctl',['download',file],{stdio:'ignore'});child.on('error',()=>{});child.unref();}catch{}
}
const hashFile=file=>new Promise((resolve,reject)=>{const hash=crypto.createHash('sha256');fsSync.createReadStream(file).on('error',reject).on('data',data=>hash.update(data)).on('end',()=>resolve(hash.digest('hex')));});

/** A file name for an unsaved Notepad's copy, from its title. */
function draftFileName(title){
 let name=String(title||'').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,'-').replace(/\s+/g,' ').trim().replace(/^\.+/,'').replace(/[. ]+$/,'');
 while(Buffer.byteLength(name)>NAME_BYTES)name=name.slice(0,-1).trim();
 return name||'Untitled';
}

/** The library's unsaved Notepads that have something in them, each with the archive NoteMind keeps it in (src/notes-store.cjs). */
async function libraryDrafts(store){
 const index=await store.readIndex(),drafts=[];
 for(const record of Object.values(index?.records||{})){
  if(!record||record.deleted||record.path||!/^[\w-]{1,80}$/.test(record.id||'')||!String(record.text||'').trim())continue;
  for(const dir of [store.recoveryRoot,record.recoveryRoot]){
   if(typeof dir!=='string')continue;
   const file=path.join(dir,record.id+'.wm');
   if(fsSync.existsSync(file)){drafts.push({id:record.id,title:record.title,created:record.created,file});break;}
  }
 }
 return drafts;
}

/** The companion folders NoteMind keeps a Markdown file's pictures and metadata in (src/markdown-files.cjs). */
function markdownFolders(file){const {sidecarFolder,legacyFolder}=require('./markdown-files.cjs');return [sidecarFolder(file),legacyFolder(file)];}

/**
 * `openState(file)` says whether NoteMind has that file open: 'dirty' (unsaved edits), 'clean', or null. `onPulled(file)` is told
 * when a Notepad was rewritten from iCloud Drive (an open one without edits reloads), `onLocal()` when Notepads here were added,
 * rewritten or recycled. `trash(file)` moves a Notepad file to the Recycle Bin / Trash (never a folder); without it nothing is recycled.
 * `watch(dir, listener)` watches the copied folder recursively; `pollMs` looks again that often (0: never).
 */
function createICloudCopy({home,notesFolder,target,iCloudRoot=target?path.dirname(target):null,prefsFile,stateFile,drafts=async()=>[],registeredFiles=async()=>[],openState=()=>null,trash=null,platform=process.platform,download=file=>requestDownload(file,platform),lock=(file,job)=>job(),onPulled=()=>{},onLocal=()=>{},onChange=()=>{},onActivity=()=>{},log=()=>{},now=()=>Date.now(),settleMs=SETTLE_MS,retryMs=DRAFT_RETRY_MS,watch=null,watchMs=WATCH_SETTLE_MS,pollMs=0,timers={setTimeout,clearTimeout},paused=()=>false}={}){
 if(!home||!notesFolder||!prefsFile||!stateFile)throw Error('iCloud copy needs its folders.');
 let enabled=readJson(prefsFile)?.enabled===true;
 const listings=new Map(),pending=new Map(),inFlight=new Map(),fileErrors=new Set(),draftErrors=new Map(),draftRetryCount=new Map(),conflicts=new Map(),missing=new Set(),reported=new Set();
 let running=Promise.resolve(),disposed=false,draftTimer=null,draftFailures=0,draftReadError=null,draftsInFlight=0,watcher=null,checkTimer=null,pollTimer=null,lastPass=0;
 const activity=()=>{try{onActivity();}catch{}};
 const retryDelay=attempt=>Math.min(retryMs*2**Math.min(6,Math.max(0,attempt-1)),300000);

 function readJson(file){try{return JSON.parse(fsSync.readFileSync(file,'utf8'));}catch{return null;}}
 async function writeJson(file,value){await fs.mkdir(path.dirname(file),{recursive:true});const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temp,JSON.stringify(value)+'\n');await fs.rename(temp,file);}
 /** What this computer synced, by path inside the target: {source, fp} or {draft}. fp is the content last synced: {size,
  * sha256, mtime (the original's), copyMtime (the copy's)}; alias, the copy name another Notepad already had; waits, passes a
  * change here has waited for an evicted copy. An entry without fp (made before two-way sync) is a first sync: never pulled or
  * recycled, and a differing copy is kept beside the original. `missing` notes copies seen gone (since, passes) and `recycled`
  * the times originals were recycled within the last hour. Kept in the app's data, never in the copied folder. */
 const readState=()=>{const state=readJson(stateFile);return state&&typeof state.copies==='object'&&state.copies?state:{copies:{}};};
 const syncedFp=entry=>entry&&typeof entry.fp?.sha256==='string'&&Number.isFinite(entry.fp.size)?entry.fp:null;
 /** What this computer had when its version was kept beside an evicted copy ("Name (this computer)"), or null. */
 const keptFp=entry=>entry&&typeof entry.kept?.sha256==='string'&&Number.isFinite(entry.kept.size)?entry.kept:null;
 /** Mac and Windows file names ignore case: "Week.nm" and "week.nm" are one Notepad there. */
 const fold=platform==='darwin'||platform==='win32'?name=>String(name).normalize('NFC').toLowerCase():name=>String(name);
 const samePath=(a,b)=>typeof a==='string'&&typeof b==='string'&&fold(path.resolve(a))===fold(path.resolve(b));
 /** The state's key for this copy name, whatever its case, or null. */
 function keyOf(state,name){if(Object.hasOwn(state.copies,name))return name;const f=fold(name);for(const key of Object.keys(state.copies))if(fold(key)===f)return key;return null;}
 /** Record a copy, never leaving a second entry for the same name in another case. */
 function setEntry(state,name,value){const f=fold(name);for(const key of Object.keys(state.copies))if(key!==name&&fold(key)===f)delete state.copies[key];state.copies[name]=value;}
 /** The name as it is spelled on disk (a Notepad renamed in case only is found by its old spelling too). */
 function spelled(abs){
  if(fold('A')!==fold('a'))return abs;
  const dir=path.dirname(abs),want=fold(path.basename(abs));
  try{let names=listings.get(dir);if(!names){names=new Map(fsSync.readdirSync(dir).map(name=>[fold(name),name]));listings.set(dir,names);}const found=names.get(want);return found?path.join(dir,found):abs;}catch{return abs;}
 }
 /** Does this entry still belong to its Notepad (its place, or the other name it was given when that place was taken)? */
 const matches=(name,entry)=>typeof entry?.source==='string'&&(fold(copyName(entry.source))===fold(name)||typeof entry.alias==='string'&&fold(copyName(entry.source))===fold(entry.alias)&&fold(name)!==fold(entry.alias));

 const available=()=>!!target&&!!iCloudRoot&&fsSync.existsSync(iCloudRoot);
 /** Sync with iCloud (src/icloud-sync.cjs) is on: it keeps the Notepads in sync, and this copy waits, so the two never pass
  * the same change back and forth or bring back a deletion the other made. The setting stays; the copy carries on when it is off. */
 const copying=()=>enabled&&available()&&!paused();
 /** Where a Notepad's copy goes: its place in the NoteMind folder, else its place under the home folder, else under Other. */
 function copyName(file){
  const abs=path.resolve(file);
  if(inside(abs,notesFolder))return path.relative(notesFolder,abs);
  if(inside(abs,home))return path.relative(home,abs);
  return path.join('Other',abs.replace(/^[A-Za-z]:/,'').replace(/^[\\/]+/,''));
 }
 /** Is this a Notepad that should be synced? Not one already in iCloud Drive, nor a working file. */
 function wanted(file){
  const abs=path.resolve(file);
  if(!isNote(abs)||/\.tmp$/i.test(abs))return false;
  if(iCloudRoot&&(abs===iCloudRoot||inside(abs,iCloudRoot)))return false;   // already synced: copying would make a second one
  if(inside(abs,notesFolder)){const first=path.relative(notesFolder,abs).split(path.sep)[0].toLowerCase();if(WORKING_FOLDERS.has(first))return false;}
  return true;
 }
 /** The copy name this Notepad syncs under: its own entry's, else its place; when another Notepad here already has that
  * place (say Documents/NoteMind/Desktop/A.md and Desktop/A.md), "Name (2).ext" and on. */
 function nameFor(abs,state){
  for(const [key,entry]of Object.entries(state.copies))if(samePath(entry?.source,abs)&&matches(key,entry))return {name:key,alias:entry.alias};
  const base=copyName(abs),taken=keyOf(state,base),other=taken&&state.copies[taken];
  if(!other||typeof other.source!=='string'||samePath(other.source,abs)||!exists(other.source)||!matches(taken,other))return {name:base};
  const ext=path.extname(base),stem=base.slice(0,base.length-ext.length);
  for(let n=2;n<1000;n++){const name=stem+' ('+n+')'+ext;if(!keyOf(state,name)&&remoteState(path.join(target,name))==='gone'&&!exists(path.join(notesFolder,name)))return {name,alias:base};}
  throw Error('No free copy name for '+abs);
 }
 /** A copy is 'present', 'evicted' (only its placeholder is here: present, contents unknown) or 'gone'. */
 function remoteState(copy){try{fsSync.statSync(copy);return 'present';}catch{}return exists(placeholderOf(copy))?'evicted':'gone';}

 /** Copy a file atomically, keeping its time (so both sides look the same next time); unless forced, not when size and time already match. */
 async function copyOne(source,destination,force=false){
  const stat=await fs.stat(source);
  if(!force)try{const existing=await fs.stat(destination);if(existing.size===stat.size&&Math.abs(existing.mtimeMs-stat.mtimeMs)<1)return false;}catch(error){if(error.code!=='ENOENT')throw error;}
  await fs.mkdir(path.dirname(destination),{recursive:true});
  const temp=path.join(path.dirname(destination),'.'+path.basename(destination)+'.'+crypto.randomUUID()+'.tmp');
  try{await fs.copyFile(source,temp);await fs.utimes(temp,stat.atime,stat.mtime);await fs.rename(temp,destination);}
  finally{await fs.rm(temp,{force:true});}
  return true;
 }
 async function copyTree(source,destination){
  let changed=false;
  for(const entry of await fs.readdir(source,{withFileTypes:true})){
   if(entry.name.startsWith('.'))continue;
   const from=path.join(source,entry.name),to=path.join(destination,entry.name);
   if(entry.isDirectory())changed=await copyTree(from,to)||changed;else if(entry.isFile())changed=await copyOne(from,to)||changed;
  }
  return changed;
 }
 /** A Markdown Notepad's companion folders travel with it, whichever way it goes. */
 async function carrySidecars(fromFile,toFile){
  if(path.extname(fromFile).toLowerCase()!=='.md')return false;
  const from=markdownFolders(fromFile),to=markdownFolders(toFile);let changed=false;
  for(let i=0;i<from.length;i++){const folder=path.join(path.dirname(fromFile),from[i]);if(exists(folder))changed=await copyTree(folder,path.join(path.dirname(toFile),to[i]))||changed;}
  return changed;
 }
 /** The files of a picture folder, by folded path inside it: {rel, evicted}. An evicted one is its ".x.icloud" placeholder. */
 async function folderFiles(dir,out=new Map(),prefix='',depth=0){
  let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return out;}
  for(const entry of entries){
   if(/\.tmp$/i.test(entry.name))continue;
   const evicted=/^\.(.+)\.icloud$/.exec(entry.name);
   if(evicted){if(entry.isFile()){const rel=prefix+evicted[1];if(!out.has(fold(rel)))out.set(fold(rel),{rel,evicted:true});}continue;}
   if(entry.name.startsWith('.'))continue;
   const rel=prefix+entry.name;
   if(entry.isDirectory()){if(depth<DEPTH_LIMIT)await folderFiles(path.join(dir,entry.name),out,rel+'/',depth+1);}
   else if(entry.isFile())out.set(fold(rel),{rel});
  }
  return out;
 }
 /** A picture-folder file's size and SHA-256 (not hashed again while its size and time are the ones last hashed), or null. */
 async function fileFp(file,last,time){
  let stat;try{stat=await fs.stat(file);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;throw error;}
  if(!stat.isFile())return null;
  if(last&&last.size===stat.size&&Number.isFinite(time)&&Math.abs(time-stat.mtimeMs)<1)return {size:stat.size,sha256:last.sha256,mtime:stat.mtimeMs};
  return {size:stat.size,sha256:await hashFile(file),mtime:stat.mtimeMs};
 }
 /** "name (iCloud).ext" beside a picture-folder file, free here and in iCloud Drive. */
 function besidePicture(hereDir,thereDir,rel){
  const ext=path.extname(rel),stem=rel.slice(0,rel.length-ext.length);
  for(let n=1;n<1000;n++){const name=stem+(n>1?' (iCloud '+n+')':' (iCloud)')+ext,a=path.join(hereDir,name),b=path.join(thereDir,name);if(!exists(a)&&!exists(b)&&!exists(placeholderOf(b)))return name;}
  throw Error('No free name beside '+rel);
 }
 /**
  * A Markdown Notepad's picture folders kept the same here and in iCloud Drive, file by file, against what was last synced
  * (`synced`: {"<folder>/<path>": {size, sha256, here, there}}, here and there the times last hashed): a file goes out only if it
  * changed here since, and comes in only if it changed in iCloud Drive and not here; when both changed (or it was never synced
  * and they differ) the iCloud version is kept beside as "name (iCloud).ext" on both sides and this one goes out. Times never
  * decide which way. Nothing is deleted, trashed or moved: a file gone on one side is not brought back while the other is
  * unchanged. An evicted file waits. Returns {files (the new record), pushed, pulled}.
  */
 async function syncSidecars(abs,copy,synced){
  const files={};let pushed=false,pulled=false;
  if(path.extname(abs).toLowerCase()!=='.md')return {files,pushed,pulled};
  const prior=synced&&typeof synced==='object'?synced:{},here=markdownFolders(abs),there=markdownFolders(copy);
  for(let i=0;i<here.length;i++){
   const hereDir=path.join(path.dirname(abs),here[i]),thereDir=path.join(path.dirname(copy),there[i]);
   const mine=await folderFiles(hereDir),theirs=await folderFiles(thereDir);
   for(const key of new Set([...mine.keys(),...theirs.keys()])){
    const id=i+'/'+key,raw=prior[id],last=raw&&typeof raw.sha256==='string'&&Number.isFinite(raw.size)?raw:null;
    const l=mine.get(key),r=theirs.get(key),rel=(l||r).rel;
    const a=path.join(hereDir,l?l.rel:rel),b=path.join(thereDir,r?r.rel:rel);
    if(l?.evicted||r?.evicted){if(r?.evicted)try{download(b);}catch{}if(last)files[id]=last;continue;}   // comes back once downloaded
    const x=l?await fileFp(a,last,last?.here):null,y=r?await fileFp(b,last,last?.there):null;
    const record=async()=>{const p=await fileFp(a),q=await fileFp(b);if(p&&q&&p.sha256===q.sha256)files[id]={size:p.size,sha256:p.sha256,here:p.mtime,there:q.mtime};else if(last)files[id]=last;};
    if(x&&y&&x.sha256===y.sha256){files[id]={size:x.size,sha256:x.sha256,here:x.mtime,there:y.mtime};continue;}
    const changedHere=!!x&&(!last||x.sha256!==last.sha256),changedThere=!!y&&(!last||y.sha256!==last.sha256);
    if(x&&!y){if(changedHere){await copyOne(a,b,true);pushed=true;await record();}else if(last)files[id]=last;continue;}   // gone there: never brought back unless changed here
    if(!x&&y){if(changedThere){await copyOne(b,a,true);pulled=true;await record();}else if(last)files[id]=last;continue;}   // gone here: the same
    if(!x&&!y)continue;
    if(changedHere&&!changedThere){await copyOne(a,b,true);pushed=true;await record();continue;}
    if(changedThere&&!changedHere){await copyOne(b,a,true);pulled=true;await record();continue;}
    // Changed on both sides (or never synced and different): the iCloud version is kept beside, on both sides; this one goes out.
    const name=besidePicture(hereDir,thereDir,rel),keptHere=path.join(hereDir,name),keptThere=path.join(thereDir,name);
    await copyOne(b,keptHere,true);await copyOne(b,keptThere,true);
    const k=await fileFp(keptHere),k2=await fileFp(keptThere);files[i+'/'+fold(name)]={size:k.size,sha256:k.sha256,here:k.mtime,there:k2.mtime};
    await copyOne(a,b,true);pushed=pulled=true;await record();
    log('iCloud copy: '+path.join(there[i],rel)+' changed here and in iCloud Drive; the iCloud version was kept as '+name);
   }
  }
  return {files,pushed,pulled};
 }
 async function fingerprint(file,copy){const stat=await fs.stat(file),fp={size:stat.size,sha256:await hashFile(file),mtime:stat.mtimeMs};fp.copyMtime=copy?(await fs.stat(copy)).mtimeMs:fp.mtime;return fp;}
 /** Has this side changed since the last sync? Same size and time: no. Otherwise its SHA-256 decides (and a matching one refreshes the time). */
 async function changedSince(file,fp,key){
  const stat=await fs.stat(file),mtime=Number.isFinite(fp[key])?fp[key]:fp.mtime;
  if(stat.size!==fp.size)return true;
  if(Math.abs(stat.mtimeMs-mtime)<1)return false;
  if(await hashFile(file)!==fp.sha256)return true;
  fp[key]=stat.mtimeMs;return false;
 }
 async function sameContent(a,b){const [x,y]=await Promise.all([fs.stat(a),fs.stat(b)]);return x.size===y.size&&await hashFile(a)===await hashFile(b);}

 /** "Name (iCloud).ext" beside the original, or "Name (iCloud 2).ext" and on: free here and in iCloud Drive. */
 function conflictPath(abs,label='iCloud'){
  const ext=path.extname(abs),base=path.basename(abs,ext);
  for(let n=1;n<1000;n++){const file=path.join(path.dirname(abs),base+(n>1?' ('+label+' '+n+')':' ('+label+')')+ext);if(!exists(file)&&remoteState(path.join(target,copyName(file)))==='gone')return file;}
  throw Error('No free name beside '+abs);
 }

 /** One pass's results, and the Notepads here it touched. */
 const tallyOf=(pass=false)=>({pass,copied:0,removed:0,pulled:0,imported:0,trashed:0,conflicts:0,pulledFiles:new Set(),localChanged:false});
 const counts=tally=>({copied:tally.copied,removed:tally.removed,pulled:tally.pulled,imported:tally.imported,trashed:tally.trashed,conflicts:tally.conflicts});

 /** Both changed (or the Notepad is open with unsaved edits): keep the original as it is and save the iCloud version beside it.
  * Not when both now hold the same content: false, nothing to keep. */
 async function keepBoth(copy,abs,state,tally){
  if(await sameContent(copy,abs))return false;
  const file=conflictPath(abs);
  await copyOne(copy,file,true);await carrySidecars(copy,file);
  conflicts.set(abs,'Changed here and in iCloud Drive. The iCloud version was kept as “'+path.basename(file)+'”.');tally.conflicts++;tally.localChanged=true;
  log('iCloud copy: '+copyName(abs)+' changed here and in iCloud Drive; the iCloud version was kept as '+path.basename(file));
  await syncNote(file,state,tally);
  return true;
 }
 /** Changed here while its copy stayed evicted from this Mac too long: this computer's version is kept beside the Notepad as
  * "Name (this computer).ext" (synced like any other; one per Notepad until the copy downloads). Once it does, the Notepad
  * takes the iCloud version if that changed and nothing changed here since; this computer's version goes out if it did not. */
 async function keepHere(abs,name,alias,fp,state,tally){
  const file=conflictPath(abs,'this computer');
  await copyOne(abs,file,true);await carrySidecars(abs,file);
  const stat=await fs.stat(abs);
  // The baseline stays the last synced content (a copy that comes down unchanged is not taken as changed elsewhere); kept
  // is what this computer had now, so a copy that did change elsewhere replaces the Notepad only if nothing changed since.
  const sidecars=state.copies[name]?.sidecars;
  setEntry(state,name,{source:abs,fp,kept:{size:stat.size,sha256:await hashFile(abs),mtime:stat.mtimeMs},...(alias?{alias}:{}),...(sidecars?{sidecars}:{})});
  conflicts.set(abs,'iCloud Drive did not download this Notepad\'s copy. Your changes were kept as “'+path.basename(file)+'”.');tally.conflicts++;tally.localChanged=true;
  log('iCloud copy: '+name+' changed here but its copy stayed in iCloud Drive only; this computer\'s version was kept as '+path.basename(file));
  await syncNote(file,state,tally);
 }
 /** Changed in iCloud Drive only: write the copy into the original (atomically, keeping the copy's time so nothing goes back).
  * The copy is staged first; the original is checked again (fingerprint, unsaved edits) right before it is replaced, under the
  * same per-file lock saving takes. False when a save landed meanwhile: nothing was replaced. */
 async function pull(copy,abs,name,fp,alias,state,tally){
  const stat=await fs.stat(copy),temp=path.join(path.dirname(abs),'.'+path.basename(abs)+'.'+crypto.randomUUID()+'.tmp');
  let landed=false;
  try{
   await fs.copyFile(copy,temp);await fs.utimes(temp,stat.atime,stat.mtime);
   await lock(abs,async()=>{
    if(!exists(abs)||openState(abs)==='dirty'||await changedSince(abs,fp,'mtime'))return;
    if(openState(abs)==='dirty')return;   // edits made while it was hashed: checked again with nothing awaited before the rename
    await fs.rename(temp,abs);landed=true;
   });
  }finally{if(!landed)await fs.rm(temp,{force:true});}
  if(!landed){log('iCloud copy: '+name+' changed here while it was being brought back from iCloud Drive');return false;}
  const side=await syncSidecars(abs,copy,samePath(state.copies[name]?.source,abs)?state.copies[name]?.sidecars:null);
  setEntry(state,name,{source:abs,fp:await fingerprint(abs,copy),...(alias?{alias}:{}),sidecars:side.files});
  tally.pulled++;tally.pulledFiles.add(abs);tally.localChanged=true;fileErrors.delete(abs);
  log('iCloud copy: brought back '+name+' from iCloud Drive');
  return true;
 }

 /** Sync one Notepad that is here: bring back a copy changed elsewhere, keep both when both changed, else copy it out. */
 async function syncNote(file,state,tally){
  const abs=spelled(path.resolve(file)),base=copyName(abs);let {name,alias}=nameFor(abs,state);
  if(!alias&&name!==base&&fold(name)===fold(base)){   // renamed here in case only: the copy follows
   const from=path.join(target,name),to=path.join(target,base);
   if(inside(from,target)&&inside(to,target)&&remoteState(from)==='present')try{await fs.rename(from,to);}catch(error){report(error);}
   state.copies[base]=state.copies[name];delete state.copies[name];name=base;
  }
  const copy=path.join(target,name),known=state.copies[name],mine=samePath(known?.source,abs),fp=mine?syncedFp(known):null;
  const record=(value,sidecars)=>setEntry(state,name,{source:abs,fp:value,...(alias?{alias}:{}),sidecars});
  const kept=mine&&fp?keptFp(known):null;
  const remote=remoteState(copy),here=fp?await changedSince(abs,fp,'mtime'):true;
  let push=true,force=false,refresh=!fp;
  if(remote==='evicted'){
   if(!fp){try{download(copy);}catch{}fileErrors.delete(abs);return;}   // a first sync: nothing to compare until iCloud brings it back
   if(!here){fileErrors.delete(abs);return;}   // not on this Mac now, and nothing to send
   // Changed here: never write over a copy this Mac cannot see. Ask for it, and wait a few passes (saves are not passes);
   // once this computer's version has been kept beside, wait without making another.
   try{download(copy);}catch{}
   const waits=(Number.isFinite(known.waits)?known.waits:0)+(tally.pass?1:0);
   if(kept||waits<=DEFER_LIMIT){if(waits!==known.waits)setEntry(state,name,{...known,waits});fileErrors.delete(abs);return;}
   await keepHere(abs,name,alias,fp,state,tally);fileErrors.delete(abs);return;
  }
  if(remote==='present'){
   if(fp){
    if(await changedSince(copy,fp,'copyMtime')){
     // After this computer's version was kept beside, the iCloud version replaces the Notepad if nothing changed since.
     const quiet=kept?!await changedSince(abs,kept,'mtime'):!here;
     if(quiet&&openState(abs)!=='dirty'&&await pull(copy,abs,name,kept||fp,alias,state,tally))return;
     if(await keepBoth(copy,abs,state,tally))force=true;else{push=false;refresh=true;}   // both now the same: that is the new baseline
    }else if(!here)push=false;   // neither side changed
   }else if(await keepBoth(copy,abs,state,tally))force=true;   // a first sync (never synced from here, or from before two-way sync): what is there is kept
  }
  let wrote=false;
  if(push)wrote=await copyOne(abs,copy,force);
  const side=await syncSidecars(abs,copy,mine?known?.sidecars:null);
  wrote=side.pushed||wrote;
  if(side.pulled){tally.localChanged=true;if(openState(abs)!=='dirty')tally.pulledFiles.add(abs);}
  record(wrote||refresh?await fingerprint(abs,copy):fp,side.files);
  if(wrote)tally.copied++;
  fileErrors.delete(abs);
 }

 /** The copy of a Notepad deleted here goes; a Markdown copy's picture folders stay in iCloud Drive (sync never deletes pictures). */
 async function removeCopy(name){
  const destination=path.join(target,name);
  if(!inside(destination,target))return;
  await fs.rm(destination,{force:true});await fs.rm(placeholderOf(destination),{force:true});
 }
 /** Deleted elsewhere: the original Notepad file alone goes to the Recycle Bin / Trash; a Markdown file's picture folders stay. */
 async function recycle(abs){await trash(abs);}

 /** A copy cut off by quitting leaves its hidden temporary file; remove any older than ten minutes. */
 async function clearStaleTemporaries(dir,depth=0){
  let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
  for(const entry of entries){
   const full=path.join(dir,entry.name);
   if(entry.isDirectory()){if(depth<DEPTH_LIMIT)await clearStaleTemporaries(full,depth+1);}
   else if(/^\..+\.[0-9a-f-]{36}\.tmp$/.test(entry.name)){try{if(now()-(await fs.stat(full)).mtimeMs>600000)await fs.rm(full,{force:true});}catch{}}
  }
 }

 /** Run one sync job after the last, so the state file is only ever written by one. */
 function serial(job){const next=running.then(job,job);running=next.catch(()=>{});return next;}
 const report=error=>log('iCloud copy: '+(error?.message||error));
 /** Something in the copied folder changed (Notepads on the web follows it). */
 const changedFolder=()=>{try{onChange();}catch{}};

 async function syncFiles(files,state,tally){
  listings.clear();   // folder listings are read once per batch (spelled), never kept from an earlier one
  for(const file of new Set(files)){
   const abs=path.resolve(file);
   try{if(wanted(abs)&&exists(abs))await syncNote(abs,state,tally);}
   catch(error){fileErrors.add(abs);report(error);}
  }
  listings.clear();
 }
 /** Save the state, then tell whoever needs to know. */
 async function finish(state,tally){
  await writeJson(stateFile,state);
  const {copied,removed,pulled,imported,trashed,conflicts:kept}=tally;
  if(copied||removed||pulled||imported||trashed||kept){
   log('iCloud copy: '+copied+' copied, '+removed+' removed'+(pulled||imported||trashed||kept?', '+pulled+' brought back, '+imported+' brought in, '+trashed+' moved to the '+BIN+', '+kept+' kept both':''));
   changedFolder();
  }
  for(const file of tally.pulledFiles)try{onPulled(file);}catch{}
  if(tally.localChanged)try{onLocal();}catch{}
 }

 async function copyFiles(files){
  if(!copying())return 0;
  const state=readState(),tally=tallyOf();
  await syncFiles(files,state,tally);
  await finish(state,tally);
  return tally.copied;
 }

 /** Copy every unsaved Notepad into Drafts, by title (oldest first keeps a plain name; later ones of the same
  * title get " 2", " 3"), and remove the copies of drafts that were deleted, saved to a file or renamed. */
 async function copyDrafts(state){
  let copied=0,removed=0,list;
  // The library can be briefly unreadable (its archive worker is restarted while a large Notepad opens): keep every
  // copy as it is and try again a little later, a few times.
  try{list=await drafts();draftFailures=0;draftReadError=null;}catch(error){draftReadError=error.message;report(error);if(++draftFailures<=DRAFT_RETRIES)scheduleDrafts(retryDelay(draftFailures));return {copied,removed};}
  const taken=new Set(Object.entries(state.copies).filter(([,entry])=>typeof entry?.source==='string').map(([name])=>name.toLowerCase())),current=new Set();
  list=[...(Array.isArray(list)?list:[])].filter(d=>d&&typeof d.id==='string'&&typeof d.file==='string').sort((a,b)=>String(a.created||'').localeCompare(String(b.created||''))||a.id.localeCompare(b.id));
  const currentIds=new Set(list.map(draft=>draft.id));
  let retry=Infinity;
  for(const draft of list){
   const base=draftFileName(draft.title);let name,n=1;
   do{name=path.join(DRAFTS_FOLDER,(n>1?base+' '+n:base)+'.nm');n++;}while(taken.has(name.toLowerCase()));
   taken.add(name.toLowerCase());current.add(name);
   try{if(await copyOne(draft.file,path.join(target,name)))copied++;state.copies[name]={draft:draft.id};draftErrors.delete(draft.id);draftRetryCount.delete(draft.id);}catch(error){draftErrors.set(draft.id,error.message);const attempt=(draftRetryCount.get(draft.id)||0)+1;draftRetryCount.set(draft.id,attempt);retry=Math.min(retry,retryDelay(attempt));report(error);}
  }
  for(const id of draftErrors.keys())if(!currentIds.has(id)){draftErrors.delete(id);draftRetryCount.delete(id);}
  for(const [name,entry]of Object.entries(state.copies)){
   if(typeof entry?.draft!=='string'||current.has(name))continue;
   try{await removeCopy(name);delete state.copies[name];removed++;}catch(error){report(error);}
  }
  if(Number.isFinite(retry))scheduleDrafts(retry);
  return {copied,removed};
 }

 /** Notepads in iCloud Drive/NoteMind this computer never synced: {rel, full, size}. An evicted one (".Name.ext.icloud") is
  * {rel, full, size: null, placeholder: true} and iCloud is asked for it. Not hidden files, temporaries, NoteMind's working
  * folders, picture folders or Drafts. */
 async function scanNew(state){
  const found=new Set();
  if(!exists(target))return found;
  const known=new Set(Object.keys(state.copies).map(fold));let visited=0;
  const walk=async(dir,depth)=>{
   let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
   const companions=new Set(entries.filter(e=>e.isFile()&&/\.md$/i.test(e.name)).flatMap(e=>markdownFolders(e.name)).map(name=>name.toLowerCase()));
   for(const entry of entries){
    if(++visited>VISIT_LIMIT||/\.tmp$/i.test(entry.name))continue;
    const full=path.join(dir,entry.name),lower=entry.name.toLowerCase();
    if(entry.isDirectory()){if(entry.name.startsWith('.'))continue;if(depth<DEPTH_LIMIT&&!/\.assets$/i.test(entry.name)&&!companions.has(lower)&&!(dir===target&&(WORKING_FOLDERS.has(lower)||lower===DRAFTS_FOLDER.toLowerCase())))await walk(full,depth+1);continue;}
    const evicted=/^\.(.+)\.icloud$/.exec(entry.name);
    if(evicted){   // an evicted Notepad: its content is unknown until iCloud brings it down, so ask for it
     const real=path.join(dir,evicted[1]),rel=path.relative(target,real);
     if(entry.isFile()&&isNote(real)&&!/\.tmp$/i.test(real)&&!known.has(fold(rel))&&!exists(real)){found.add({rel,full:real,size:null,placeholder:true});try{download(real);}catch{}}
     continue;
    }
    if(entry.name.startsWith('.'))continue;
    const rel=path.relative(target,full);
    if(!entry.isFile()||!isNote(full)||known.has(fold(rel)))continue;
    try{found.add({rel,full,size:(await fs.stat(full)).size});}catch{}
   }
  };
  await walk(target,0);
  return found;
 }
 /** The one new file in iCloud Drive with this content (size and SHA-256), or null (none, or more than one). */
 async function sameAs(fp,fresh){
  const hits=[];
  for(const item of fresh){if(item.placeholder||item.size!==fp.size)continue;try{item.sha256??=await hashFile(item.full);}catch{continue;}if(item.sha256===fp.sha256)hits.push(item);}
  return hits.length===1?hits[0]:null;
 }
 /** A copy that went from its place to a new one with the same content was moved or renamed in iCloud Drive (often with
  * its folder): move the original to the same place in the NoteMind folder, rather than recycling it and bringing it in again.
  * A Markdown file's picture folders are copied there, never moved. */
 async function follow(name,entry,item,state,tally,fresh){
  const source=entry.source,destination=path.join(notesFolder,item.rel);
  if(!inside(destination,notesFolder)||!wanted(destination)||exists(destination))return false;
  try{
   await fs.mkdir(path.dirname(destination),{recursive:true});await fs.rename(source,destination);
   // Its picture folders are COPIED to the new place (only to one that has none), never moved: what was here stays.
   if(path.extname(source).toLowerCase()==='.md'){
    const from=markdownFolders(source),to=markdownFolders(destination),fromName=path.basename(source),toName=path.basename(destination);
    for(let i=0;i<from.length;i++){
     const a=path.join(path.dirname(source),from[i]),b=path.join(path.dirname(destination),to[i]);
     if(!exists(a)||exists(b))continue;
     await copyTree(a,b);
     const meta=path.join(b,'notemind.json');
     if(fromName!==toName&&exists(meta))try{const value=JSON.parse(await fs.readFile(meta,'utf8'));if(value&&typeof value==='object'&&value.sourceName===fromName){value.sourceName=toName;await fs.writeFile(meta,JSON.stringify(value));}}catch{}
    }
   }
  }catch(error){report(error);return false;}
  delete state.copies[name];setEntry(state,item.rel,{source:destination,fp:await fingerprint(destination,item.full),...(entry.sidecars?{sidecars:entry.sidecars}:{})});delete state.missing?.[name];
  fresh.delete(item);conflicts.delete(source);fileErrors.delete(source);tally.localChanged=true;
  log('iCloud copy: '+name+' was moved in iCloud Drive to '+item.rel+'; moved the Notepad there too');
  return true;
 }

 /** Copies this computer synced that are gone from iCloud Drive were deleted elsewhere: recycle their originals when unchanged
  * here (changed ones are copied out again) and gone for MISSING_MS over MISSING_PASSES passes (held until then). One whose
  * content turns up under a new name was moved instead. Not while iCloud Drive/NoteMind itself is missing, not for one open in
  * NoteMind (it waits until closed), and none at all when too many go within RECYCLE_WINDOW_MS (counting those already recycled)
  * or every synced copy is gone: iCloud can make files look missing. */
 async function recycleDeleted(state,tally,hold,fresh){
  if(!exists(target))return;
  const time=now(),recent=(Array.isArray(state.recycled)?state.recycled:[]).filter(at=>Number.isFinite(at)&&time-at>=0&&time-at<RECYCLE_WINDOW_MS);
  const seen=state.missing&&typeof state.missing==='object'?state.missing:{};
  state.recycled=recent;state.missing={};
  // A new evicted Notepad may be one of these moved or renamed elsewhere: until it downloads, every missing copy waits.
  const unknown=[...fresh].some(item=>item.placeholder);
  const gone=[];let synced=0;
  for(const [name,entry]of Object.entries(state.copies)){
   const source=entry?.source,fp=syncedFp(entry);
   if(typeof source!=='string'||!fp)continue;
   synced++;
   if(!exists(source)||!matches(name,entry)||!wanted(source)||remoteState(path.join(target,name))!=='gone')continue;
   try{if(await changedSince(source,fp,'mtime'))continue;}catch(error){report(error);continue;}
   const item=await sameAs(fp,fresh);
   if(openState(source)){hold.add(fold(source));if(item)fresh.delete(item);continue;}   // moved or not, it waits until closed
   if(item&&await follow(name,entry,item,state,tally,fresh))continue;
   if(unknown){hold.add(fold(source));continue;}
   gone.push([name,source]);
  }
  if(!gone.length||!trash)return;
  const ready=[];
  for(const [name,source]of gone){
   const before=seen[name],mark={since:Number.isFinite(before?.since)&&before.since<=time?before.since:time,passes:(Number.isFinite(before?.passes)?before.passes:0)+1};
   state.missing[name]=mark;
   if(mark.passes>=MISSING_PASSES&&time-mark.since>=MISSING_MS)ready.push([name,source]);
   else{hold.add(fold(source));if(mark.passes===1)log('iCloud copy: '+name+' is missing from iCloud Drive; its Notepad goes to the '+BIN+' if it stays missing');}
  }
  const count=gone.length+recent.length;
  if(count>RECYCLE_LIMIT||count>1&&count>(synced+recent.length)*RECYCLE_SHARE||gone.length===synced){
   log('iCloud copy: '+gone.length+' of '+synced+' synced copies are missing from iCloud Drive'+(recent.length?' ('+recent.length+' more recycled in the last hour)':'')+'; none of their Notepads were moved to the '+BIN+' (too many at once)');
   for(const [,source]of gone){hold.add(fold(source));missing.add(source);}
   return;
  }
  for(const [name,source]of ready){
   try{await recycle(source);delete state.copies[name];delete state.missing[name];recent.push(time);tally.trashed++;tally.localChanged=true;conflicts.delete(source);fileErrors.delete(source);log('iCloud copy: '+name+' was deleted from iCloud Drive; moved the Notepad to the '+BIN);}
   catch(error){hold.add(fold(source));fileErrors.add(source);report(error);}
  }
 }

 /** Notepads that appear in iCloud Drive/NoteMind and this computer never synced come into the NoteMind folder at the same
  * place. A Notepad already here under that name is synced instead (both kept when they differ). */
 async function importNew(state,tally,addSource,fresh){
  for(const {rel,full,placeholder}of fresh){
   if(placeholder||keyOf(state,rel))continue;   // an evicted one comes in once it has downloaded
   const destination=path.join(notesFolder,rel);
   if(!inside(destination,notesFolder)||!wanted(destination))continue;
   if(exists(destination)){addSource(destination);continue;}
   try{
    await copyOne(full,destination,true);
    const side=await syncSidecars(destination,full,null);
    setEntry(state,rel,{source:destination,fp:await fingerprint(destination,full),sidecars:side.files});
    tally.imported++;tally.localChanged=true;log('iCloud copy: brought in '+rel+' from iCloud Drive');
   }catch(error){report(error);}
  }
 }

 /** Is the place a Notepad was in still there? A drive unplugged or a share offline is not a deletion. */
 const reachable=source=>reported.has(fold(path.resolve(source)))||exists(path.dirname(source))||inside(path.resolve(source),notesFolder)&&exists(notesFolder);

 /** The full pass: deletions made elsewhere, Notepads new in iCloud Drive, then each Notepad here (the NoteMind folder and
  * every one synced before) both ways; copies whose Notepad is gone here are removed; then (on the catch-up) the drafts. */
 function pass(withDrafts){
  if(withDrafts){draftsInFlight++;activity();}
  return serial(async()=>{
   const tally=tallyOf(true);
   if(!copying())return counts(tally);
   if(withDrafts){timers.clearTimeout(draftTimer);draftTimer=null;}
   missing.clear();
   const found=[];let visited=0;
   const walk=async(dir,depth)=>{
    let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
    for(const entry of entries){
     if(++visited>VISIT_LIMIT||entry.name.startsWith('.'))continue;
     const full=path.join(dir,entry.name);
     if(entry.isDirectory()){if(depth<DEPTH_LIMIT&&!/\.assets$/i.test(entry.name)&&!(dir===notesFolder&&WORKING_FOLDERS.has(entry.name.toLowerCase())))await walk(full,depth+1);}
     else if(entry.isFile()&&wanted(full))found.push(full);
    }
   };
   await walk(notesFolder,0);
   try{found.push(...await registeredFiles());}catch(error){report(error);}
   await clearStaleTemporaries(target);
   const state=readState(),sources=new Map(),hold=new Set();
   const addSource=file=>{const abs=path.resolve(file),key=fold(abs);if(!sources.has(key))sources.set(key,abs);};
   for(const {source}of Object.values(state.copies))if(typeof source==='string'&&exists(source)&&wanted(source))addSource(source);
   for(const file of found)addSource(file);
   const fresh=await scanNew(state);
   await recycleDeleted(state,tally,hold,fresh);
   await importNew(state,tally,addSource,fresh);
   await syncFiles([...sources].filter(([key,file])=>!hold.has(key)&&exists(file)).map(([,file])=>file),state,tally);
   for(const [name,entry]of Object.entries(state.copies)){
    const source=entry?.source;
    if(typeof entry?.draft==='string'||typeof source==='string'&&exists(source)&&matches(name,entry))continue;
    if(typeof source==='string'&&!exists(source)&&!reachable(source))continue;   // its folder or drive is not here now: keep the copy
    try{
     const fp=syncedFp(entry),copy=path.join(target,name);
     // Deleted here but changed in iCloud Drive since: keep the copy; the next pass brings it in as a Notepad again.
     if(fp&&inside(copy,target)&&remoteState(copy)==='present'&&await changedSince(copy,fp,'copyMtime')){delete state.copies[name];log('iCloud copy: '+name+' was deleted here but changed in iCloud Drive; kept it');continue;}
     await removeCopy(name);delete state.copies[name];tally.removed++;
    }catch(error){report(error);}
   }
   reported.clear();
   if(withDrafts){const fromDrafts=await copyDrafts(state);tally.copied+=fromDrafts.copied;tally.removed+=fromDrafts.removed;}
   await finish(state,tally);
   return counts(tally);
  }).catch(error=>{report(error);return counts(tallyOf());}).finally(()=>{
   if(withDrafts){draftsInFlight--;}
   lastPass=now();startWatching();schedulePoll();activity();
  });
 }
 /** The catch-up pass (at startup and when turned on), drafts included. */
 const sweep=()=>pass(true);
 /** Look for changes made elsewhere: the same pass without the drafts. */
 const check=()=>pass(false);

 function startWatching(){
  if(disposed||!enabled||watcher||typeof watch!=='function'||!target||!exists(target))return;
  try{
   watcher=watch(target,(_,name)=>{if(name&&/^\..+\.tmp$/i.test(path.basename(String(name))))return;scheduleCheck(watchMs);});
   watcher?.on?.('error',()=>{try{watcher?.close();}catch{}watcher=null;});
  }catch(error){watcher=null;report(error);}
 }
 function stopWatching(){
  try{watcher?.close();}catch{}watcher=null;
  timers.clearTimeout(checkTimer);checkTimer=null;timers.clearTimeout(pollTimer);pollTimer=null;
 }
 function scheduleCheck(ms){
  if(disposed||!enabled)return;
  timers.clearTimeout(checkTimer);
  checkTimer=timers.setTimeout(()=>{checkTimer=null;void check();},ms);
  checkTimer?.unref?.();
 }
 function schedulePoll(){
  if(disposed||!enabled||!pollMs)return;
  timers.clearTimeout(pollTimer);
  pollTimer=timers.setTimeout(()=>{pollTimer=null;void check();},pollMs);
  pollTimer?.unref?.();
 }
 /** The window was focused: look for changes made elsewhere, unless a pass ran a moment ago (or none has yet: startup has its own). */
 const focused=()=>{if(enabled&&!disposed&&lastPass&&now()-lastPass>=FOCUS_GAP_MS)scheduleCheck(1000);};

 /** A Notepad was saved: sync it once saving settles (autosave can save often). */
 function saved(file){
  if(disposed||!enabled||paused()||!file||!wanted(file))return;
  const abs=path.resolve(file);
  conflicts.delete(abs);
  timers.clearTimeout(pending.get(abs));
  const timer=timers.setTimeout(()=>{
   pending.delete(abs);
   void queueFiles([abs]);
  },settleMs);
  timer?.unref?.();
  pending.set(abs,timer);
  activity();
 }

 function queueFiles(files){
  for(const file of files)inFlight.set(file,(inFlight.get(file)||0)+1);
  activity();
  return serial(()=>copyFiles(files)).catch(error=>{
   for(const file of files)fileErrors.add(file);
   report(error);
  }).finally(()=>{
   for(const file of files){
    const count=inFlight.get(file);
    if(count===1)inFlight.delete(file);
    else inFlight.set(file,count-1);
   }
   activity();
  });
 }

 /** Unsaved Notepads only: copy what changed, remove what is gone. */
 function syncDrafts(){
  draftsInFlight++;activity();
  return serial(async()=>{
   if(!copying())return {copied:0,removed:0};
   const state=readState(),result=await copyDrafts(state);
   await writeJson(stateFile,state);
   if(result.copied||result.removed){log('iCloud copy: '+result.copied+' copied, '+result.removed+' removed (drafts)');changedFolder();}
   return result;
  }).catch(error=>{draftReadError=error.message;report(error);if(++draftFailures<=DRAFT_RETRIES)scheduleDrafts(retryDelay(draftFailures));return {copied:0,removed:0};}).finally(()=>{draftsInFlight--;activity();});
 }

 function scheduleDrafts(ms){
  if(disposed||!enabled)return;
  timers.clearTimeout(draftTimer);
  draftTimer=timers.setTimeout(()=>{draftTimer=null;void syncDrafts();},ms);
  draftTimer?.unref?.();
  activity();
 }
 /** The library changed (a draft autosaved, a Notepad renamed, deleted or restored): copy the drafts once it settles. */
 const libraryChanged=()=>scheduleDrafts(settleMs);

 /** Sync what is waiting now (quitting, or the setting turned off), at most FLUSH_LIMIT_MS. */
 async function flush(){
  const files=[...pending.keys()],drafting=!!draftTimer;for(const timer of pending.values())timers.clearTimeout(timer);pending.clear();
  timers.clearTimeout(draftTimer);draftTimer=null;
  if(!files.length&&!drafting)return running;
  let timeout;const limit=new Promise(resolve=>{timeout=setTimeout(resolve,FLUSH_LIMIT_MS);timeout.unref?.();});
  try{await Promise.race([Promise.all([files.length?queueFiles(files):null,drafting?syncDrafts():null]),limit]);}finally{clearTimeout(timeout);}
 }

 async function setEnabled(value){
  value=!!value;
  if(!value){await flush();stopWatching();conflicts.clear();missing.clear();}
  enabled=value;await writeJson(prefsFile,{enabled});activity();
  if(enabled)return sweep();
 }

 /** NoteMind deleted this Notepad: its copy is removed on the next pass even when its folder is gone too. */
 const deleted=file=>{if(typeof file==='string'&&file)reported.add(fold(path.resolve(file)));};

 /** A save's result passes through: a saved Notepad's path is noted for syncing. */
 const afterSave=result=>{if(result&&typeof result.path==='string')saved(result.path);return result;};

 /** Local sync state by original path or draft ID. Fingerprints distinguish older uploads. */
 function status(){
  const files=Object.create(null),drafts=Object.create(null);
  if(!enabled||paused())return {enabled:false,paused:enabled&&paused(),files,drafts};
  const state=readState();
  for(const [name,entry]of Object.entries(state.copies)){
   const destination=path.resolve(target||notesFolder,name);
   if(!target||!inside(destination,target))continue;
   try{
    const {size,mtimeMs}=fsSync.statSync(destination);
    const copy={rel:name.split(path.sep).join('/'),size,mtime:Math.round(mtimeMs)};
    if(entry.source)files[entry.source]=copy;
    else if(entry.draft)drafts[entry.draft]=copy;
   }catch{/* A copy may be absent while iCloud downloads it. */}
  }
  for(const file of fileErrors)files[file]={state:'error',message:'Could not sync this file with iCloud Drive.'};
  for(const file of missing)files[file]={state:'error',message:'Missing from iCloud Drive. Kept here, because many Notepads went missing at once.'};
  for(const [file,message]of conflicts)files[file]={...files[file],state:'conflict',message};
  for(const file of [...pending.keys(),...inFlight.keys()])files[file]={state:'syncing'};
  for(const [id,error]of draftErrors)drafts[id]={state:'error',message:'Could not copy this draft to iCloud Drive: '+String(error).slice(0,180)};
  if(draftReadError&&draftFailures>DRAFT_RETRIES)for(const entry of Object.values(state.copies))if(entry?.draft)drafts[entry.draft]={state:'error',message:'Could not read drafts for iCloud sync: '+String(draftReadError).slice(0,180)};
  return {enabled:true,files,drafts,draftsPending:!!draftTimer||draftsInFlight>0,draftsFailed:draftFailures>DRAFT_RETRIES};
 }

 return {status,saved,afterSave,deleted,libraryChanged,sweep,check,focused,syncDrafts,flush,setEnabled,isEnabled:()=>enabled,isPaused:()=>enabled&&paused(),isAvailable:available,copyName,wanted,target,dispose:()=>{disposed=true;timers.clearTimeout(draftTimer);draftTimer=null;stopWatching();}};
}

module.exports={createICloudCopy,iCloudDriveRoot,libraryDrafts,draftFileName,WORKING_FOLDERS,DRAFTS_FOLDER,POLL_MS,MISSING_MS,DEFER_LIMIT};
