const fs=require('node:fs/promises'),path=require('node:path'),nmproject=require('../archive/nm-project.cjs');
// Projects as the main process holds them: the registry of every project this machine has opened, the recents, and the
// one way a `.nmpr` (or an older `.wmpr` or an older `.wm` workspace) becomes a project value. `home` is shared by every window.
module.exports=function projects(home,root,migrationDir){
 const workspaces=require('./workspaces.cjs'),recents=require('./recents.cjs')(path.join(home,'recent.json'));
 const defaultFile=path.join(home,'Default Workspace.nmpr'),registry=workspaces.store(root,defaultFile,migrationDir);
 // The library lists a container project's notes under the project file's path: its owner moves those records with the file.
 let moveRecords=(from,to,move)=>move(),copyRecords=async()=>{};
 // Open Recent is a convenience: a list another app holds for a moment must not turn a project that was made, saved or opened into an error.
 const remember=file=>recents.remember(file,'project').catch(()=>{});
 const isProjectFile=file=>/\.(nmpr|wmpr)$/i.test(file);
 async function isProject(file){
  if(isProjectFile(file))return true;
  if(!/\.(wm|nm)$/i.test(file))return false;
  // Legacy projects share the Notepad extension. Read only the bounded archive
  // directory here so routing an ordinary Notepad never opens its images twice.
  let archive;
  try{
   const {ArchiveSource}=require('../archive/archive-version-source.cjs');
   archive=await ArchiveSource.open(await fs.realpath(file));
   return archive.files.has('workspace.json');
  }catch{return false;}
  finally{await archive?.close();}
 }
 // Every route that reads a project file goes through the registry, which upgrades a `.wmpr` to `.nmpr` (workspaces.upgradeFile);
 // recents follow the file to its new path here.
 async function upgraded(from,project){
  if(from&&project?.file&&!workspaces.sameFile(from,project.file))await recents.moved(from,project.file).catch(()=>{});
  return project;
 }
 async function open(file){
  file=await fs.realpath(file);
  let project;
  if(isProjectFile(file))project=await upgraded(file,await registry.open(file));
  else{const converted=await workspaces.convertLegacy(file,await fs.readFile(file));project=await registry.open(converted.file,converted);}
  await remember(project.file);
  return project;
 }
 async function windowState(workspace){
  const id=workspace?.id||'default',known=(await registry.list()).find(item=>item.id===id);
  if(id==='default'){
   try{return await registry.open(defaultFile,{id});}catch(error){if(error.code!=='ENOENT')throw error;}
  }else if(known?.file||workspace?.file){
   const from=known?.file||workspace.file,state=await upgraded(from,await registry.open(from,known||workspace));
   // Before 1.53, New Section in a container project linked a folder beside the .nmpr, which a container never shows. Hand those
   // folders to the window once (it brings them in as groups); reading the container already dropped them from the project.
   // A container synced over a linking project (or a different container) must never import and trash the old project's folders.
   const sameContainer=known?.container&&known.projectId===state.projectId;
   const stranded=sameContainer&&!state.readOnly?(known.folders||[]).filter(folder=>typeof folder==='string'&&path.isAbsolute(folder)&&!/\.nmpr([\\/]|$)/i.test(folder)):[];
   if(stranded.length)state.strandedFolders=stranded;
   return state;
  }
  return known||workspace||null;
 }
 async function reload(workspace){
  const known=(await registry.list()).find(item=>item.id===workspace.id);
  const file=workspace.id==='default'?defaultFile:known?.file||workspace.file;
  if(!file)throw Error('This project has no saved file to reload.');
  return upgraded(file,await registry.open(file,known||workspace));
 }
 // An empty project file, written at once; the name is the file's.
 async function create(file){
  file=path.resolve(file.toLowerCase().endsWith('.nmpr')?file:file+'.nmpr');
  try{await fs.access(file);throw Error('A project named '+path.basename(file)+' already exists there.');}catch(e){if(e.code!=='ENOENT')throw e;}
  // A new project is the section 8.2 container: one ZIP holding project.json, nothing linked.
  await nmproject.writeNew(file);
  const project=await workspaces.readProject(file,{id:workspaces.idFor(file)});
  await registry.put(project);
  await remember(file);
  return project;
 }
 // The project's file takes a new name (the name is the file's), and the registry and recents follow it.
 async function rename(project,name,{owner}={}){
  name=String(name||'').trim();
  if(!name||/[\\/:*?"<>|]/.test(name)||name==='.'||name==='..')throw Error('Choose a name without slashes or other special characters.');
  if(!project.file||project.id==='default')throw Error('This project cannot be renamed.');
  if(project.container){
   const held=require('../archive/nm-open-files.cjs').projectSessions().get(project.file),target=path.join(path.dirname(project.file),name+'.nmpr');
   if(held?.notes?.size||held?.openFiles?.size)throw Error('Close the open notes of this project before renaming it.');
   if(!workspaces.sameFile(target,project.file)){try{await fs.lstat(target);throw Error('A project named '+name+' already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}}
   if(held)await held.close();
   const warnings=[];
   if(!workspaces.sameFile(target,project.file)){
    let moved=false;
    try{await moveRecords(project.file,target,async()=>{await require('../archive/move-entry.cjs').moveEntry(project.file,target);moved=true;});}
    catch(error){if(!moved)throw error;warnings.push('Notepad library: '+error.message);}
   }
   const next={...await workspaces.readProject(target,project),name};
   try{await registry.put(next,false,{owner});}catch(error){warnings.push('Project registry: '+error.message);}
   try{await recents.moved(project.file,target);}catch(error){warnings.push('Recent projects: '+error.message);}
   return {...next,renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})};
  }
  const source=await registry.prepareRename(project,{owner}),target=path.join(path.dirname(source.file),name+'.nmpr');let renamed=false;
  if(!workspaces.sameFile(target,source.file)){
   try{await fs.lstat(target);throw Error('A project named '+name+' already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}
   await source.check();let prepared=false,owned=source.stat;
   const sameOwner=named=>named.isFile()&&!named.isSymbolicLink()&&named.dev===owned.dev&&named.ino===owned.ino,hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
   try{
    try{await fs.link(source.file,target);prepared=true;}
    catch(error){
     if(!['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV'].includes(error.code))throw error;
     const handle=await fs.open(target,'wx');try{owned=await handle.stat({bigint:true});prepared=true;const bytes=await fs.readFile(source.file);if(hash(bytes)!==source.revision.hash)throw Error('This project changed outside NoteMind. Reopen it before renaming.');await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
    }
    const named=await fs.lstat(target,{bigint:true});if(!sameOwner(named)||hash(await fs.readFile(target))!==source.revision.hash||!sameOwner(await fs.lstat(target,{bigint:true})))throw Error('The rename destination changed outside NoteMind. Try again.');
    await require('../archive/nm-working.cjs').briefly(async()=>{await source.check();await fs.unlink(source.file);});renamed=true;
   }catch(error){if(prepared)try{const named=await fs.lstat(target,{bigint:true});if(sameOwner(named))await fs.unlink(target);}catch(cleanup){if(cleanup.code!=='ENOENT')error.renameCleanupError=cleanup.message;}throw error;}
  }
  const next={...project,...source.project,name,file:target,fileRevision:{path:require('./path-key.cjs').keyPath(target),hash:source.revision.hash}},warnings=[];
  try{await registry.put(next,false,{owner});}catch(error){if(!renamed)throw error;warnings.push('Project registry: '+error.message);}
  try{await recents.moved(project.file,target);}catch(error){if(!renamed)throw error;warnings.push('Recent projects: '+error.message);}
  return renamed?{...next,renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})}:next;
 }
 // Save Project As. A container project is one file, so the copy is that file once what is open from it has been packed;
 // the registry only writes the older link lists.
 async function saveAs(project,file){
  file=path.resolve(file.toLowerCase().endsWith('.nmpr')?file:file+'.nmpr');
  const id=workspaces.idFor(file),name=path.basename(file,path.extname(file));
  let saved={...project,id,name,file,readOnly:false};
  if(project.container){
   const source=project.id==='default'?defaultFile:project.file;
   if(!workspaces.sameFile(file,source)){
    await require('../archive/nm-open-files.cjs').projectSessions().get(source)?.pack();
    const temp=require('../archive/short-names.cjs').beside(file,'.'+require('node:crypto').randomUUID().slice(0,8)+'.tmp');
    try{await fs.copyFile(source,temp);await require('../archive/nm-working.cjs').renameWithRetry(temp,file,{io:fs});}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
    await copyRecords(source,file).catch(()=>{});   // the project is saved: without them its notes are listed when they are opened
   }
   saved=await workspaces.readProject(file,{id});
  }
  await registry.put(saved);
  await remember(file);
  return saved;
 }
 return {home,root,registry,recents,defaultFile,open,windowState,reload,create,rename,saveAs,isProject,onRename:fn=>{moveRecords=fn;},onCopy:fn=>{copyRecords=fn;}};
};
