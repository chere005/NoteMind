'use strict';
// Password protection in the app (docs/NM-FORMAT-v2.md section 11): opening a protected .nm or .nmpr, setting, changing and
// removing its password, asking again for a Notepad that lost focus, and locking it eight hours after the password was given.
const path=require('node:path'),nodeFs=require('node:fs'),nodeFsp=require('node:fs/promises'),{createHash}=require('node:crypto');
const seal=require('../archive/nm-seal.cjs'),zip=require('../archive/nm-zip.cjs'),working=require('../archive/nm-working.cjs'),hidden=require('./protected-project.cjs');
const nmDocument=require('../archive/nm-document.cjs'),{fileProbe}=require('./file-presence.cjs');
const {takeStamp}=working,{revisionOfStamp}=require('../archive/nm-revision.cjs'),{rekey}=require('../archive/nm-session.cjs');

const SWEEP_MS=15000,ACK_MS=20000,BLUR_MS=150;
const nameOf=file=>path.basename(file,path.extname(file));
const lockedError=file=>new seal.SealError('"'+nameOf(file)+'" is locked.','SEAL_LOCKED');

// `ask(info, submit)` shows the password window and resolves to submit's value, or null when it is closed.
// `tell(files)` asks every window to save and close what it shows of these files, and resolves when they have.
// `shown(files)` tells the windows that the password of these files was given again after they locked in place.
// `moved(from,to)` follows a project file that took another name (projects.cjs).
// `dismiss(salt)` closes a password window that names a file of this key.
// `relocate(file,stem,follow)` gives a project file another name and runs `follow(to)` (projects.cjs writes it down first), which
// resolves to the warnings of `moved`.
// `workFolders()`: where every window keeps its working copies (projects.cjs).
function createProtect({ask,dismiss=()=>{},tell=async()=>{},told=()=>{},shown=()=>{},nmFiles,notesStore=null,userData,moved=async()=>[],relocate=async(file,stem,follow)=>{const to=await hidden.moveFree(file,stem);if(to!==file)await follow(to);return to;},workFolders=async()=>[],settle=async()=>{},run=job=>job(),log=()=>{},now=()=>Date.now(),retryMs=5000,leftMs=15000,quitMs=1500,late:tellLate=()=>{}}){
 const waiting=new Map(),asked=new Set(),copies=new Map();   // copies: salt -> hashes of the PDFs inside, whose app copies go when it locks
 // Salts of protected files locked in place (renderer/protect.js): the key stays for the copies already open, but anything else
 // that opens the same content (the file again, a copy, a duplicate, another note of the project) asks for the password first.
 const away=new Set();
 const changing=new Map();   // lower-cased path of a file whose password is being set, changed or removed -> {file,revision} at its end
 const moves=new Map();      // lower-cased path a password change took a project from -> {file,id}: where it is now and what tells it from another there
 const pathKey=file=>path.resolve(file).toLowerCase();
 // That end, or null when nothing is changing the file's password.
 const changeOf=file=>changing.get(pathKey(file))||null;
 const absent=file=>{try{nodeFs.lstatSync(file);return false;}catch(error){return error.code==='ENOENT';}};
 const readable=file=>{try{nodeFs.closeSync(nodeFs.openSync(file,'r'));return true;}catch{return false;}};
 // Where to look for a file: where password changes moved it when nothing is at its own path and it is still there, else that path.
 function where(file){
  const move=moves.get(pathKey(file));
  return move?.id&&absent(file)&&seal.identity(move.file)===move.id?move.file:file;
 }
 const idle=async file=>{await changeOf(file);return where(file);};
 const originals=()=>path.join(userData(),'PDF Markup','Originals');
 // The small copies of pictures (picture-cache.cjs), of every window: a copy does not say which file it is from. They are made again when they are needed.
 async function dropPictures(){
  const windows=[userData(),...(await Promise.resolve().then(workFolders).catch(()=>[])).map(folder=>path.dirname(folder))];
  for(const folder of new Map(windows.map(folder=>[pathKey(folder),folder])).values())await nodeFsp.rm(path.join(folder,'Picture Cache'),{recursive:true,force:true}).catch(()=>{});
 }
 if(notesStore)notesStore.dropPictures=dropPictures;

 async function pdfHashes(file){
  const found=[];let archive;
  try{
   archive=await zip.openArchive(file,{legacy:false});
   for(const entry of archive.entries)if(/\.pdf$/i.test(entry.name))found.push(createHash('sha256').update(await zip.readEntry(archive,entry)).digest('hex'));
  }catch(error){log('protect: could not list '+path.basename(file)+': '+error.message);}
  finally{await archive?.close();}
  return found;
 }
 async function remember(file){
  const salt=await seal.sealedId(file);if(!salt||!seal.coverOf(file))return;
  const held=copies.get(salt)||new Set();for(const hash of await pdfHashes(file))held.add(hash);copies.set(salt,held);
 }
 const dropCopies=hashes=>{for(const hash of hashes||[])try{nodeFs.rmSync(path.join(originals(),hash+'.pdf'),{force:true});}catch{}};

 // ----- opening -----
 // Make `file` (a .nm, a .nmpr or a note inside one) readable, asking for its password when needed. `held` accepts a key that
 // has passed its eight hours but is not forgotten yet, for writing what is already open.
 async function open(file,{ask:prompt=true,held=false}={}){
  const target=seal.containerOf(file);
  // A save that may ask does so when the file got another password outside NoteMind.
  if(held&&seal.coverOf(target)&&(!prompt||[null,seal.coverOf(target)].includes(await seal.sealedId(target))))return;
  const salt=away.size?await seal.sealedId(target):null;
  if(salt&&away.has(salt)&&seal.isUnlocked(salt,now())){
   if(!prompt||!await again(target,salt))throw lockedError(target);
  }
  if(await seal.adopt(target,now())!=='locked')return prompt?movedHere(target):undefined;
  if(!prompt)throw lockedError(target);
  const key=target.toLowerCase();asked.add(key);
  let job=waiting.get(key);
  if(!job){
   job=ask({mode:'unlock',name:nameOf(target)},async({password})=>await seal.unlock(target,password,{now:now()})?{value:true}:{error:'Wrong password.'}).finally(()=>{waiting.delete(key);looked.delete(pathKey(target));});
   waiting.set(key,job);
  }
  if(!await job)throw lockedError(target);
  const id=await seal.sealedId(target);if(id&&away.delete(id))shown(seal.pathsOf(id));
  await seal.adopt(target,now());
  await movedHere(target);
  void remember(target).catch(()=>{});
 }
 // The password of a file locked in place, asked once however many requests wait for it; the eight hours start again.
 function again(target,salt){
  const key='verify:'+salt;
  let job=waiting.get(key);
  if(!job){
   job=ask({mode:'unlock',name:nameOf(target)},async({password})=>await seal.unlock(target,password,{now:now()})?{value:true}:{error:'Wrong password.'}).then(ok=>{
    if(ok&&away.delete(salt))shown(seal.pathsOf(salt));
    return !!ok;
   }).finally(()=>waiting.delete(key));
   waiting.set(key,job);
  }
  return job;
 }
 // The window locked these files in place (another tab shown, the tab closed, the window lost focus).
 function leave(files){
  for(const file of Array.isArray(files)?files:[]){
   if(typeof file!=='string'||!path.isAbsolute(file))continue;
   const salt=seal.coverOf(seal.containerOf(file));if(salt)away.add(salt);
  }
 }
 const isAway=file=>{const salt=typeof file==='string'?seal.coverOf(seal.containerOf(file)):null;return !!salt&&away.has(salt);};
 const isLocked=async file=>await seal.adopt(seal.containerOf(file),now())==='locked';
 // A Notepad that lost focus asks for its password again before it is shown (renderer/protect.js). Resolves true when it was
 // given (the eight hours start again) or the file is not protected any more, false when the window was closed.
 async function verify(file){
  if(typeof file!=='string'||!path.isAbsolute(file))throw Error('This Notepad has no file.');
  const target=seal.containerOf(file),salt=/\.(nm|wm|nmpr)$/i.test(target)?await seal.sealedId(target):null;
  if(!salt){
   // Not protected any more. A file that cannot be read does not say so: a tab the eight-hour lock kept has no key left, and stays covered until its file is back.
   if(seal.coverOf(target)||!/\.(nm|wm|nmpr)$/i.test(target)||readable(target))return true;
   throw Error('"'+nameOf(target)+'" cannot be unlocked while its file is not there. Closing this tab can lose its last changes.');
  }
  if(!await again(target,salt))return false;
  await seal.adopt(target,now());
  return true;
 }

 // ----- set, change, remove -----
 // Everything unsaved goes into the file and its working copy is closed before the file is rewritten.
 async function release(file,sessions){
  await settle(file);
  recovered(file,await nmFiles.recoverer().beforeOpen(file));
  const open=sessions.get(file),session=open||await sessions.open(file);
  if(session.readOnly){if(!open)await session.close();throw Error('This file is open in another window or cannot be changed here. Close it there first.');}
  const result=await session.close({interactive:true});
  if(result?.kept||result?.discarded)throw Error('The unsaved changes of this file could not be written. Nothing was changed.');
  await leftovers(file,sessions.workRoot);
 }
 // Text from a crash that a password change put into the file, or beside it. The open tabs show the file from before: they read it again,
 // also when the change itself fails afterwards (renderer/protect.js).
 const texts=new Map();   // lower-cased path -> {into, beside}
 function recovered(file,results){
  const held=texts.get(pathKey(file))||{into:false,beside:[]};
  for(const result of results||[]){if(result?.action==='pack')held.into=true;if(result?.file)held.beside.push(result.file);}
  if(held.into||held.beside.length)texts.set(pathKey(file),held);
 }
 const {documentId}=nmDocument;
 // Whether text left for a file at another path is this file's: it is that very document, and it was moved from there. 'newer' when the file
 // is that document as the text last saw it, 'both' when only one of the two can be said, else null. A copy shares the password and perhaps the id, so nothing is taken
 // while the document is still at that path, or while that can be told later (its drive is away, another program holds it).
 async function movedFrom(state,file,salt,probe){
  const from=state.source.path,asLeft=at=>state.source.size===null?false:working.matchesStamp(at,state.source,{packing:state.packing}).catch(()=>false),idOf=at=>documentId(at).catch(()=>null);
  if((state.profile==='project')!==/\.nmpr$/i.test(file))return null;
  const same=await asLeft(file),own=state.id===await idOf(file);if(!same&&!own)return null;
  const there=await probe(from);
  if(there?there!=='gone':!seal.identity(from))return null;
  if(!there){
   const lock=await seal.sealedId(from);if(lock&&lock!==salt&&!seal.isUnlocked(lock,now()))return 'both';   // it has another password by now, so nobody can tell: this file's password may be the last that reads the text
   const borrowed=!!lock&&!seal.coverOf(from);if(borrowed)seal.cover(from,lock);   // read with its password, for this look only
   try{const id=await idOf(from);if(!id||id===state.id||await asLeft(from))return null;}finally{if(borrowed){zip.dropCached(from);seal.uncover(from);}}
  }
  return same&&own?'newer':'both';
 }
 // What still waits in a working folder, this window's or another's (a process of its own), is encrypted with the old password: once that
 // is gone, nobody could read or offer it. What a crash left in another window's folder is offered here: that window may never open again.
 async function leftovers(file,workRoot){
  const key=pathKey(file),salt=await seal.sealedId(file),own=pathKey(workRoot),roots=new Map([workRoot,...await workFolders()].map(root=>[pathKey(root),root])),probe=fileProbe();
  const refuse=unsaved=>{throw Error('"'+nameOf(file)+'" has unsaved changes '+unsaved+' Nothing was changed.');};
  const unsaved=folder=>{const state=working.readState(folder);return !!state&&(working.later(state.changed,state.packed)||!!state.packing);};
  for(const [at,root] of roots)for(const {folder,state:plain,lock} of working.listWorking(root)){
   // Encrypted with this password: read with it, for this look only.
   const borrowed=!plain&&!!salt&&!seal.coverOf(folder)&&await seal.sealedId(path.join(folder,working.STATE_NAME))===salt;
   if(borrowed)seal.cover(folder,salt);
   try{
    const state=plain||borrowed&&working.readState(folder);if(!state)continue;
    const here=pathKey(state.source.path)===key;
    const moved=here||lock?.live?null:await movedFrom(state,file,salt,probe);
    if(!here&&!moved)continue;
    const [name]=Object.values(await working.openElsewhere(folder));
    if(name)throw Error('"'+name+'" from the project "'+nameOf(file)+'" is open in another program. Close it there first. Nothing was changed.');
    if(lock?.live&&!lock.self){if(unsaved(folder))refuse('in another NoteMind window. Save it there first.');continue;}
    // This window's own were offered before the file was opened.
    if(at!==own||!here)for(const entry of await nmDocument.scan(root,{only:folder})){
     if(!here&&entry.status!=='clean')Object.assign(entry,{held:false,target:file,status:moved,from:entry.state.source.path,state:{...entry.state,source:{...entry.state.source,path:file}}});
     recovered(file,[await nmFiles.recoverer().act(entry)]);
    }
    if(unsaved(folder))refuse('from before NoteMind last closed. Recover or discard them first.');
   }finally{if(borrowed)seal.uncover(folder);}
  }
 }
 // The file was renamed or moved outside NoteMind while it was open, and NoteMind ended before the text typed since was in it. That text waits in
 // a working folder under the old path, encrypted, so nothing could offer it at the start. It is offered before the file is first opened with its
 // password, also when that was given for a copy of it. Each request that opens the file meanwhile waits for the answer.
 const looked=new Map();   // lower-cased path -> that look, until its password is asked for again
 function movedHere(file){
  const salt=seal.coverOf(file),key=pathKey(file);if(!salt)return;
  if(!looked.has(key))looked.set(key,offerMoved(file,salt).catch(error=>log('protect: '+error.message)));
  return looked.get(key);
 }
 async function offerMoved(file,salt){
  const key=pathKey(file),probe=fileProbe();
  for(const root of new Map([nmFiles.sessions().workRoot,...await workFolders()].map(root=>[pathKey(root),root])).values())for(const {folder,state:plain,lock} of working.listWorking(root)){
   if(plain||lock?.live||seal.coverOf(folder)||await seal.sealedId(path.join(folder,working.STATE_NAME))!==salt)continue;
   seal.cover(folder,salt);   // read with this password, for this look only
   try{
    const state=working.readState(folder),moved=state&&pathKey(state.source.path)!==key?await movedFrom(state,file,salt,probe):null;if(!moved)continue;
    for(const entry of await nmDocument.scan(root,{only:folder})){
     if(entry.status==='clean')continue;
     Object.assign(entry,{held:false,target:file,status:moved,from:entry.state.source.path,state:{...entry.state,source:{...entry.state.source,path:file}}});
     await nmFiles.recoverer().act(entry);
    }
   }finally{seal.uncover(folder);}
  }
 }
 // What was left for this file by a crash, or when NoteMind closed, under the password it had then. The password was changed or removed outside
 // NoteMind since, and only the earlier one reads that text: it is asked for, once in a run. The folder then gets the file's password of now and is
 // offered like any other (nm-recovery.cjs). It keeps its own while the file has none: nothing is written in the clear before the user says so.
 const EARLIER_OFF='.earlier-off',askedEarlier=new Set();
 async function underEarlierPassword(file,box){
  const salt=seal.coverOf(file),probe=fileProbe();let id;
  for(const {folder,state:plain,lock} of working.listWorking(nmFiles.sessions().workRoot)){
   if(plain||lock?.live||seal.coverOf(folder)||askedEarlier.has(folder)||nodeFs.existsSync(path.join(folder,EARLIER_OFF)))continue;
   const at=path.join(folder,working.STATE_NAME),held=await seal.sealedId(at);if(!held||held===salt)continue;
   id??=await documentId(file);if(!path.basename(folder).startsWith(id))continue;
   if(!seal.isUnlocked(held,now())){
    askedEarlier.add(folder);
    const choice=await box({type:'question',title:'Unsaved Changes',message:'"'+nameOf(file)+'" may have unsaved changes under its earlier password.',detail:'The password was changed or removed outside NoteMind. What was typed here before that, and is not in the file, can only be read with the password it had then.',buttons:['Enter Password…','Later','Do Not Ask Again'],defaultId:0,cancelId:1,noLink:true});
    if(choice===2)await nodeFsp.writeFile(path.join(folder,EARLIER_OFF),'').catch(error=>log('protect: '+error.message));   // nothing is deleted: it can be the text of a copy
    if(choice!==0||!await ask({mode:'unlock',name:nameOf(file),earlier:true},async({password})=>await seal.unlock(at,password,{now:now()})?{value:true}:{error:'Wrong password.'}))continue;
    seal.uncover(at);
   }
   seal.cover(folder,held);
   const state=working.readState(folder),from=state?.source?.path,here=!!from&&pathKey(from)===pathKey(file);
   if(!from||!here&&await probe(from)!=='gone'){seal.uncover(folder);continue;}   // of a copy, or of a file that can come back
   if(!here)await working.writeState(folder,{...state,source:{...state.source,path:file}});
   if(salt){await rekey(folder,salt);forgetUnused(held);}
  }
 }
 // Text typed after its protected file was gone, or not yet in it then: no file is there to open, so nothing would ask for the password that reads it. The
 // working folder names the file (nm-session.cjs packNow). Asked for at a start, and offered as a new document with that password. A file that is back,
 // or whose drive is away, is left alone: it offers the text itself when it is opened.
 async function offerGone(box){
  const root=nmFiles.sessions().workRoot,probe=require('./file-presence.cjs').fileProbe(),results=[];
  for(const {folder,state:plain,lock} of working.listWorking(root)){
   const at=path.join(folder,working.STATE_NAME),mark=path.join(folder,working.GONE_NAME),file=await nodeFsp.readFile(mark,'utf8').catch(()=>'');
   if(plain||lock?.live||seal.coverOf(folder)||!path.isAbsolute(file)||await probe(file)!=='gone')continue;
   const held=await seal.sealedId(at);if(!held)continue;
   const choice=await box({type:'question',title:'Unsaved Changes',message:'NoteMind kept unsaved changes to "'+nameOf(file)+'".',detail:'The file they belonged to is no longer there. Its password is needed to save them as a new document.',buttons:['Enter Password…','Later','Do Not Ask Again'],defaultId:0,cancelId:1,noLink:true});
   if(choice===2)await nodeFsp.rm(mark,{force:true}).catch(error=>log('protect: '+error.message));   // nothing is deleted: a file that comes back still offers them
   if(choice!==0||!await ask({mode:'unlock',name:nameOf(file)},async({password})=>await seal.unlock(at,password,{now:now()})?{value:true}:{error:'Wrong password.'}))continue;
   const covered=seal.coverOf(file);seal.uncover(at);seal.cover(folder,held);if(!covered)seal.cover(file,held);   // what is saved from it keeps the password
   try{for(const entry of await nmDocument.scan(root,{only:folder}))results.push(await nmFiles.recoverer().act(entry));}
   catch(error){log('protect: '+error.message);}
   finally{seal.uncover(folder);if(!covered)seal.uncover(file);forgetUnused(held);}
  }
  return results;
 }
 nmFiles.onEarlier?.(underEarlierPassword,offerGone);
 // Told after a password was set, changed or removed (the Open Recent menus show which files are protected).
 const changes=[];
 const forgetUnused=salt=>{if(salt&&!seal.pathsOf(salt).some(file=>/\.(nm|wm|nmpr)$/i.test(file))){seal.forget(salt);copies.delete(salt);away.delete(salt);}};
 async function apply(file,sessions,{password,old,before}){
  await release(file,sessions);
  const salt=password===null?null:await seal.create(password,{now:now()});
  await before?.(file);
  try{await seal.rewrite(file,salt);}catch(error){forgetUnused(salt);throw error;}
  // A listing made meanwhile (the folder watcher) holds a working copy of the file as it was: it is not kept. It has no edits in it:
  // the saves in main.cjs and the calls of project-ipc.cjs wait for `changeOf`.
  await sessions.get(file)?.close({discard:true}).catch(error=>log('protect: '+error.message));
  zip.dropCached(file);
  forgetUnused(old);
  let warning=null;
  if(salt){
   // The file is protected by now, so a library that is held does not end the change: what it kept of the file goes as soon as it can.
   await dropPictures();   // also when the library does not know the file
   try{warning=keptText(await notesStore?.seal(file));}
   catch(error){log('protect: '+error.message);sealLater(file);warning=[keptText(error.freed),'The Notepad library was busy: the old versions it keeps of this file are deleted in a moment.'].filter(Boolean).join(' ');}
  }
  return warning;
 }
 const keptText=kept=>kept?.length?kept.map(title=>'"'+title+'"').join(' and ')+(kept.length>1?' were':' was')+' left from an earlier session and never saved. '+(kept.length>1?'They are unsaved Notepads':'It is an unsaved Notepad')+' without a password.':null;
 // Until it works or the app ends: the next start finds it in the library (sealLeft).
 const late=new Map(),sealing=new Set();   // late: timer -> the file it is for
 const track=job=>{const run=job.finally(()=>sealing.delete(run));sealing.add(run);return run;};
 function sealLater(file){
  const timer=setTimeout(()=>{late.delete(timer);void track(sealAgain(file));},retryMs);timer.unref?.();late.set(timer,file);
 }
 async function sealAgain(file){
  // A project's records may still be at the path it had: its move waits for the library too (projects.cjs).
  try{const at=await idle(file);if(await seal.sealedId(at))for(const one of new Set([at,file]))tellLate(keptText(await notesStore.seal(one,{still:at})));
   // It may be in Recently Deleted by now.
   else{const {sealed,freed,error}=await notesStore.sealLeftovers({only:[at,file]});if(sealed||freed.length)tellLate(keptText(freed));if(error)throw error;}
  }
  catch(error){log('protect: '+error.message);if(error.freed?.length)tellLate(keptText(error.freed));if(!stopped)sealLater(file);}
 }
 // At a start: what the library still keeps of protected files (notes-store.cjs sealLeftovers), and again, each time after a longer while, as long as it is
 // held. Nothing waits for it. After `tries` the next start goes on.
 async function sealLeft(wait=leftMs,tries=10){
  if(stopped)return;
  let error;
  await track((async()=>{
   try{const done=await notesStore.sealLeftovers({stopped:()=>stopped});error=done.error;if(done.sealed||done.freed.length)tellLate(keptText(done.freed));}
   catch(failed){error=failed;}
  })());
  if(!error||stopped)return;
  log('protect: '+error.message);
  if(tries>1){leftTimer=setTimeout(()=>void sealLeft(Math.min(wait*2,300000),tries-1),wait);leftTimer.unref?.();}
 }
 // The project file takes another name; the key and everything that held its path follow. Resolves to where the file is.
 function move(file,stem){
  return relocate(file,stem,async to=>{
   moves.set(pathKey(file),{file:to,id:seal.identity(to)});   // before anything waits: a draft may come with the old path from now on
   zip.dropCached(file);
   seal.uncover(file);await seal.adopt(to,now());
   const warnings=await moved(file,to)||[];
   for(const warning of warnings)log('protect: '+warning);
   return warnings;
  });
 }
 // Set, change or remove the password of `target.file`, and give a project the file name that goes with it: neutral while it is
 // protected, its own again when it is not. The name is inside the file whenever the file does not show it, so each step leaves
 // one complete file that has its name. `target.file` follows the file, also when a later step fails.
 async function protection(target,sessions,{password,old,before}){
  const project=/\.nmpr$/i.test(target.file)&&await require('../archive/nm-project.cjs').sniff(target.file)!=='json';
  let warning=null,hide=false,done=false,name=null;
  if(project){
   await release(target.file,sessions);
   const inner=old?await hidden.innerName(target.file):null;
   if(password!==null){
    hide=hidden.shows(target.file,inner);
    name=inner||(hide?hidden.stemOf(target.file):null);
    if(!inner)await hidden.writeName(sessions,target.file,hidden.stemOf(target.file));
   }else if(inner){
    // The file takes its name back first: it is protected with the name inside until the password is off.
    const from=target.file;
    target.file=await move(from,hidden.stemFor(inner,hidden.stemOf(from)));
    try{warning=await apply(target.file,sessions,{password,old});done=true;}
    catch(error){if(target.file!==from)target.file=await move(target.file,hidden.stemOf(from)).catch(()=>target.file);throw error;}
    // A name left inside is ignored once the project is not protected.
    await hidden.writeName(sessions,target.file,null).catch(error=>log('protect: the name inside stays: '+error.code));
   }
  }
  if(!done)warning=await apply(target.file,sessions,{password,old,before});
  // A sync client can put another copy, without the name, in the file's place before it is encrypted.
  if(name){
   try{if(!await hidden.innerName(target.file))await hidden.writeName(sessions,target.file,name);}
   catch(error){hide=false;warning='The file keeps its name: '+error.message;}
  }
  if(hide){
   try{target.file=await move(target.file,hidden.NEUTRAL);}
   catch(error){warning='The file keeps its name: '+error.message;}
  }
  // Keep Both and Save As made a file of its own, as the file was then.
  if(password!==null)for(const file of texts.get(pathKey(target.started))?.beside||[])if(!await seal.sealedId(file)&&nodeFs.existsSync(file))warning=[warning,'"'+nameOf(file)+'" has no password.'].filter(Boolean).join(' ');
  if(password!==null)await remember(target.file).then(()=>dropCopies(copies.get(seal.coverOf(target.file))));
  for(const listener of changes)try{listener(target.file);}catch{}
  return warning;
 }
 const chosen=(password,confirm)=>!password?'Enter a password.':password!==confirm?'The passwords do not match.':null;
 // The name the password window shows: the one inside a protected project that is unlocked, else the file's.
 async function shownName(file){
  if(/\.nmpr$/i.test(file)&&await seal.sealedId(file)&&await seal.adopt(file,now())==='unlocked')return await hidden.innerName(file).catch(()=>null)||nameOf(file);
  return nameOf(file);
 }
 // The password window for one file. Resolves to {action:'set'|'change'|'remove'}, with `file` when the project file took another
 // name, `warning` when it could not and `revision` as told below; null when nothing was changed, or {action:null,file,revision}
 // when only the name or the revision did.
 async function manage(file){
  if(typeof file!=='string'||!path.isAbsolute(file)||!/\.(nm|wm|nmpr)$/i.test(file))throw Error('Save this as a .nm file or a project first.');
  const asked=file,target={file:await nodeFsp.realpath(file)};target.started=target.file;
  const project=/\.nmpr$/i.test(target.file),sessions=project?nmFiles.projectSessions():nmFiles.sessions(),old=await seal.sealedId(target.file);
  const started=target.file;
  if(await working.readOnlyFile(started))throw Error('The password of "'+await shownName(started)+'" was not '+(old?'changed':'set')+' because the file is read only.');
  // A Notepad held open here when the change begins may save over what the change wrote, but not over a version it never saw. The
  // file's revision is told only when its working copy read or wrote that version, or it has the content (size and directory) such
  // a version had just before it was rewritten. Also after a change that failed: the unsaved text went into the file first.
  let held=null,seen=null;
  const known=async file=>{
   const at=held&&await takeStamp(file).catch(()=>null);
   return at&&(held.owns(revisionOfStamp(at))||seen&&at.size===seen.size&&at.directory===seen.directory)?at:null;
  };
  const before=async file=>{seen=await known(file);};
  const told=async()=>{const at=await known(target.file);return at&&revisionOfStamp(at);};
  const done=async(action,values)=>{
   if(!project)held=sessions.get(started)||held;
   const keys=[asked,started].map(pathKey),from=target.file,id=project?seal.identity(from):null;let revision=null;
   const job=run(async()=>{try{return await protection(target,sessions,{...values,before});}finally{revision=await told();}});
   const ended=job.then(()=>{},()=>{}).then(()=>({file:target.file,revision}));
   for(const key of keys)changing.set(key,ended);
   let warning;
   try{warning=await job;}
   finally{
    const now=project?seal.identity(target.file):null;
    for(const move of moves.values())if(id&&move.id===id&&pathKey(move.file)===pathKey(from))Object.assign(move,{file:target.file,id:now});
    for(const key of keys){changing.delete(key);if(target.file!==started)moves.set(key,{file:target.file,id:now});}
   }
   texts.delete(pathKey(started));
   return {value:{action,...(target.file!==started?{file:target.file}:{}),...(warning?{warning}:{}),...(revision?{revision}:{})}};
  };
  const after=async result=>{
   if(result)return result;
   const revision=await told(),into=!!texts.get(pathKey(started))?.into;texts.delete(pathKey(started));
   return target.file!==started||revision||into?{action:null,...(into?{recovered:true}:{}),...(target.file!==started?{file:target.file}:{}),...(revision?{revision}:{})}:null;
  };
  if(!old){
   const ready=project?await require('../archive/nm-project.cjs').sniff(target.file)==='container':await require('../archive/nm-document.cjs').kind(target.file)==='v2';
   if(!ready)throw Error('Save this '+(project?'project':'Notepad')+' once before setting a password.');
   return after(await ask({mode:'set',name:nameOf(target.file)},async({password,confirm})=>{
    const wrong=chosen(password,confirm);if(wrong)return {error:wrong};
    return done('set',{password,old:null});
   }));
  }
  return after(await ask({mode:'manage',name:await shownName(target.file)},async({action,current,password,confirm})=>{
   if(action!=='remove'){const wrong=chosen(password,confirm);if(wrong)return {error:wrong};}
   if(!current||!await seal.unlock(target.file,current,{now:now()}))return {error:'Wrong password.'};
   return done(action==='remove'?'remove':'change',{password:action==='remove'?null:password,old:await seal.sealedId(target.file)});
  },{salt:old}));
 }
 // The New Project window. `create({name,folder,password})` makes the project; resolves to it, or null when the window is closed.
 function newProject({name,folder},create){
  return ask({mode:'create',name,folder},async values=>{
   const chosenName=hidden.checkName(values.name);
   if(values.password&&values.password!==values.confirm)return {error:'The passwords do not match.',field:'confirm'};
   return {value:await create({name:chosenName,folder:values.folder,password:values.password||null})};
  });
 }

 // ----- locking -----
 let locking=null;
 async function lock(salt){
  const old=session=>seal.coverOf(session.file)===salt||seal.coverOf(session.folder)===salt;
  const covered=[...new Set([...seal.pathsOf(salt),...[...nmFiles.sessions().list(),...nmFiles.projectSessions().list()].filter(old).map(session=>path.resolve(session.file).toLowerCase())].filter(file=>/\.(nm|wm|nmpr)$/i.test(file)))];
  // What the windows list again meanwhile shows Unlock instead of asking, also when the password was never asked for here (just set).
  for(const file of covered)asked.add(file.toLowerCase());
  await tell(covered);
  if(!seal.expired(now()).includes(salt))return;   // the password was given again while the windows were saving
  for(const sessions of [nmFiles.sessions(),nmFiles.projectSessions()])for(const session of sessions.list()){
   if(!old(session))continue;
   await settle(session.file);
   // A pack that fails keeps the working copy, still encrypted, for recovery.
   await session.close({interactive:false}).catch(error=>log('protect: '+path.basename(session.file)+' kept for recovery: '+error.message));
  }
  for(const file of covered){await remember(file).catch(()=>{});zip.dropCached(file);}
  dropCopies(copies.get(salt));copies.delete(salt);
  seal.forget(salt);away.delete(salt);
  dismiss(salt);
  told();
 }
 function sweep(){
  return locking||=(async()=>{for(const salt of seal.expired(now()))await run(()=>lock(salt)).catch(error=>log('protect: lock failed: '+error.message));})().finally(()=>{locking=null;});
 }
 let timer=null,leftTimer=null,stopped=false,stopping=null;
 const start=()=>{timer||=setInterval(()=>void sweep(),SWEEP_MS);timer.unref?.();};
 // At quit: app copies of PDFs from protected files go (synchronous, the keys die with the process).
 // What still waits for the library is tried once more. Resolves when nothing of it writes any more, or after `quitMs`: the library can be held for much
 // longer, and what is cut short then is found at the next start.
 const stop=()=>stopping||=(()=>{
  stopped=true;clearInterval(timer);clearTimeout(leftTimer);timer=null;const files=new Set(late.values());for(const later of late.keys())clearTimeout(later);late.clear();
  for(const hashes of copies.values())dropCopies(hashes);
  for(const file of files)void track(sealAgain(file));
  let bound;return Promise.race([Promise.all(sealing),new Promise(resolve=>{bound=setTimeout(resolve,quitMs);})]).then(()=>{},()=>{}).finally(()=>clearTimeout(bound));
 })();

 const wasAsked=file=>asked.has(seal.containerOf(file).toLowerCase());
 // The password window for this file is open now.
 const isAsking=file=>waiting.has(seal.containerOf(file).toLowerCase());

 return {open,idle,where,changeOf,isLocked,verify,leave,isAway,wasAsked,isAsking,manage,newProject,sweep,sealLeft,start,stop,onChange:fn=>{changes.push(fn);}};
}

// ----- the app side: the password window and the windows' replies -----
// The app's one instance, for the main process's open and save paths.
let installed=null;
const openFile=(file,options)=>installed?installed.open(file,options):Promise.resolve();
const newProject=(info,create)=>installed.newProject(info,create);
const changeOf=file=>installed?installed.changeOf(file):null;
const where=file=>installed?installed.where(file):file;
const idle=async file=>installed?installed.idle(file):file;
const dialogParent=fallback=>installed?.dialogParent(fallback)??fallback;
function installProtect({app,BrowserWindow,ipcMain,powerMonitor,nativeTheme,dialog=null,...options}){
 const prompts=new Map(),acks=new Map();let serial=0;
 const parentWindow=()=>{const focused=BrowserWindow.getFocusedWindow();if(focused&&!prompts.has(focused.webContents.id)&&focused.isVisible())return focused;return options.getWindow?.()?.isVisible()?options.getWindow():null;};
 const ask=(info,submit,{salt=null}={})=>new Promise(resolve=>{
  // One New Project window at a time (a Mac's menu works while it is open).
  const already=info.mode==='create'&&[...prompts.values()].find(job=>job.info.mode==='create');
  if(already){already.window.focus();return resolve(null);}
  const parent=parentWindow(),creating=info.mode==='create',height={unlock:200,set:310,manage:364,create:404}[info.mode];
  const window=new BrowserWindow({width:creating?480:400,height,useContentSize:true,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,show:false,title:creating?'New Project':'Password',...(parent?{parent,modal:true}:{}),backgroundColor:nativeTheme.shouldUseDarkColors?'#1e1e20':'#f4f3ef',webPreferences:{preload:path.join(__dirname,'..','preload','password-preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,spellcheck:false}});
  const id=window.webContents.id;let done=false;
  const finish=value=>{if(done)return;done=true;prompts.delete(id);if(!window.isDestroyed())window.destroy();resolve(value);};
  prompts.set(id,{info,submit,finish,window,salt,folder:info.folder,busy:false});
  window.setMenuBarVisibility(false);
  // Like Cancel, the title bar does nothing while the window is working: the caller has to hear how it ended.
  window.on('close',event=>{if(prompts.get(id)?.busy)event.preventDefault();});
  window.on('closed',()=>finish(null));
  window.once('ready-to-show',()=>window.show());
  window.loadFile(path.join(__dirname,'..','renderer','password.html')).catch(()=>finish(null));
 });
 const tell=async files=>{
  if(!files.length)return;
  await Promise.all(BrowserWindow.getAllWindows().filter(window=>!window.isDestroyed()&&!prompts.has(window.webContents.id)&&/index\.html/.test(window.webContents.getURL())).map(window=>new Promise(resolve=>{
   const id=++serial,timer=setTimeout(()=>{acks.delete(id);resolve();},ACK_MS);
   acks.set(id,{sender:window.webContents.id,done:()=>{clearTimeout(timer);acks.delete(id);resolve();}});
   window.webContents.send('protect:lock',{id,files});
  })));
 };
 const told=()=>{for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed())window.webContents.send('protect:locked');};
 const shown=files=>{for(const window of BrowserWindow.getAllWindows())if(!window.isDestroyed()&&/index\.html/.test(window.webContents.getURL()))window.webContents.send('protect:shown',files);};
 // A window at work is closed when its answer is refused; an answer that succeeds ends as usual.
 const dismiss=salt=>{for(const job of [...prompts.values()])if(job.salt===salt){if(job.busy)job.dismissed=true;else job.finish(null);}};
 const protect=createProtect({...options,ask,dismiss,tell,told,shown,userData:()=>app.getPath('userData')});
 ipcMain.handle('password-info',event=>prompts.get(event.sender.id)?.info??null);
 // New Project's Choose button. The folder is held here; the window only shows it.
 ipcMain.handle('password-folder',async event=>{
  const job=prompts.get(event.sender.id);if(!job||job.busy||job.info.mode!=='create')return null;
  job.busy=true;
  try{
   const picked=await dialog.showOpenDialog(job.window,{title:'Project Folder',defaultPath:job.folder,properties:['openDirectory','createDirectory']});
   if(!picked.canceled&&picked.filePaths[0])job.folder=picked.filePaths[0];
   return job.folder;
  }finally{job.busy=false;}
 });
 ipcMain.handle('password-submit',async(event,values)=>{
  const job=prompts.get(event.sender.id);if(!job||job.busy)return {};
  job.busy=true;
  const refused=answer=>{if(!job.dismissed)return answer;job.finish(null);return {};};
  try{
   // A value that is too long is refused, never read as empty: an empty password would create an unprotected project.
   if(Object.values(values||{}).some(value=>typeof value==='string'&&value.length>1024))return refused({error:'Use at most 1024 characters.'});
   const text=key=>typeof values?.[key]==='string'?values[key]:'';
   const result=await job.submit({action:text('action'),current:text('current'),password:text('password'),confirm:text('confirm'),...(job.info.mode==='create'?{name:text('name'),folder:job.folder}:{})});
   if(result.error)return refused({error:result.error,field:result.field});
   job.finish(result.value);return {};
  }catch(error){return refused({error:error.message});}
  finally{job.busy=false;}
 });
 ipcMain.handle('password-cancel',event=>{const job=prompts.get(event.sender.id);if(job&&!job.busy)job.finish(null);});
 ipcMain.handle('protect-locked',(event,id)=>{const ack=acks.get(id);if(ack&&ack.sender===event.sender.id)ack.done();});
 ipcMain.handle('protect-manage',(_,file)=>protect.manage(file));
 ipcMain.handle('protect-verify',(_,file)=>protect.verify(file));
 ipcMain.handle('protect-leave',(_,files)=>protect.leave(files));
 // A NoteMind window that loses focus tells its page, which locks the protected Notepads it shows (renderer/protect.js). Focus
 // that moves to the password window, to a file or message dialog of the app, or to the window's own drawing window on a pen
 // display (`companion`) does not count.
 let dialogs=0;
 if(dialog)for(const name of ['showOpenDialog','showSaveDialog','showMessageBox']){
  const original=dialog[name];if(typeof original!=='function')continue;
  dialog[name]=async function(...args){dialogs++;try{return await original.apply(this,args);}finally{dialogs--;}};
 }
 const blurred=window=>{
  if(!window||window.isDestroyed()||prompts.has(window.webContents.id))return;
  setTimeout(()=>{
   if(window.isDestroyed()||window.isFocused()||dialogs>0||!/index\.html/.test(window.webContents.getURL()))return;
   const focused=BrowserWindow.getFocusedWindow();
   if(focused&&(prompts.has(focused.webContents.id)||options.companion?.(focused,window)))return;
   window.webContents.send('protect:blur');
  },BLUR_MS);
 };
 app.on('browser-window-blur',(_,window)=>blurred(window));
 app.whenReady().then(()=>{powerMonitor().on('resume',()=>void protect.sweep());protect.start();});
 app.on('will-quit',()=>protect.stop());
 // The password window that is open, else `fallback`: a dialog on the window under it could not be reached.
 protect.dismiss=dismiss;
 protect.dialogParent=fallback=>[...prompts.values()].reverse().find(job=>!job.window.isDestroyed()&&job.window.isVisible())?.window||fallback;
 return installed=protect;
}
module.exports={createProtect,installProtect,open:openFile,newProject,changeOf,where,idle,dialogParent};
