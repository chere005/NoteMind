// Sync Notepads with iCloud Drive: two-way sync between NoteMind's Notepads and iCloud Drive/NoteMind, so a Mac and a PC
// signed in to the same iCloud Drive keep the same Notepads. Each Notepad NoteMind saves, and every Notepad in the NoteMind
// folder, is copied there in the same folders. A copy changed on another computer is brought back into its original when
// the original has not changed since the last sync (an open Notepad without unsaved edits reloads). When both changed, or
// the Notepad is open with unsaved edits, neither is overwritten: the iCloud version is saved beside the original as
// "Name (iCloud).ext", an ordinary Notepad from then on, and the conflict is logged and shown beside the filename. A Notepad
// that appears in iCloud Drive/NoteMind comes into the NoteMind folder at the same place (never over an existing file). A
// copy deleted elsewhere moves its unchanged original to the Recycle Bin / Trash, never a permanent delete (nothing happens
// without iCloud Drive, an evicted ".Name.ext.icloud" placeholder counts as present, and when many go missing at once none
// are moved); a Notepad deleted here removes its copy. Unsaved Notepads (drafts kept only in the app's library) are copied
// one way, by title, into iCloud Drive/NoteMind/Drafts: Drafts never comes back. What was synced, with a fingerprint of the
// content last synced (size, time, SHA-256), is per computer in the app's data folder. Remote changes are noticed by
// watching the folder, every couple of minutes, when the window is focused and at startup. Off until turned on
// (File > Sync Notepads with iCloud Drive).
'use strict';
const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');

const NOTE_EXTENSIONS=new Set(['.nm','.wm','.md','.txt','.py']);
/** NoteMind's own working folders inside the NoteMind folder: never Notepads. */
const WORKING_FOLDERS=new Set(['asset sources','backups','devices','image search work','installation backups','pdf markup']);
const SETTLE_MS=8000,FLUSH_LIMIT_MS=15000,VISIT_LIMIT=20000,DEPTH_LIMIT=10;
/** Where unsaved Notepads' copies go, inside the copied folder. */
const DRAFTS_FOLDER='Drafts',NAME_BYTES=120,DRAFT_RETRY_MS=30000,DRAFT_RETRIES=5;
/** Looking for changes made elsewhere: after the folder settles, every couple of minutes, on focus at most this often. */
const WATCH_SETTLE_MS=4000,POLL_MS=120000,FOCUS_GAP_MS=30000;
/** More originals than this to recycle in one pass (or more than this share of the synced ones) looks like iCloud, not a person: recycle none. */
const RECYCLE_LIMIT=3,RECYCLE_SHARE=0.2;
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
 * rewritten or recycled. `trash(file)` moves a file or folder to the Recycle Bin / Trash; without it nothing is recycled.
 * `watch(dir, listener)` watches the copied folder recursively; `pollMs` looks again that often (0: never).
 */
function createICloudCopy({home,notesFolder,target,iCloudRoot=target?path.dirname(target):null,prefsFile,stateFile,drafts=async()=>[],registeredFiles=async()=>[],openState=()=>null,trash=null,onPulled=()=>{},onLocal=()=>{},onChange=()=>{},onActivity=()=>{},log=()=>{},now=()=>Date.now(),settleMs=SETTLE_MS,retryMs=DRAFT_RETRY_MS,watch=null,watchMs=WATCH_SETTLE_MS,pollMs=0,timers={setTimeout,clearTimeout}}={}){
 if(!home||!notesFolder||!prefsFile||!stateFile)throw Error('iCloud copy needs its folders.');
 let enabled=readJson(prefsFile)?.enabled===true;
 const pending=new Map(),inFlight=new Map(),fileErrors=new Set(),draftErrors=new Set(),conflicts=new Map(),missing=new Set();
 let running=Promise.resolve(),disposed=false,draftTimer=null,draftFailures=0,draftsInFlight=0,watcher=null,checkTimer=null,pollTimer=null,lastPass=0;
 const activity=()=>{try{onActivity();}catch{}};

 function readJson(file){try{return JSON.parse(fsSync.readFileSync(file,'utf8'));}catch{return null;}}
 async function writeJson(file,value){await fs.mkdir(path.dirname(file),{recursive:true});const temp=file+'.'+crypto.randomUUID()+'.tmp';await fs.writeFile(temp,JSON.stringify(value)+'\n');await fs.rename(temp,file);}
 /** What this computer synced, by path inside the target: {source, fp} or {draft}. fp is the content last synced: {size,
  * sha256, mtime (the original's), copyMtime (the copy's)}. An entry without fp (made before two-way sync) is never pulled
  * or recycled: its first pass makes the original the baseline. Kept in the app's data, never in the copied folder. */
 const readState=()=>{const state=readJson(stateFile);return state&&typeof state.copies==='object'&&state.copies?state:{copies:{}};};
 const syncedFp=entry=>entry&&typeof entry.fp?.sha256==='string'&&Number.isFinite(entry.fp.size)?entry.fp:null;

 const available=()=>!!target&&!!iCloudRoot&&fsSync.existsSync(iCloudRoot);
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
 function conflictPath(abs){
  const ext=path.extname(abs),base=path.basename(abs,ext);
  for(let n=1;n<1000;n++){const file=path.join(path.dirname(abs),base+(n>1?' (iCloud '+n+')':' (iCloud)')+ext);if(!exists(file)&&remoteState(path.join(target,copyName(file)))==='gone')return file;}
  throw Error('No free name beside '+abs);
 }

 /** One pass's results, and the Notepads here it touched. */
 const tallyOf=()=>({copied:0,removed:0,pulled:0,imported:0,trashed:0,conflicts:0,pulledFiles:new Set(),localChanged:false});
 const counts=tally=>({copied:tally.copied,removed:tally.removed,pulled:tally.pulled,imported:tally.imported,trashed:tally.trashed,conflicts:tally.conflicts});

 /** Both changed (or the Notepad is open with unsaved edits): keep the original as it is and save the iCloud version beside it. */
 async function keepBoth(copy,abs,state,tally){
  const file=conflictPath(abs);
  await copyOne(copy,file,true);await carrySidecars(copy,file);
  conflicts.set(abs,path.basename(file));tally.conflicts++;tally.localChanged=true;
  log('iCloud copy: '+copyName(abs)+' changed here and in iCloud Drive; the iCloud version was kept as '+path.basename(file));
  await syncNote(file,state,tally);
 }
 /** Changed in iCloud Drive only: write the copy into the original (atomically, keeping the copy's time so nothing goes back). */
 async function pull(copy,abs,name,state,tally){
  await copyOne(copy,abs,true);await carrySidecars(copy,abs);
  state.copies[name]={source:abs,fp:await fingerprint(abs,copy)};
  tally.pulled++;tally.pulledFiles.add(abs);tally.localChanged=true;fileErrors.delete(abs);
  log('iCloud copy: brought back '+name+' from iCloud Drive');
 }

 /** Sync one Notepad that is here: bring back a copy changed elsewhere, keep both when both changed, else copy it out. */
 async function syncNote(file,state,tally){
  const abs=path.resolve(file),name=copyName(abs),copy=path.join(target,name),known=state.copies[name],mine=known?.source===abs,fp=mine?syncedFp(known):null;
  const remote=remoteState(copy),here=fp?await changedSince(abs,fp,'mtime'):true;
  let push=true,force=false;
  if(remote==='evicted'){if(!fp||!here){fileErrors.delete(abs);return;}}   // not on this Mac now: nothing to compare until iCloud brings it back
  else if(remote==='present'){
   if(fp){
    if(await changedSince(copy,fp,'copyMtime')){
     if(!here&&openState(abs)!=='dirty'){await pull(copy,abs,name,state,tally);return;}
     await keepBoth(copy,abs,state,tally);force=true;
    }else if(!here)push=false;   // neither side changed
   }else if(!mine&&!await sameContent(abs,copy)){await keepBoth(copy,abs,state,tally);force=true;}   // never synced from here: what is there is kept
   // An entry from before two-way sync (no fingerprint): the original wins, as it always did.
  }
  let wrote=false;
  if(push)wrote=await copyOne(abs,copy,force);
  wrote=await carrySidecars(abs,copy)||wrote;
  state.copies[name]={source:abs,fp:wrote||!fp?await fingerprint(abs,copy):fp};
  if(wrote)tally.copied++;
  fileErrors.delete(abs);
 }

 async function removeCopy(name){
  const destination=path.join(target,name);
  if(!inside(destination,target))return;
  await fs.rm(destination,{force:true});await fs.rm(placeholderOf(destination),{force:true});
  if(path.extname(name).toLowerCase()==='.md')for(const folder of markdownFolders(name))await fs.rm(path.join(path.dirname(destination),folder),{recursive:true,force:true});
 }
 /** Deleted elsewhere: the original (and a Markdown file's companion folders) goes to the Recycle Bin / Trash. */
 async function recycle(abs){
  await trash(abs);
  if(path.extname(abs).toLowerCase()==='.md')for(const folder of markdownFolders(abs)){const full=path.join(path.dirname(abs),folder);if(exists(full))await trash(full);}
 }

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
  for(const file of new Set(files)){
   const abs=path.resolve(file);
   try{if(wanted(abs)&&exists(abs))await syncNote(abs,state,tally);}
   catch(error){fileErrors.add(abs);report(error);}
  }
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
  if(!enabled||!available())return 0;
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
  try{list=await drafts();draftFailures=0;draftErrors.clear();}catch(error){report(error);if(++draftFailures<=DRAFT_RETRIES)scheduleDrafts(retryMs);return {copied,removed};}
  const taken=new Set(Object.entries(state.copies).filter(([,entry])=>typeof entry?.source==='string').map(([name])=>name.toLowerCase())),current=new Set();
  list=[...(Array.isArray(list)?list:[])].filter(d=>d&&typeof d.id==='string'&&typeof d.file==='string').sort((a,b)=>String(a.created||'').localeCompare(String(b.created||''))||a.id.localeCompare(b.id));
  for(const draft of list){
   const base=draftFileName(draft.title);let name,n=1;
   do{name=path.join(DRAFTS_FOLDER,(n>1?base+' '+n:base)+'.nm');n++;}while(taken.has(name.toLowerCase()));
   taken.add(name.toLowerCase());current.add(name);
   try{if(await copyOne(draft.file,path.join(target,name)))copied++;state.copies[name]={draft:draft.id};}catch(error){draftErrors.add(draft.id);report(error);}
  }
  for(const [name,entry]of Object.entries(state.copies)){
   if(typeof entry?.draft!=='string'||current.has(name))continue;
   try{await removeCopy(name);delete state.copies[name];removed++;}catch(error){report(error);}
  }
  return {copied,removed};
 }

 /** Copies this computer synced that are gone from iCloud Drive were deleted elsewhere: recycle their originals when unchanged
  * here (changed ones are copied out again). Not while iCloud Drive/NoteMind itself is missing, not for one open in NoteMind
  * (it waits until closed), and none at all when too many go at once or every synced copy is gone: iCloud can make files look missing. */
 async function recycleDeleted(state,tally,hold){
  if(!trash||!exists(target))return;
  const gone=[];let synced=0;
  for(const [name,entry]of Object.entries(state.copies)){
   const source=entry?.source,fp=syncedFp(entry);
   if(typeof source!=='string'||!fp)continue;
   synced++;
   if(!exists(source)||copyName(source)!==name||!wanted(source)||remoteState(path.join(target,name))!=='gone')continue;
   try{if(await changedSince(source,fp,'mtime'))continue;}catch(error){report(error);continue;}
   if(openState(source)){hold.add(source);continue;}
   gone.push([name,source]);
  }
  if(!gone.length)return;
  if(gone.length>RECYCLE_LIMIT||gone.length>1&&gone.length>synced*RECYCLE_SHARE||gone.length===synced){
   log('iCloud copy: '+gone.length+' of '+synced+' synced copies are missing from iCloud Drive; none of their Notepads were moved to the '+BIN+' (too many at once)');
   for(const [,source]of gone){hold.add(source);missing.add(source);}
   return;
  }
  for(const [name,source]of gone){
   try{await recycle(source);delete state.copies[name];tally.trashed++;tally.localChanged=true;conflicts.delete(source);fileErrors.delete(source);log('iCloud copy: '+name+' was deleted from iCloud Drive; moved the Notepad to the '+BIN);}
   catch(error){hold.add(source);fileErrors.add(source);report(error);}
  }
 }

 /** Notepads that appear in iCloud Drive/NoteMind and this computer never synced come into the NoteMind folder at the same
  * place. Not hidden files, temporaries, placeholders, NoteMind's working folders, picture folders or Drafts. A Notepad already
  * here under that name is synced instead (both kept when they differ). */
 async function importNew(state,tally,sources){
  if(!exists(target))return;
  const known=new Set(Object.keys(state.copies).map(name=>name.toLowerCase()));let visited=0;
  const walk=async(dir,depth)=>{
   let entries;try{entries=await fs.readdir(dir,{withFileTypes:true});}catch{return;}
   const companions=new Set(entries.filter(e=>e.isFile()&&/\.md$/i.test(e.name)).flatMap(e=>markdownFolders(e.name)).map(name=>name.toLowerCase()));
   for(const entry of entries){
    if(++visited>VISIT_LIMIT||entry.name.startsWith('.')||/\.tmp$/i.test(entry.name))continue;
    const full=path.join(dir,entry.name),lower=entry.name.toLowerCase();
    if(entry.isDirectory()){if(depth<DEPTH_LIMIT&&!/\.assets$/i.test(entry.name)&&!companions.has(lower)&&!(dir===target&&(WORKING_FOLDERS.has(lower)||lower===DRAFTS_FOLDER.toLowerCase())))await walk(full,depth+1);continue;}
    const rel=path.relative(target,full);
    if(!entry.isFile()||!isNote(full)||known.has(rel.toLowerCase()))continue;
    const destination=path.join(notesFolder,rel);
    if(!inside(destination,notesFolder)||!wanted(destination))continue;
    if(exists(destination)){sources.add(destination);continue;}
    try{
     await copyOne(full,destination,true);await carrySidecars(full,destination);
     state.copies[rel]={source:destination,fp:await fingerprint(destination,full)};known.add(rel.toLowerCase());
     tally.imported++;tally.localChanged=true;log('iCloud copy: brought in '+rel+' from iCloud Drive');
    }catch(error){report(error);}
   }
  };
  await walk(target,0);
 }

 /** The full pass: deletions made elsewhere, Notepads new in iCloud Drive, then each Notepad here (the NoteMind folder and
  * every one synced before) both ways; copies whose Notepad is gone here are removed; then (on the catch-up) the drafts. */
 function pass(withDrafts){
  if(withDrafts){draftsInFlight++;activity();}
  return serial(async()=>{
   const tally=tallyOf();
   if(!enabled||!available())return counts(tally);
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
   const state=readState(),sources=new Set(found.map(file=>path.resolve(file))),hold=new Set();
   for(const {source}of Object.values(state.copies))if(typeof source==='string'&&exists(source)&&wanted(source))sources.add(source);
   await recycleDeleted(state,tally,hold);
   await importNew(state,tally,sources);
   await syncFiles([...sources].filter(file=>!hold.has(file)&&exists(file)),state,tally);
   for(const [name,entry]of Object.entries(state.copies)){
    const source=entry?.source;
    if(typeof entry?.draft==='string'||typeof source==='string'&&exists(source)&&copyName(source)===name)continue;
    try{
     const fp=syncedFp(entry),copy=path.join(target,name);
     // Deleted here but changed in iCloud Drive since: keep the copy; the next pass brings it in as a Notepad again.
     if(fp&&inside(copy,target)&&remoteState(copy)==='present'&&await changedSince(copy,fp,'copyMtime')){delete state.copies[name];log('iCloud copy: '+name+' was deleted here but changed in iCloud Drive; kept it');continue;}
     await removeCopy(name);delete state.copies[name];tally.removed++;
    }catch(error){report(error);}
   }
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
  if(disposed||!enabled||!file||!wanted(file))return;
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
   if(!enabled||!available())return {copied:0,removed:0};
   const state=readState(),result=await copyDrafts(state);
   await writeJson(stateFile,state);
   if(result.copied||result.removed){log('iCloud copy: '+result.copied+' copied, '+result.removed+' removed (drafts)');changedFolder();}
   return result;
  }).catch(error=>{report(error);return {copied:0,removed:0};}).finally(()=>{draftsInFlight--;activity();});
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

 /** A save's result passes through: a saved Notepad's path is noted for syncing. */
 const afterSave=result=>{if(result&&typeof result.path==='string')saved(result.path);return result;};

 /** Local sync state by original path or draft ID. Fingerprints distinguish older uploads. */
 function status(){
  const files=Object.create(null),drafts=Object.create(null);
  if(!enabled)return {enabled:false,files,drafts};
  for(const [name,entry]of Object.entries(readState().copies)){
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
  for(const [file,name]of conflicts)files[file]={...files[file],state:'conflict',message:'Changed here and in iCloud Drive. The iCloud version was kept as “'+name+'”.'};
  for(const file of [...pending.keys(),...inFlight.keys()])files[file]={state:'syncing'};
  for(const id of draftErrors)drafts[id]={state:'error',message:'Could not copy this draft to iCloud Drive.'};
  return {enabled:true,files,drafts,draftsPending:!!draftTimer||draftsInFlight>0,draftsFailed:draftFailures>DRAFT_RETRIES};
 }

 return {status,saved,afterSave,libraryChanged,sweep,check,focused,syncDrafts,flush,setEnabled,isEnabled:()=>enabled,isAvailable:available,copyName,wanted,target,dispose:()=>{disposed=true;timers.clearTimeout(draftTimer);draftTimer=null;stopWatching();}};
}

module.exports={createICloudCopy,iCloudDriveRoot,libraryDrafts,draftFileName,WORKING_FOLDERS,DRAFTS_FOLDER,POLL_MS};
