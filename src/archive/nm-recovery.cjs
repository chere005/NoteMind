'use strict';
// Recovery of working copies left behind by a crash or a quit that could not finish (docs/NM-FORMAT-v2.md section 7.4), through
// the dialogs NoteMind already uses (a message box with buttons, a save dialog). Classification and settling are
// nm-document.scan / settle; this module only asks.
//   clean      nothing was lost: the folder is deleted without a word
//   newer      the .nm is as the working copy last saw it: offer the unsaved changes (as a new document when the .nm is read only)
//   both       the .nm changed too: ask, and keep both when the user wants
//   orphan     the .nm is gone: offer the working copy as a recovered document
//   unreadable left where it is for manual recovery
const fs=require('./nm-seal.cjs').fs,path=require('node:path');
const nmdoc=require('./nm-document.cjs'),working=require('./nm-working.cjs'),seal=require('./nm-seal.cjs'),{exportWorkingCopy,keyOf}=require('./nm-session.cjs');
const nameOf=entry=>path.basename(entry.state?.source?.path||'Untitled.nm').replace(/\.(nm|wm|nmpr)$/i,'');
function createRecovery({workRoot,dialog,getWindow=()=>null,log=()=>{},defaultFolder=()=>require('node:os').homedir(),alive}={}){
 let queue=Promise.resolve();
 const serial=run=>{const next=queue.then(run,run);queue=next.then(()=>{},()=>{});return next;};
 const parent=()=>{const window=getWindow();return window&&!window.isDestroyed?.()?window:null;};
 const box=async options=>{const window=parent(),result=window?await dialog.showMessageBox(window,options):await dialog.showMessageBox(options);return result.response;};
 async function keepBoth(entry){
  const source=entry.state.source.path,ext=path.extname(source)||'.nm',target=path.join(path.dirname(source),nameOf(entry)+' (recovered)'+(ext.toLowerCase()==='.wm'?'.nm':ext));
  const saved=await exportWorkingCopy({folder:entry.folder,state:entry.state,target,removed:entry.state.removed||[]});
  await nmdoc.settle(entry,'discard');return saved;
 }
 // Save what a working copy holds as a new document. null: the panel was cancelled.
 async function saveAs(entry){
  const folder=fs.existsSync(path.dirname(entry.state.source.path))?path.dirname(entry.state.source.path):defaultFolder();
  const ext=entry.state?.profile==='project'?'nmpr':'nm';
  const picked=await dialog.showSaveDialog(parent(),{title:'Save Recovered Document',defaultPath:path.join(folder,nameOf(entry)+' (recovered).'+ext),filters:[{name:'NoteMind',extensions:[ext]}]});
  if(picked.canceled||!picked.filePath)return null;
  const saved=await exportWorkingCopy({folder:entry.folder,state:entry.state,target:picked.filePath,removed:entry.state.removed||[]});
  await nmdoc.settle(entry,'discard');return saved;
 }
 // The changes cannot go into their file. They are offered as a new document, and stay here until they are saved or discarded.
 async function elsewhere(entry,why,{discard=true,later='Later'}={}){
  const buttons=['Save As…',...(discard?['Discard']:[]),later];
  for(;;){
   const choice=buttons[await box({type:'warning',title:'Unsaved Changes',message:'The unsaved changes to "'+nameOf(entry)+'" are not in its file.',detail:why+' Save them as a new document?'+(discard?'':' NoteMind keeps them and offers them again at the next start.'),buttons,defaultId:0,cancelId:buttons.length-1,noLink:true})];
   if(choice==='Discard'){await nmdoc.settle(entry,'discard');return {action:'discard'};}
   if(choice!=='Save As…')return {action:'later'};
   try{const file=await saveAs(entry);if(file)return {action:'saved',file};}catch(error){log('Recovery: '+error.message);why='They could not be saved there ('+error.message+').';}
  }
 }
 const reasonOf=error=>['EPERM','EACCES','EROFS','FILE_READ_ONLY'].includes(error.code)?'The file is read only, or NoteMind may not change it.':'They could not be saved into it ('+error.message+').';
 // Into the file, or elsewhere when the disk refuses it: a note is never left unable to open because its changes cannot be written.
 // Neither: the file has a password that was not entered, or no longer holds what the changes need. They stay, and the reason is told.
 async function refused(entry,error){
  log('Recovery: '+error.message);
  await box({type:'warning',title:'Unsaved Changes',message:'The unsaved changes to "'+nameOf(entry)+'" could not be used.',detail:error.message+' NoteMind keeps them and offers them again.',buttons:['OK'],defaultId:0,cancelId:0,noLink:true});
  return {action:'later'};
 }
 const intoFile=(entry,run)=>run().catch(error=>{if(error.code==='SEAL_LOCKED'||error.code==='ENTRIES_UNAVAILABLE'&&entry.state?.profile==='project')return refused(entry,error);if(!error.syscall)throw error;log('Recovery: '+error.message);return elsewhere(entry,reasonOf(error));});
 async function orphan(entry){
  const choice=await box({type:'question',title:'Recovered Document',message:'NoteMind recovered unsaved changes to "'+nameOf(entry)+'".',detail:'The file they belonged to is no longer there. Save them as a new document?',buttons:['Save As…','Discard','Later'],defaultId:0,cancelId:2,noLink:true});
  if(choice===2)return {action:'later'};
  if(choice===1){await nmdoc.settle(entry,'discard');return {action:'discard'};}
  const saved=await saveAs(entry);return saved?{action:'saved',file:saved}:{action:'later'};
 }
 // The text may have been typed while the file was somewhere else (protect.cjs), and a copy of it can be there as well.
 const typedIn=entry=>entry.from?' They were typed in "'+entry.from+'".':'';
 async function act(entry){
  if(entry.status==='clean'){await nmdoc.settle(entry,'discard');return {action:'discard',status:entry.status};}
  if(entry.status==='unreadable'){log('Recovery: '+entry.folder+' could not be read and was left in place.');return {action:'kept',status:entry.status};}
  if(entry.status==='orphan')return {status:entry.status,...await orphan(entry)};
  const name=nameOf(entry);
  if(entry.status==='newer'){
   if(await working.readOnlyFile(entry.target))return {status:entry.status,...await elsewhere(entry,'The file is read only, or NoteMind may not change it.')};
   const choice=await box({type:'question',title:'Recover Unsaved Changes',message:'NoteMind found unsaved changes to "'+name+'".',detail:'They were made before NoteMind last closed without finishing.'+typedIn(entry)+' Recover them into the file?',buttons:['Recover','Discard Changes','Later'],defaultId:0,cancelId:2,noLink:true});
   if(choice===2)return {action:'later',status:entry.status};
   if(choice===1){await nmdoc.settle(entry,'discard');return {action:'discard',status:entry.status};}
   return {status:entry.status,...await intoFile(entry,()=>nmdoc.settle(entry,'pack'))};
  }
  // both changed: neither is thrown away without the user's say
  const choice=await box({type:'warning',title:'File and Unsaved Changes Both Changed',message:'"'+name+'" changed on disk, and NoteMind also has unsaved changes to it.',detail:'Keep Both opens the file as it is now and saves the unsaved changes as a separate file beside it.'+typedIn(entry),buttons:['Keep Both','Use Unsaved Changes','Use File As Saved','Later'],defaultId:0,cancelId:3,noLink:true});
  if(choice===3)return {action:'later',status:entry.status};
  if(choice===0)return {status:entry.status,...await intoFile(entry,async()=>({action:'keep-both',file:await keepBoth(entry)}))};
  if(choice===1)return {status:entry.status,...await intoFile(entry,()=>nmdoc.settle(entry,'pack'))};
  await nmdoc.settle(entry,'discard');return {action:'discard',status:entry.status};
 }
 const scan=()=>nmdoc.scan(workRoot,alive?{alive}:{});
 return {
  // Before a file is opened: settle whatever is left behind for exactly this file.
  beforeOpen:file=>serial(async()=>{
   const key=keyOf(file),results=[];
   if(seal.coverOf(file))for(const item of working.listWorking(workRoot)){
    // One that has a key is being made for another file right now (its state is not written yet): it keeps that key.
    if(item.state||seal.coverOf(item.folder)||!seal.coverLike(item.folder,file))continue;
    const state=working.readState(item.folder);if(!state||keyOf(state.source.path)!==key)seal.uncover(item.folder);
   }
   for(const entry of await scan())if(entry.state?.source?.path&&keyOf(entry.state.source.path)===key)results.push(await act(entry));
   return results;
  }),
  // At startup: every leftover working copy, once.
  startup:()=>serial(async()=>{const results=[];for(const entry of await scan())try{results.push(await act(entry));}catch(error){log('Recovery: '+error.message);}return results;}),
  // Working copies whose last pack just failed ({file,folder,code,failed}): asked about before NoteMind or the tab is gone. A file that
  // changed on disk is left to the next start, which offers both versions.
  kept:items=>serial(async()=>{
   const results=[];
   for(const item of items){
    const state=item.failed&&item.code!=='TARGET_CHANGED'?working.readState(item.folder):null;
    if(state&&working.later(state.changed,state.packed))try{results.push(await elsewhere({folder:item.folder,state,target:item.file,status:'newer'},reasonOf({code:item.code,message:item.error}),{discard:false,later:'Keep for Next Start'}));}catch(error){log('Recovery: '+error.message);}
   }
   return results;
  }),
  act:entry=>serial(()=>act(entry)),
  keepBoth,
 };
}
module.exports={createRecovery};
