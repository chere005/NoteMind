const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
module.exports=function fileActions(backupRoot,trash,{replaceDeletedAtPath,clearDeleted,restoreDeleted}={}){
 const past=[],future=[];let pending=Promise.resolve();
 const absent=async target=>{try{await fs.lstat(target);throw Object.assign(Error('An item already exists at '+target),{code:'EEXIST'});}catch(e){if(e.code!=='ENOENT')throw e;}};
 const move=async(from,to)=>{await absent(to);await require('../archive/markdown-files.cjs').copy(from,to,{move:true});return {from,to};};
 const snapshot=async source=>{const saved=path.join(backupRoot,crypto.randomUUID());await fs.mkdir(backupRoot,{recursive:true});await require('../archive/markdown-files.cjs').capture(source,saved);return saved;};
 const restore=async(saved,target)=>{await absent(target);await require('../archive/markdown-files.cjs').restore(saved,target);return {restored:target};};
 const record=step=>{past.push(step);future.length=0;};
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
  const step={label,copyTarget:target,
   undo:async()=>{await remove(step,target);return {project};},
   redo:async()=>({...await restoreRemoved(step,target),project:project&&{...project,files:[...project.files,target]}})
  };
  record(step);
  return target;
 };
 return {
  rename:(source,target)=>serial(async()=>{await move(source,target);record({label:'Move / Rename',undo:()=>move(target,source),redo:()=>move(source,target)});return target;}),
  create:(target,project)=>serial(async()=>{
   await fs.mkdir(target);
   record({label:'New Section',undo:async()=>{await fs.rmdir(target);return {project};},redo:async()=>{await fs.mkdir(target);return {project:project&&{...project,folders:[...project.folders,target]}};}});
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
    try{return await duplicate(source,target,'Copy Notepad',project);}
    catch(error){if(error.code!=='EEXIST')throw error;}
   }
   throw Error('Could not find an available name.');
  }),
  trash:source=>serial(async()=>{
   const {keyPath}=require('./path-key.cjs'),sourceKey=keyPath(source);
   const createdCopy=past.findLast(step=>step.copyTarget&&keyPath(step.copyTarget)===sourceKey);
   const step={label:'Move to Trash',createdCopy,undo:()=>restoreRemoved(step,source),redo:()=>remove(step,source)};
   await remove(step,source);record(step);
  }),
  clearDeleted:id=>serial(()=>clearDeleted(id,forgetDeleted)),
  // A change to a project's files or folders joins the same history; undoing it hands the snapshot back to the window.
  project:(label,before,after)=>serial(async()=>{record({label,undo:async()=>({project:before}),redo:async()=>({project:after})});}),
  step:which=>serial(async()=>{
   const from=which==='undo'?past:future,to=which==='undo'?future:past,step=from.at(-1);
   if(!step)return null;
   let change;
   try{change=await step[which]();}
   catch(error){if(error.code!=='NOTEMIND_DELETED_UNAVAILABLE')throw error;forgetDeleted([step.deletedId]);return null;}
   from.pop();to.push(step);
   return {label:step.label,change:change?.from?change:null,restored:change?.restored,project:change?.project||null};
  }),
  status:()=>({undo:past.at(-1)?.label||null,redo:future.at(-1)?.label||null}),
 };
};
