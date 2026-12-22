'use strict';
// Password protection in the app (docs/NM-FORMAT-v2.md section 11): opening a protected .nm or .nmpr, setting, changing and
// removing its password, asking again for a Notepad that lost focus, and locking it eight hours after the password was given.
const path=require('node:path'),nodeFs=require('node:fs'),nodeFsp=require('node:fs/promises'),{createHash}=require('node:crypto');
const seal=require('../archive/nm-seal.cjs'),zip=require('../archive/nm-zip.cjs'),working=require('../archive/nm-working.cjs');

const SWEEP_MS=15000,ACK_MS=20000,BLUR_MS=150;
const nameOf=file=>path.basename(file,path.extname(file));
const lockedError=file=>new seal.SealError('"'+nameOf(file)+'" is locked.','SEAL_LOCKED');

// `ask(info, submit)` shows the password window and resolves to submit's value, or null when it is closed.
// `tell(files)` asks every window to save and close what it shows of these files, and resolves when they have.
// `shown(files)` tells the windows that the password of these files was given again after they locked in place.
function createProtect({ask,tell=async()=>{},told=()=>{},shown=()=>{},nmFiles,notesStore=null,userData,settle=async()=>{},run=job=>job(),log=()=>{},now=()=>Date.now()}){
 const waiting=new Map(),asked=new Set(),copies=new Map();   // copies: salt -> hashes of the PDFs inside, whose app copies go when it locks
 // Salts of protected files locked in place (renderer/protect.js): the key stays for the copies already open, but anything else
 // that opens the same content (the file again, a copy, a duplicate, another note of the project) asks for the password first.
 const away=new Set();
 const originals=()=>path.join(userData(),'PDF Markup','Originals');
 const pictures=()=>path.join(userData(),'Picture Cache');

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
  if(held&&seal.coverOf(target))return;
  const salt=away.size?await seal.sealedId(target):null;
  if(salt&&away.has(salt)&&seal.isUnlocked(salt,now())){
   if(!prompt||!await again(target,salt))throw lockedError(target);
  }
  if(await seal.adopt(target,now())!=='locked')return;
  if(!prompt)throw lockedError(target);
  const key=target.toLowerCase();asked.add(key);
  let job=waiting.get(key);
  if(!job){
   job=ask({mode:'unlock',name:nameOf(target)},async({password})=>await seal.unlock(target,password,{now:now()})?{value:true}:{error:'Wrong password.'}).finally(()=>waiting.delete(key));
   waiting.set(key,job);
  }
  if(!await job)throw lockedError(target);
  const id=await seal.sealedId(target);if(id&&away.delete(id))shown(seal.pathsOf(id));
  await seal.adopt(target,now());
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
  if(!salt)return true;
  if(!await again(target,salt))return false;
  await seal.adopt(target,now());
  return true;
 }

 // ----- set, change, remove -----
 // Everything unsaved goes into the file and its working copy is closed before the file is rewritten.
 async function release(file,sessions){
  await settle(file);
  await nmFiles.recoverer().beforeOpen(file);
  const open=sessions.get(file),session=open||await sessions.open(file);
  if(session.readOnly){if(!open)await session.close();throw Error('This file is open in another window or cannot be changed here. Close it there first.');}
  const result=await session.close({interactive:true});
  if(result?.kept||result?.discarded)throw Error('The unsaved changes of this file could not be written. Nothing was changed.');
  // What is still waiting in a working folder is encrypted with the old password: once that is gone, nobody could read or offer it.
  for(const {folder,state} of working.listWorking(sessions.workRoot)){
   if(!state||path.resolve(state.source.path).toLowerCase()!==file.toLowerCase())continue;
   const [name]=Object.values(await working.openElsewhere(folder));
   if(name)throw Error('"'+name+'" from the project "'+nameOf(file)+'" is open in another program. Close it there first. Nothing was changed.');
   if(working.later(state.changed,state.packed)||state.packing)throw Error('"'+nameOf(file)+'" has unsaved changes from before NoteMind last closed. Recover or discard them first. Nothing was changed.');
  }
 }
 // Told after a password was set, changed or removed (the Open Recent menus show which files are protected).
 const changes=[];
 const forgetUnused=salt=>{if(salt&&!seal.pathsOf(salt).some(file=>/\.(nm|wm|nmpr)$/i.test(file))){seal.forget(salt);copies.delete(salt);away.delete(salt);}};
 async function apply(file,sessions,{password,old}){
  await release(file,sessions);
  const salt=password===null?null:await seal.create(password,{now:now()});
  try{await seal.rewrite(file,salt);}catch(error){forgetUnused(salt);throw error;}
  zip.dropCached(file);
  forgetUnused(old);
  if(salt){
   await notesStore?.seal(file);
   await nodeFsp.rm(pictures(),{recursive:true,force:true}).catch(()=>{});
   await remember(file);
   dropCopies(copies.get(salt));
  }
  for(const listener of changes)try{listener(file);}catch{}
 }
 const chosen=(password,confirm)=>!password?'Enter a password.':password!==confirm?'The passwords do not match.':null;
 // The password window for one file. Resolves to {action:'set'|'change'|'remove'}, or null when nothing was changed.
 async function manage(file){
  if(typeof file!=='string'||!path.isAbsolute(file)||!/\.(nm|wm|nmpr)$/i.test(file))throw Error('Save this as a .nm file or a project first.');
  file=await nodeFsp.realpath(file);
  const project=/\.nmpr$/i.test(file),sessions=project?nmFiles.projectSessions():nmFiles.sessions(),old=await seal.sealedId(file);
  if(!old){
   const ready=project?await require('../archive/nm-project.cjs').sniff(file)==='container':await require('../archive/nm-document.cjs').kind(file)==='v2';
   if(!ready)throw Error('Save this '+(project?'project':'Notepad')+' once before setting a password.');
   return ask({mode:'set',name:nameOf(file)},async({password,confirm})=>{
    const wrong=chosen(password,confirm);if(wrong)return {error:wrong};
    await run(()=>apply(file,sessions,{password,old:null}));return {value:{action:'set'}};
   });
  }
  return ask({mode:'manage',name:nameOf(file)},async({action,current,password,confirm})=>{
   if(action!=='remove'){const wrong=chosen(password,confirm);if(wrong)return {error:wrong};}
   if(!current||!await seal.unlock(file,current,{now:now()}))return {error:'Wrong password.'};
   await run(()=>apply(file,sessions,{password:action==='remove'?null:password,old}));
   return {value:{action:action==='remove'?'remove':'change'}};
  });
 }

 // ----- locking -----
 let locking=null;
 async function lock(salt){
  const covered=seal.pathsOf(salt).filter(file=>/\.(nm|wm|nmpr)$/i.test(file));
  await tell(covered);
  if(!seal.expired(now()).includes(salt))return;   // the password was given again while the windows were saving
  for(const sessions of [nmFiles.sessions(),nmFiles.projectSessions()])for(const session of sessions.list()){
   if(seal.coverOf(session.file)!==salt)continue;
   await settle(session.file);
   // A pack that fails keeps the working copy, still encrypted, for recovery.
   await session.close({interactive:false}).catch(error=>log('protect: '+path.basename(session.file)+' kept for recovery: '+error.message));
  }
  for(const file of covered){await remember(file).catch(()=>{});zip.dropCached(file);}
  dropCopies(copies.get(salt));copies.delete(salt);
  seal.forget(salt);away.delete(salt);
  told();
 }
 function sweep(){
  return locking||=(async()=>{for(const salt of seal.expired(now()))await run(()=>lock(salt)).catch(error=>log('protect: lock failed: '+error.message));})().finally(()=>{locking=null;});
 }
 let timer=null;
 const start=()=>{timer||=setInterval(()=>void sweep(),SWEEP_MS);timer.unref?.();};
 // At quit: app copies of PDFs from protected files go (synchronous, the keys die with the process).
 const stop=()=>{clearInterval(timer);timer=null;for(const hashes of copies.values())dropCopies(hashes);};

 const wasAsked=file=>asked.has(seal.containerOf(file).toLowerCase());

 return {open,isLocked,verify,leave,isAway,wasAsked,manage,sweep,start,stop,onChange:fn=>{changes.push(fn);}};
}

// ----- the app side: the password window and the windows' replies -----
// The app's one instance, for the main process's open and save paths.
let installed=null;
const openFile=(file,options)=>installed?installed.open(file,options):Promise.resolve();
function installProtect({app,BrowserWindow,ipcMain,powerMonitor,nativeTheme,dialog=null,...options}){
 const prompts=new Map(),acks=new Map();let serial=0;
 const parentWindow=()=>{const focused=BrowserWindow.getFocusedWindow();if(focused&&!prompts.has(focused.webContents.id)&&focused.isVisible())return focused;return options.getWindow?.()?.isVisible()?options.getWindow():null;};
 const ask=(info,submit)=>new Promise(resolve=>{
  const parent=parentWindow(),height={unlock:200,set:310,manage:364}[info.mode];
  const window=new BrowserWindow({width:400,height,useContentSize:true,resizable:false,minimizable:false,maximizable:false,fullscreenable:false,show:false,title:'Password',...(parent?{parent,modal:true}:{}),backgroundColor:nativeTheme.shouldUseDarkColors?'#1e1e20':'#f4f3ef',webPreferences:{preload:path.join(__dirname,'..','preload','password-preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,spellcheck:false}});
  const id=window.webContents.id;let done=false;
  const finish=value=>{if(done)return;done=true;prompts.delete(id);if(!window.isDestroyed())window.destroy();resolve(value);};
  prompts.set(id,{info,submit,finish,busy:false});
  window.setMenuBarVisibility(false);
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
 const protect=createProtect({...options,ask,tell,told,shown,userData:()=>app.getPath('userData')});
 ipcMain.handle('password-info',event=>prompts.get(event.sender.id)?.info??null);
 ipcMain.handle('password-submit',async(event,values)=>{
  const job=prompts.get(event.sender.id);if(!job||job.busy)return {};
  job.busy=true;
  try{
   const text=key=>typeof values?.[key]==='string'&&values[key].length<=1024?values[key]:'';
   const result=await job.submit({action:text('action'),current:text('current'),password:text('password'),confirm:text('confirm')});
   if(result.error)return {error:result.error};
   job.finish(result.value);return {};
  }catch(error){return {error:error.message};}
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
 return installed=protect;
}
module.exports={createProtect,installProtect,open:openFile};
