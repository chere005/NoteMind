'use strict';
// Recovery of working copies left behind by a crash or a quit that could not finish (docs/NM-FORMAT-v2.md section 7.4), through
// the dialogs NoteMind already uses (a message box with buttons, a save dialog). Classification and settling are
// nm-document.scan / settle; this module only asks.
//   clean      nothing was lost: the folder is deleted without a word
//   newer      the .nm is as the working copy last saw it: offer the unsaved changes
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
 async function orphan(entry){
  const choice=await box({type:'question',title:'Recovered Document',message:'NoteMind recovered unsaved changes to "'+nameOf(entry)+'".',detail:'The file they belonged to is no longer there. Save them as a new document?',buttons:['Save As…','Discard','Later'],defaultId:0,cancelId:2,noLink:true});
  if(choice===2)return {action:'later'};
  if(choice===1){await nmdoc.settle(entry,'discard');return {action:'discard'};}
  const folder=fs.existsSync(path.dirname(entry.state.source.path))?path.dirname(entry.state.source.path):defaultFolder();
  const ext=entry.state?.profile==='project'?'nmpr':'nm';
  const picked=await dialog.showSaveDialog(parent(),{title:'Save Recovered Document',defaultPath:path.join(folder,nameOf(entry)+' (recovered).'+ext),filters:[{name:'NoteMind',extensions:[ext]}]});
  if(picked.canceled||!picked.filePath)return {action:'later'};
  const saved=await exportWorkingCopy({folder:entry.folder,state:entry.state,target:picked.filePath,removed:entry.state.removed||[]});
  await nmdoc.settle(entry,'discard');return {action:'saved',file:saved};
 }
 async function act(entry){
  if(entry.status==='clean'){await nmdoc.settle(entry,'discard');return {action:'discard',status:entry.status};}
  if(entry.status==='unreadable'){log('Recovery: '+entry.folder+' could not be read and was left in place.');return {action:'kept',status:entry.status};}
  if(entry.status==='orphan')return {status:entry.status,...await orphan(entry)};
  const name=nameOf(entry);
  if(entry.status==='newer'){
   const choice=await box({type:'question',title:'Recover Unsaved Changes',message:'NoteMind found unsaved changes to "'+name+'".',detail:'They were made before NoteMind last closed without finishing. Recover them into the file?',buttons:['Recover','Discard Changes','Later'],defaultId:0,cancelId:2,noLink:true});
   if(choice===2)return {action:'later',status:entry.status};
   if(choice===1){await nmdoc.settle(entry,'discard');return {action:'discard',status:entry.status};}
   await nmdoc.settle(entry,'pack');return {action:'pack',status:entry.status};
  }
  // both changed: neither is thrown away without the user's say
  const choice=await box({type:'warning',title:'File and Unsaved Changes Both Changed',message:'"'+name+'" changed on disk, and NoteMind also has unsaved changes to it.',detail:'Keep Both opens the file as it is now and saves the unsaved changes as a separate file beside it.',buttons:['Keep Both','Use Unsaved Changes','Use File As Saved','Later'],defaultId:0,cancelId:3,noLink:true});
  if(choice===3)return {action:'later',status:entry.status};
  if(choice===0){const saved=await keepBoth(entry);return {action:'keep-both',file:saved,status:entry.status};}
  if(choice===1){await nmdoc.settle(entry,'pack');return {action:'pack',status:entry.status};}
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
  act:entry=>serial(()=>act(entry)),
  keepBoth,
 };
}
module.exports={createRecovery};
