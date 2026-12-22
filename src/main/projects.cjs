const fs=require('node:fs/promises'),path=require('node:path'),nmproject=require('../archive/nm-project.cjs');
const seal=require('../archive/nm-seal.cjs'),hidden=require('./protected-project.cjs');
// Projects as the main process holds them: the registry of every project this machine has opened, the recents, and the
// one way a `.nmpr` (or an older `.wmpr` or an older `.wm` workspace) becomes a project value. `home` is shared by every window.
module.exports=function projects(home,root,migrationDir){
 const workspaces=require('./workspaces.cjs'),recents=require('./recents.cjs')(path.join(home,'recent.json'));
 const defaultFile=path.join(home,'Default Workspace.nmpr'),registry=workspaces.store(root,defaultFile,migrationDir);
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
  await recents.remember(project.file,'project');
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
 // A project file that moved: the registry, the recents and the window seeds that held its path follow, then the listeners.
 const listeners=[];
 async function moved(from,to,{owner}={}){
  const warnings=[];
  const known=await registry.byFile(from).catch(()=>null);
  try{await registry.move(from,to);}catch(error){warnings.push('Project registry: '+error.message);}
  try{await recents.forget(to);await recents.moved(from,to);}catch(error){warnings.push('Recent projects: '+error.message);}
  // A project that takes a neutral name leaves no entry under its old one, such as where it was before it was moved in Finder.
  if(hidden.isNeutral(hidden.stemOf(to)))try{
   const names=[hidden.stemOf(from),known?.name].filter(name=>name&&!hidden.isNeutral(name));
   const gone=await registry.prune(item=>!workspaces.sameFile(item.file,to)&&(!!known?.projectId&&item.projectId===known.projectId||names.some(name=>hidden.sameName(name,item.name)||hidden.sameName(name,hidden.stemOf(item.file)))));
   for(const item of gone)await recents.forget(item.file);
   await recents.pruneMissing();
  }catch(error){warnings.push('Project registry: '+error.message);}
  // A project window starts from workspace.json in its profile.
  for(const folder of [home,...(known?[path.join(root,known.id)]:[])]){
   try{
    const file=path.join(folder,'workspace.json'),seed=JSON.parse(await fs.readFile(file,'utf8'));
    if(!seed?.file||!workspaces.sameFile(seed.file,from))continue;
    const {fileRevision,...kept}=seed,temp=file+'.'+require('node:crypto').randomUUID()+'.tmp';
    try{await fs.writeFile(temp,JSON.stringify({...kept,file:to,name:hidden.stemOf(to)}),{flag:'wx'});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
   }catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))warnings.push('Project window: '+error.message);}
  }
  for(const listener of listeners)try{await listener(from,to);}catch(error){warnings.push(error.message);}
  return warnings;
 }
 async function added(file){
  const project=await workspaces.readProject(file,{id:await registry.newId(file)});
  await registry.put(project,false,{replace:true});
  await recents.remember(file,'project');
  return project;
 }
 // An empty project file, written at once; the name is the file's.
 async function create(file){
  file=path.resolve(file.toLowerCase().endsWith('.nmpr')?file:file+'.nmpr');
  try{await fs.access(file);throw Error('A project named '+path.basename(file)+' already exists there.');}catch(e){if(e.code!=='ENOENT')throw e;}
  // A new project is the section 8.2 container: one ZIP holding project.json, nothing linked.
  await nmproject.writeNew(file);
  return added(file);
 }
 // A password protected project in `folder`: the file has a neutral name and `name` is inside it, encrypted from the first byte.
 // The key is forgotten again; the window that opens the project asks for the password itself (section 11.2).
 async function createProtected(folder,name,password){
  const salt=await seal.create(password);
  let file;
  try{file=await nmproject.writeNewProtected(path.resolve(folder),{...nmproject.newProject(),name},salt);}finally{seal.forget(salt);}
  return added(file);
 }
 // Rename of a protected project changes the name inside it; the file keeps its neutral name. A file that still shows the name
 // (protected by an earlier NoteMind) takes a neutral one once the new name is inside. The project must be unlocked.
 async function renameProtected(project,name,{owner}={}){
  const sessions=require('../archive/nm-open-files.cjs').projectSessions(),from=project.file;
  await seal.adopt(from);
  const held=sessions.get(from),move=hidden.shows(from,held?held.project.name:await hidden.innerName(from));
  if(move&&(held?.notes?.size||held?.openFiles?.size))throw Error('Close the open notes of this project before renaming it.');
  await hidden.writeName(sessions,from,name);
  let file=from,warnings=[];
  if(move){
   try{await sessions.get(from)?.close();file=await hidden.moveFree(from,hidden.NEUTRAL);}
   catch(error){warnings.push('The file keeps its name: '+error.message);}
  }
  if(file!==from){seal.uncover(from);await seal.adopt(file);warnings.push(...await moved(from,file,{owner}));}
  return {...await workspaces.readProject(file,{id:project.id}),renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})};
 }
 // The project's file takes a new name (the name is the file's), and the registry and recents follow it.
 async function rename(project,name,{owner}={}){
  name=hidden.checkName(name);
  if(!project.file||project.id==='default')throw Error('This project cannot be renamed.');
  if(project.container&&await seal.sealedId(project.file))return renameProtected(project,name,{owner});
  if(project.container){
   const held=require('../archive/nm-open-files.cjs').projectSessions().get(project.file),target=path.join(path.dirname(project.file),name+'.nmpr');
   if(held?.notes?.size||held?.openFiles?.size)throw Error('Close the open notes of this project before renaming it.');
   if(!workspaces.sameFile(target,project.file)){try{await fs.lstat(target);throw Error('A project named '+name+' already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}}
   if(held)await held.close();
   if(!workspaces.sameFile(target,project.file))await fs.rename(project.file,target);
   const next={...await workspaces.readProject(target,project),name},warnings=[];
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
    await source.check();await fs.unlink(source.file);renamed=true;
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
  const id=await registry.newId(file),name=path.basename(file,path.extname(file));
  let saved={...project,id,name,file,readOnly:false};
  if(project.container){
   const source=project.id==='default'?defaultFile:project.file;
   if(!workspaces.sameFile(file,source)){
    await require('../archive/nm-open-files.cjs').projectSessions().get(source)?.pack();
    const temp=file+'.'+require('node:crypto').randomUUID().slice(0,8)+'.tmp';
    try{await fs.copyFile(source,temp);await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
   }
   saved=await workspaces.readProject(file,{id});
  }
  await registry.put(saved,false,{replace:!!project.container});
  await recents.remember(file,'project');
  return saved;
 }
 return {home,root,registry,recents,defaultFile,open,windowState,reload,create,createProtected,rename,saveAs,moved,prune:()=>registry.prune(),onMoved:listener=>{listeners.push(listener);},isProject};
};
