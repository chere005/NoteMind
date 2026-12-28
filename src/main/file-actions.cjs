const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
// `recoverable`: whether Recently Deleted holds an item of that path. The copies that choose their own name pass such a name by.
// `deleted`: the Markdown files in Recently Deleted. A move leaves the pictures they need (markdown-files.cjs).
module.exports=function fileActions(backupRoot,trash,{replaceDeletedAtPath,clearDeleted,restoreDeleted,recoverable=async()=>false,deleted=null}={}){
 const past=[],future=[];let pending=Promise.resolve();
 // The step the last Undo or Redo could not do. It is said once and tried once more; if it still fails it is left out, so the actions before it stay in reach.
 let refused=null;
 const reason=error=>{
  const item=error.path&&'"'+path.basename(error.path)+'"',code=item&&error.code;
  if(code==='ENOTEMPTY')return item+' is not empty';
  if(code==='EEXIST')return item+' already exists';
  if(code==='ENOENT'||code==='ENOTDIR')return item+' is no longer there';
  if(code==='EBUSY')return item+' is in use by another app';
  if(code==='EPERM'||code==='EACCES')return 'NoteMind is not allowed to change '+item;
  return code?item+' could not be changed ('+code+')':String(error.message).replace(/\.$/,'');
 };
 // A snapshot of the project from before a step that was left out does not know what that step had added: it stays listed while it is on disk.
 const listed=async(step,project)=>{
  if(!project)return null;
  const next={...project};
  for(const [list,target] of step.kept||[])if(!next[list].includes(target)&&await fs.lstat(target).then(()=>true,()=>false))next[list]=[...next[list],target];
  return next;
 };
 const absent=async target=>{try{await fs.lstat(target);throw Object.assign(Error('An item already exists at '+target),{code:'EEXIST'});}catch(e){if(e.code!=='ENOENT')throw e;}};
 // The same file reached by two spellings of its name (a case-only rename on macOS and Windows).
 const sameEntry=async(from,to)=>{try{const [a,b]=await Promise.all([fs.lstat(from),fs.lstat(to)]);return a.ino===b.ino&&a.dev===b.dev&&a.ino!==0;}catch{return false;}};
 // `trip` keeps what the last move of a step took along or copied: the way back takes that, whatever lies beside the file by then.
 const move=async(from,to,trip={})=>{
  if(from!==to&&await sameEntry(from,to)){
   const temp=require('../archive/short-names.cjs').beside(to,'.'+crypto.randomUUID().slice(0,8)+'.rename','.');
   await require('../archive/markdown-files.cjs').copy(from,temp,{move:true});
   try{await require('../archive/markdown-files.cjs').copy(temp,to,{move:true});}
   catch(error){await require('../archive/markdown-files.cjs').copy(temp,from,{move:true}).catch(()=>{});throw error;}
   return {from,to};
  }
  await absent(to);trip.took=await require('../archive/markdown-files.cjs').copy(from,to,{move:true,took:trip.took,deleted});trip.away=!trip.away;await followed(from,to,trip);return {from,to};};
 // A .md that was moved links back to files that stayed (`leads`). When one of those is moved after it, the link goes along.
 let led=[];
 const followed=async(from,to,trip)=>{
  const {keyPath}=require('./path-key.cjs'),old=keyPath(from),at=file=>{const key=keyPath(file);return key===old?to:key.startsWith(old+path.sep)?path.join(to,path.relative(from,file)):file;};
  for(const file of new Set(led.filter(item=>at(item.to)!==item.to&&keyPath(item.file)!==old).map(item=>at(item.file))))await require('../archive/markdown-files.cjs').follow(file,from,to).catch(()=>{});   // it is changed or gone: nothing to mend
  led=led.filter(item=>keyPath(item.file)!==old).map(item=>({...item,file:at(item.file),to:at(item.to)}));
  led=led.filter(item=>item.trip!==trip);
  // Of a folder these are the links of the .md files in it, {name, to}; back in its place they are as they were, and stay so.
  for(const lead of trip.took?.leads||[])if(!lead.name)led.push({file:to,to:lead});else if(trip.away)led.push({file:path.join(to,lead.name),to:lead.to,trip});
 };
 const snapshot=async source=>{const saved=path.join(backupRoot,crypto.randomUUID());await fs.mkdir(backupRoot,{recursive:true});await require('../archive/markdown-files.cjs').capture(source,saved);return saved;};
 const restore=async(saved,target)=>{await absent(target);await require('../archive/markdown-files.cjs').restore(saved,target);return {restored:target};};
 const record=step=>{past.push(step);future.length=0;refused=null;};
 const serial=fn=>{const next=pending.catch(()=>{}).then(fn);pending=next;return next;};
 const forgetDeleted=ids=>{
  if(!ids.length)return;
  const retired=new Set(ids),discard=new Set();
  for(const history of [past,future])for(const step of history){
   if(!retired.has(step.deletedId))continue;
   discard.add(step);
   if(step.createdCopy)discard.add(step.createdCopy);
  }
  for(const history of [past,future])for(let i=history.length-1;i>=0;i--)if(discard.has(history[i]))history.splice(i,1);
 };
 // Production restores through the library so clearing a recovery in another window also blocks file history.
 const remove=async(step,target)=>{
  if(!restoreDeleted)step.backup=await snapshot(target);
  step.deletedId=await trash(target);
 };
 const restoreRemoved=async(step,target)=>{
  const change=restoreDeleted?{restored:await restoreDeleted(step.deletedId)}:await restore(step.backup,target);
  step.deletedId=null;
  return change;
 };
 const duplicate=async(source,target,label,project)=>{
  await absent(target);
  await require('../archive/markdown-files.cjs').copy(source,target,{duplicate:true});
  try{await replaceDeletedAtPath?.(target,forgetDeleted);}
  catch(error){
   // The old row is gone and the library will retry its queued disk cleanup.
   if(!error.notemindRecoveryRetired)throw error;
  }
  const step={label,copyTarget:target,adds:['files',target],touches:{undo:[target],redo:[]},
   undo:async()=>{await remove(step,target);return {project};},
   redo:async()=>({...await restoreRemoved(step,target),project:project&&{...project,files:[...project.files,target]}})
  };
  record(step);
  return target;
 };
 return {
  sameEntry,recoverable,
  rename:(source,target)=>serial(async()=>{const trip={};await move(source,target,trip);record({label:'Move / Rename',touches:{undo:[target],redo:[source]},undo:()=>move(target,source,trip),redo:()=>move(source,target,trip)});return target;}),
  create:(target,project)=>serial(async()=>{
   await fs.mkdir(target);
   record({label:'New Section',adds:['folders',target],undo:async()=>{await fs.rmdir(target);return {project};},redo:async()=>{await fs.mkdir(target);return {project:project&&{...project,folders:[...project.folders,target]}};}});
   return target;
  }),
  duplicate:(source,target)=>serial(()=>duplicate(source,target,'Duplicate')),
  copyNotepad:(source,folder,project)=>serial(async()=>{
   const extension=path.extname(source);
   if(extension.toLowerCase()!=='.nm'||!(await fs.stat(source)).isFile())throw Error('Choose a NoteMind file to copy.');
   if(!(await fs.stat(folder)).isDirectory())throw Error('Choose a destination folder.');
   const stem=path.basename(source,extension);
   for(let i=1;i<10000;i++){
    const target=path.join(folder,i===1?stem+extension:`${stem} (${i})${extension}`);
    if(await recoverable(target))continue;
    try{return await duplicate(source,target,'Copy Notepad',project);}
    catch(error){if(error.code!=='EEXIST')throw error;}
   }
   throw Error('Could not find an available name.');
  }),
  trash:source=>serial(async()=>{
   const {keyPath}=require('./path-key.cjs'),sourceKey=keyPath(source);
   const createdCopy=past.findLast(step=>step.copyTarget&&keyPath(step.copyTarget)===sourceKey);
   const step={label:'Move to Trash',createdCopy,touches:{undo:[],redo:[source]},undo:()=>restoreRemoved(step,source),redo:()=>remove(step,source)};
   await remove(step,source);record(step);
  }),
  clearDeleted:id=>serial(()=>clearDeleted(id,forgetDeleted)),
  // A change to a project's files or folders joins the same history; undoing it hands the snapshot back to the window.
  project:(label,before,after)=>serial(async()=>{record({label,undo:async()=>({project:before}),redo:async()=>({project:after})});}),
  step:which=>serial(async()=>{
   const from=which==='undo'?past:future,to=which==='undo'?future:past;
   for(let step;(step=from.at(-1));){
    let change;
    try{change=await step[which]();}
    catch(error){
     if(error.code==='NOTEMIND_DELETED_UNAVAILABLE'){forgetDeleted([step.deletedId]);return null;}
     if(refused!==step){refused=step;throw Object.assign(Error('Could not '+which+' "'+step.label+'": '+reason(error)+'. '+(which==='undo'?'Undo':'Redo')+' again to skip it.'),{code:error.code,cause:error});}
     from.pop();refused=null;
     if(which==='undo'&&step.adds)for(const older of from)(older.kept||=[]).push(step.adds);
     continue;
    }
    from.pop();to.push(step);refused=null;
    return {label:step.label,change:change?.from?change:null,restored:change?.restored,project:await listed(step,change?.project)};
   }
   return null;
  }),
  // The paths the next undo or redo would move away or remove (open working copies there are settled first).
  pending:which=>{const from=which==='undo'?past:future,step=from.at(-1);return [step,step&&step===refused?from.at(-2):null].flatMap(next=>next?.touches?.[which]||[]);},
  status:()=>({undo:past.at(-1)?.label||null,redo:future.at(-1)?.label||null}),
 };
};
