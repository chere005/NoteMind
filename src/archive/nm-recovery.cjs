'use strict';
// Recovery of working copies left behind by a crash or a quit that could not finish (docs/NM-FORMAT-v2.md section 7.4), through
// the dialogs NoteMind already uses (a message box with buttons, a save dialog). Classification and settling are
// nm-document.scan / settle; this module only asks.
//   clean      nothing was lost: the folder is deleted without a word
//   newer      the .nm is as the working copy last saw it: offer the unsaved changes (as a new document when the .nm is read only)
//   both       the .nm changed too: ask, and keep both when the user wants
//   orphan     the .nm is gone: offer the working copy as a recovered document
//   unreadable left where it is for manual recovery
const {fs,fsp}=require('./nm-seal.cjs'),path=require('node:path'),{crc32}=require('node:zlib');
const nmdoc=require('./nm-document.cjs'),working=require('./nm-working.cjs'),seal=require('./nm-seal.cjs'),{exportWorkingCopy,keyOf}=require('./nm-session.cjs'),{eitherDisk}=require('../main/disk-trouble.cjs');
const nameOf=entry=>path.basename(entry.state?.source?.path||'Untitled.nm').replace(/\.(nm|wm|nmpr)$/i,'');
function createRecovery({workRoot,dialog,getWindow=()=>null,log=()=>{},defaultFolder=()=>require('node:os').homedir(),alive,earlier=async()=>{},gone=async()=>[],onWaiting=()=>{}}={}){
 // A start looks at every working copy that was left, and opens the last tabs, whose files look at theirs. What was answered with Later at one is not asked
 // again at the other. `starting` ends with the first look; after that a file that is opened again asks again.
 let queue=Promise.resolve(),starting=true;const later=new Set();
 const once=async(entry,again=false)=>{
  if(later.delete(entry.folder)&&!again&&fs.existsSync(entry.folder))return {action:'later',status:entry.status};
  const result=await act(entry);if((starting||again)&&result.action==='later')later.add(entry.folder);return result;
 };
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
   try{const file=await saveAs(entry);if(file)return {action:'saved',file};}catch(error){log('Recovery: '+error.message);why='They could not be saved there. '+said(error);}
  }
 }
 const said=error=>eitherDisk(error,workRoot);
 const reasonOf=error=>!(workRoot&&String(error.message).includes(workRoot))&&['EPERM','EACCES','EROFS','FILE_READ_ONLY'].includes(error.code)?'The file is read only, or NoteMind may not change it.':'They could not be saved into it. '+said(error);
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
 // The folder of a project whose password was changed or taken off outside NoteMind since: it is encrypted with the old one, so nothing in it can be
 // read. Only the files that other programs had open are there as they are, and what was saved into them then is in no project. The folder can be that
 // of a copy of the project, which has the same id and takes them in when it is opened: they stay, and what was answered for `file` is written down.
 const ANSWERED='.answered';
 async function savedElsewhere(file){
  const left=[],found=[],results=[];if(!/\.nmpr$/i.test(file))return results;
  for(const {folder,state,lock} of working.listWorking(workRoot)){
   const salt=state||lock?.live?null:await seal.sealedId(path.join(folder,working.STATE_NAME));if(!salt||seal.isUnlocked(salt))continue;   // one whose password is known is read and offered as a whole
   for(const item of working.shownCopies(folder))left.push({...item,folder});
  }
  if(!left.length)return results;
  const {archive,project}=await require('./nm-project.cjs').readContainer(file);
  try{for(const {id,copy,folder} of left)if(path.basename(folder).startsWith(project.id)){
   const held=archive.entries.find(entry=>entry.name.startsWith('files/'+id+'/')),bytes=await fsp.readFile(copy).catch(()=>null);if(!bytes||held&&held.size===bytes.length&&held.crc===crc32(bytes))continue;
   const answers=path.join(folder,ANSWERED),mark=nmdoc.sha([keyOf(file),id,path.basename(copy),bytes.length,crc32(bytes)].join('\n'));
   if(!(await fsp.readFile(answers,'utf8').catch(()=>'')).includes(mark))found.push({copy,answers,mark});   // saved again there: asked again
  }}finally{await archive.close();}
  for(const {copy,answers,mark} of found){
   const name=path.basename(copy),ext=path.extname(name);let why='It belongs to this project or to a copy of it, and was left under another password, so NoteMind could not take it in. Save it as a new file?';
   for(let done=false;!done;){
    const choice=await box({type:'warning',title:'Unsaved Changes',message:'"'+name+'" as another program last had it is not in the project "'+path.basename(file,path.extname(file))+'".',detail:why,buttons:['Save As…','Do Not Ask Again','Later'],defaultId:0,cancelId:2,noLink:true});
    if(choice===2){results.push({action:'later'});break;}
    if(choice===0)try{
     const picked=await dialog.showSaveDialog(parent(),{title:'Save Recovered File',defaultPath:path.join(path.dirname(file),path.basename(name,ext)+' (recovered)'+ext)});if(picked.canceled||!picked.filePath)continue;
     await require('./nm-project-import.cjs').writeReplacing(picked.filePath,await fsp.readFile(copy));results.push({action:'saved',file:picked.filePath});
    }catch(error){log('Recovery: '+error.message);why='It could not be saved there. '+said(error);continue;}
    else results.push({action:'kept'});
    await fsp.appendFile(answers,mark+'\n').catch(error=>log('Recovery: '+error.message));done=true;
   }
  }
  return results;
 }
 const scan=()=>nmdoc.scan(workRoot,alive?{alive}:{});
 // What `kept` asks about: {state, lost}, else null.
 const offers=async(item,probe=require('../main/file-presence.cjs').fileProbe())=>{
  const lost=item.failed&&item.code==='TARGET_CHANGED'&&!!seal.coverOf(item.folder)&&await probe(item.file)==='gone';
  const state=item.failed&&(item.code!=='TARGET_CHANGED'||lost)?working.readState(item.folder):null;
  return state&&working.later(state.changed,state.packed)?{state,lost}:null;
 };
 return {
  offers:async item=>!!await offers(item),
  // Before a file is opened: settle whatever is left behind for exactly this file.
  // `again`: the person asked for them in the open tab. Answered with Later once more, they are not asked about when that tab reads its file.
  beforeOpen:(file,{again=false}={})=>serial(async()=>{
   const key=keyOf(file),results=[];
   if(seal.coverOf(file))for(const item of working.listWorking(workRoot)){
    // One that has a key is being made for another file right now (its state is not written yet): it keeps that key.
    if(item.state||seal.coverOf(item.folder)||!seal.coverLike(item.folder,file))continue;
    const state=working.readState(item.folder);if(!state||keyOf(state.source.path)!==key)seal.uncover(item.folder);
   }
   await Promise.resolve(earlier(file,box)).catch(error=>log('Recovery: '+error.message));
   for(const entry of await scan())if(entry.state?.source?.path&&keyOf(entry.state.source.path)===key)results.push(await once(entry,again));
   onWaiting(file,results.some(result=>result.action==='later'));
   results.push(...await savedElsewhere(file).catch(error=>{log('Recovery: '+error.message);return [];}));
   return results;
  }),
  // At startup: every leftover working copy, once. Then those of protected files that are gone, which need their password first.
  startup:async()=>{
   const results=await serial(async()=>{const results=[];for(const entry of await scan())try{results.push(await once(entry));}catch(error){log('Recovery: '+error.message);}starting=false;return results;});
   return [...results,...await Promise.resolve(gone(box)).catch(error=>log('Recovery: '+error.message))||[]];
  },
  // Working copies whose last pack just failed ({file,folder,code,failed}): asked about before NoteMind or the tab is gone. A file that
  // changed on disk is left to the next start, which offers both versions. One with a password that is gone is asked about now, while its password is
  // known; one whose drive is away is not: its changes are offered when it is opened again.
  kept:items=>serial(async()=>{
   const results=[],probe=require('../main/file-presence.cjs').fileProbe();
   for(const item of items){
    const {state,lost}=await offers(item,probe)||{};
    if(state)try{results.push(await elsewhere({folder:item.folder,state,target:item.file,status:'newer'},lost?'The file is no longer there.':reasonOf({code:item.code,message:item.error}),{discard:false,later:'Keep for Next Start'}));}catch(error){log('Recovery: '+error.message);}
   }
   return results;
  }),
  act:entry=>serial(()=>act(entry)),
  keepBoth,
 };
}
module.exports={createRecovery};
