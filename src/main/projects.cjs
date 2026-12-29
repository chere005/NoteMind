const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{randomUUID,randomInt}=require('node:crypto'),nmproject=require('../archive/nm-project.cjs');
const seal=require('../archive/nm-seal.cjs'),hidden=require('./protected-project.cjs'),startupLog=require('./startup-log.cjs');
const {keyPath}=require('./path-key.cjs');
const DAYS_30=30*86400000,RETRY_MS=31000;   // a registry lock left by a crash counts for 30 seconds
const missing=file=>fs.lstat(file).then(()=>false,error=>error.code==='ENOENT');
// Projects as the main process holds them: the registry of every project this machine has opened, the recents, and the
// one way a `.nmpr` (or an older `.wmpr` or an older `.wm` workspace) becomes a project value. `home` is shared by every window.
module.exports=function projects(home,root,migrationDir,{retryMs=RETRY_MS}={}){
 const workspaces=require('./workspaces.cjs'),recents=require('./recents.cjs')(path.join(home,'recent.json'));
 const defaultFile=path.join(home,'Default Workspace.nmpr'),registry=workspaces.store(root,defaultFile,migrationDir);
 // The library lists a container project's notes under the project file's path: its owner moves those records with the file.
 let moveRecords=(from,to,move)=>move(),copyRecords=(from,to,place)=>place();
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
  if(isProjectFile(file)){
   const listed=await registry.list();
   project=await upgraded(file,await registry.open(file));
   // The entry had taken a neutral name while its file was away: what its window kept follows it back.
   const was=listed.find(item=>item.id===project.id)?.file;
   if(was&&hidden.isNeutral(hidden.stemOf(was))&&!workspaces.sameFile(was,project.file))await followWindows(project.id,was,project.file);
  }
  else{const converted=await workspaces.convertLegacy(file,await require('../archive/replace-file.cjs').afresh(()=>fs.readFile(file)));project=await registry.open(converted.file,converted);}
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
 const namesIn=folder=>fs.readdir(folder).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
 // What a window folder keeps of each note opened in it (notes-store.cjs draft): <id>.wm, and <id>.json with its path and whether it
 // has unsaved text. `state` is null when that cannot be read.
 async function drafts(folder){
  const at=path.join(folder,'note-recovery'),ids=new Set((await namesIn(at)).filter(name=>name!=='session.json').map(name=>name.replace(/\.(wm|json)$/,'')));
  return Promise.all([...ids].map(async id=>({file:path.join(at,id),state:await fs.readFile(path.join(at,id+'.json'),'utf8').then(JSON.parse).catch(()=>null)})));
 }
 // Whether a window folder holds work that is not in its project: working copies, or drafts with unsaved text.
 async function unsaved(folder){
  try{return !!(await namesIn(path.join(folder,'open'))).length||(await drafts(folder)).some(({state})=>state?.dirty!==false);}catch{return true;}
 }
 const rewrite=async(file,change)=>{
  const value=change(JSON.parse(await fs.readFile(file,'utf8')));if(!value)return;
  const temp=file+'.'+randomUUID()+'.tmp';
  try{await fs.writeFile(temp,JSON.stringify(value),{flag:'wx'});await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
 };
 // What a window folder keeps under a project's old path: the seed it starts from, the tabs it has open and the drafts of its notes.
 // A draft without unsaved text goes when the name is hidden: like the library, the app keeps no text of a protected note.
 async function followWindow(folder,from,to){
  const warnings=[],key=keyPath(from),under=file=>typeof file==='string'&&(keyPath(file)===key||keyPath(file).startsWith(key+path.sep));
  const seed=value=>{if(!value?.file||!workspaces.sameFile(value.file,from))return null;const {fileRevision,...kept}=value;return {...kept,file:to,name:hidden.stemOf(to)};};
  const tabs=value=>{if(!value?.tabs?.some(tab=>under(tab?.path)))return null;return {...value,tabs:value.tabs.map(tab=>under(tab?.path)?{...tab,path:to+tab.path.slice(from.length)}:tab)};};
  for(const [name,change] of [['workspace.json',seed],[path.join('note-recovery','session.json'),tabs]])
   try{await rewrite(path.join(folder,name),change);}catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError))warnings.push('Project window: '+error.message);}
  try{
   for(const {file,state} of await drafts(folder))if(under(state?.path)){
    if(state.dirty===false&&hidden.isNeutral(hidden.stemOf(to)))for(const extension of ['.wm','.json'])await fs.rm(file+extension,{force:true});
    else await rewrite(file+'.json',value=>({...value,path:to+state.path.slice(from.length)}));
   }
  }catch(error){warnings.push('Project window: '+error.message);}
  return warnings;
 }
 // The first window's folder and the project's own.
 const foldersOf=id=>[home,...(id?[path.join(root,id)]:[])];
 // Where each window there can be keeps its working copies: also one whose project was taken off the list, which gets its folder back.
 const windowFolders=async name=>[home,...(await namesIn(root)).map(id=>path.join(root,id))].map(folder=>path.join(folder,name)),workFolders=()=>windowFolders('open'),recoveryFolders=()=>windowFolders('note-recovery');
 const followWindows=async(id,from,to)=>{const warnings=[];for(const folder of foldersOf(id))warnings.push(...await followWindow(folder,from,to));return warnings;};
 // A project that takes a neutral name leaves no entry under its old one, such as where it was before it was moved in Finder.
 // An entry of the same project whose file is missing follows the name in its own folder, so it links up again if the file returns
 // (workspaces.cjs open); when another entry has that name already it is forgotten. One with unsaved work gets a number that no file
 // is given (protected-project.cjs), so that no project takes its place either.
 // One that only has the same name is forgotten only when that loses nothing: unsaved work comes before hiding a name.
 function retire(from,to,known){
  const names=[hidden.stemOf(from),known?.name].filter(name=>name&&!hidden.isNeutral(name)),stem=hidden.stemOf(to);
  return registry.retire(async(item,items)=>{
   if(workspaces.sameFile(item.file,to))return;
   if(item.id===known?.id||known?.projectId&&item.projectId){
    if(item.projectId!==known.projectId||hidden.isNeutral(hidden.stemOf(item.file))||!await missing(item.file))return;
    // `was`: a mark of the path it had, so that this file, and not a copy beside it, links up again.
    const {fileRevision,...kept}=item,named=name=>({...kept,was:item.was||workspaces.markOf(item.file),file:path.join(path.dirname(item.file),name+'.nmpr'),name}),next=named(stem);
    const taken=items.some(x=>x.file&&workspaces.sameFile(x.file,next.file));
    if((taken||item.id!==known.id)&&await unsaved(path.join(root,item.id)))return named(hidden.NEUTRAL+' '+randomInt(1e8,1e9));
    return taken?null:next;
   }
   if(!names.some(name=>hidden.sameName(name,item.name)||hidden.sameName(name,hidden.stemOf(item.file))))return;
   const folder=path.dirname(item.file);
   if(!await fs.stat(folder).then(stat=>stat.isDirectory(),()=>false)||!await missing(item.file)||!await missing(path.join(folder,'.'+path.basename(item.file)+'.icloud')))return;
   return await unsaved(path.join(root,item.id))?undefined:null;
  });
 }
 // Whether the entry that `to` got by being opened there stays, because its window folder has unsaved work. The one of `from` is
 // then forgotten, unless it has some too (`retire` takes its name).
 async function keepNewer(from,to){
  let kept=false;
  await registry.retire(async(item,items)=>{
   const newer=workspaces.sameFile(item.file,from)&&items.find(x=>x.file&&workspaces.sameFile(x.file,to));
   if(!newer||!await unsaved(path.join(root,newer.id)))return;
   kept=true;return await unsaved(path.join(root,item.id))?undefined:null;
  });
  return kept;
 }
 // A project file that moved: the registry, the recents and what windows stored under its path follow, then the listeners.
 // `late`: a move finished after a crash or a busy registry, when the project may have been opened at `to` in the meantime.
 const listeners=[];
 async function moved(from,to,{late=false}={}){
  const warnings=[],neutral=hidden.isNeutral(hidden.stemOf(to));
  // After a crash the registry may have followed already.
  const known=await registry.byFile(from).catch(()=>null)||late&&await registry.byFile(to).catch(()=>null);
  try{if(!late||!await keepNewer(from,to))await registry.move(from,to);}catch(error){warnings.push('Project registry: '+error.message);}
  try{await recents.moved(from,to);}catch(error){warnings.push('Recent projects: '+error.message);}
  const windows=[[known?.id,from,to]];
  if(neutral)try{
   for(const [item,next] of await retire(from,to,known)){
    await recents.forget(item.file);
    windows.push([item.id,item.file,next?.file||to]);
    if(!next)for(const name of ['workspace.json',path.join('note-recovery','session.json')])await fs.rm(path.join(root,item.id,name),{force:true}).catch(()=>{});
   }
   await recents.pruneMissing();
  }catch(error){warnings.push('Project registry: '+error.message);}
  for(const move of windows)warnings.push(...await followWindows(...move));
  // Earlier runs may have logged the old name.
  if(neutral)for(const folder of new Set(windows.flatMap(([id])=>foldersOf(id))))await startupLog.clean(folder).catch(error=>warnings.push('Log: '+error.message));
  for(const listener of listeners)try{await listener(from,to,{late});}catch(error){warnings.push('Library: '+error.message);}
  return warnings;
 }
 // ----- moving a project file -----
 // A crash between the rename and the registry would leave the old name there and the project cut off from its window folder:
 // the rename is written down first (moving-<id>.json) and finished at the next start.
 const stat=file=>fs.lstat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
 const isBusy=warnings=>(warnings||[]).some(warning=>/^(Project registry|Library): /.test(warning));
 // Finish or undo what `journal` says and delete it. It stays when that cannot be told now (a folder that is not there), unless it
 // is `old`, and when the registry or the library was busy, which is tried again a little later in this run.
 async function settle(journal,value,{late=true,old=false}={}){
  const {from,to}=value;
  let done=false,busy=false;
  try{
   const source=await stat(from),target=await stat(to);
   if(source){if(target&&!target.size)await fs.rm(to,{force:true});done=true;}
   else if(target?.isFile()&&target.size){busy=isBusy(await moved(from,to,{late}));done=true;}
  }catch{}
  if(busy)again(journal,value);
  else if(done||old)await fs.rm(journal,{force:true}).catch(()=>{});
 }
 const again=(journal,value)=>{setTimeout(()=>void settle(journal,value),retryMs).unref?.();};
 // Give the project file the first free of `stem`, run `follow(to)` (it resolves to the warnings of `moved`), and resolve to where it is.
 async function relocate(from,stem,follow){
  const journal=path.join(root,'moving-'+randomUUID()+'.json');let written=null;
  const write=async to=>{
   written={from,to,pid:process.pid};
   await fs.mkdir(root,{recursive:true});const temp=journal+'.tmp';
   try{await fs.writeFile(temp,JSON.stringify(written),{flag:'wx'});await fs.rename(temp,journal);}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
  };
  let to;
  try{to=await hidden.moveFree(from,stem,write);}catch(error){if(written)await settle(journal,written,{late:false});throw error;}
  if(to!==from){if(isBusy(await follow(to)))again(journal,written);else await fs.rm(journal,{force:true}).catch(()=>{});}
  return to;
 }
 // The paths of project files whose move is written down and not finished: their library records still wait to follow (notes-store.cjs pruneStale),
 // while the file is where it went.
 async function leaving(){
  const names=(await namesIn(root)).filter(name=>/^moving-[^.]+(\.\d+)?\.json$/i.test(name));
  return (await Promise.all(names.map(name=>fs.readFile(path.join(root,name),'utf8').then(JSON.parse).then(async value=>await stat(value.to)?value.from:null).catch(()=>null)))).filter(file=>typeof file==='string');
 }
 const alive=pid=>{try{process.kill(pid,0);return true;}catch(error){return error.code!=='ESRCH';}};
 // At start-up: finish or undo what a process that is gone had written down. Several processes may start at once: one takes each.
 async function recover(){
  let names;try{names=await fs.readdir(root);}catch(error){if(error.code==='ENOENT')return;throw error;}
  for(const name of names){
   const found=/^moving-[0-9a-f-]+(?:\.(\d+))?\.json(\.tmp)?$/i.exec(name);if(!found)continue;
   const file=path.join(root,name),drop=()=>fs.rm(file,{force:true}).catch(()=>{});
   let age,value;
   try{
    age=Date.now()-(await fs.stat(file)).mtimeMs;
    if(found[2]){if(age>60000)await drop();continue;}
    value=JSON.parse(await fs.readFile(file,'utf8'));
    if(!['from','to'].every(key=>typeof value?.[key]==='string')||!Number.isSafeInteger(value.pid)||value.pid<=0)throw Error('Unreadable.');
   }catch(error){if(error.code!=='ENOENT')await drop();continue;}
   // The process that took it over counts, else the one that wrote it. Its number is another process's after a restart of the computer.
   const old=age>DAYS_30;if(!old&&age<os.uptime()*1000&&alive(Number(found[1])||value.pid))continue;
   const claim=path.join(root,'moving-'+randomUUID()+'.'+process.pid+'.json');
   try{await fs.rename(file,claim);}catch{continue;}
   await settle(claim,value,{old});
  }
 }
 async function added(file){
  const project=await workspaces.readProject(file,{id:await registry.newId(file)});
  await registry.put(project,false,{replace:true});
  await remember(file);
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
 async function renameProtected(project,name){
  const sessions=require('../archive/nm-open-files.cjs').projectSessions(),from=project.file;
  await seal.adopt(from);
  const held=sessions.get(from),move=hidden.shows(from,held?held.project.name:await hidden.innerName(from));
  if(move&&(held?.notes?.size||held?.openFiles?.size))throw Error('Close the open notes of this project before renaming it.');
  await hidden.writeName(sessions,from,name);
  let file=from,warnings=[];
  if(move){
   try{
    await sessions.get(from)?.close();
    file=await relocate(from,hidden.NEUTRAL,async to=>{file=to;seal.uncover(from);await seal.adopt(to);const found=await moved(from,to);warnings.push(...found);return found;});
   }catch(error){if(file!==from)throw error;warnings.push('The file keeps its name: '+error.message);}
  }
  return {...await workspaces.readProject(file,{id:project.id}),renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})};
 }
 // The project's file takes a new name (the name is the file's), and the registry and recents follow it.
 async function rename(project,name,{owner}={}){
  name=hidden.checkName(name);
  if(!project.file||project.id==='default')throw Error('This project cannot be renamed.');
  if(project.container&&await seal.sealedId(project.file))return renameProtected(project,name);
  if(project.container){
   const held=require('../archive/nm-open-files.cjs').projectSessions().get(project.file),target=path.join(path.dirname(project.file),name+'.nmpr');
   if(held?.notes?.size||held?.openFiles?.size)throw Error('Close the open notes of this project before renaming it.');
   if(!workspaces.sameFile(target,project.file)){try{await fs.lstat(target);throw Error('A project named '+path.basename(target)+' already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}}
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
   warnings.push(...await followWindows(project.id,project.file,target));
   return {...next,renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})};
  }
  const source=await registry.prepareRename(project,{owner}),target=path.join(path.dirname(source.file),name+'.nmpr');let renamed=false;
  if(!workspaces.sameFile(target,source.file)){
   try{await fs.lstat(target);throw Error('A project named '+path.basename(target)+' already exists.');}catch(error){if(error.code!=='ENOENT')throw error;}
   await source.check();let prepared=false,owned=source.stat;
   const sameOwner=named=>named.isFile()&&!named.isSymbolicLink()&&named.dev===owned.dev&&named.ino===owned.ino,hash=bytes=>require('node:crypto').createHash('sha256').update(bytes).digest('hex');
   try{
    try{await fs.link(source.file,target);prepared=true;}
    catch(error){
     if(!['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EINVAL'].includes(error.code))throw error;
     const handle=await fs.open(target,'wx');try{owned=await handle.stat({bigint:true});prepared=true;const bytes=await fs.readFile(source.file);if(hash(bytes)!==source.revision.hash)throw Error('This project changed outside NoteMind. Reopen it before renaming.');await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
    }
    const named=await fs.lstat(target,{bigint:true});if(!sameOwner(named)||hash(await fs.readFile(target))!==source.revision.hash||!sameOwner(await fs.lstat(target,{bigint:true})))throw Error('The rename destination changed outside NoteMind. Try again.');
    await require('../archive/nm-working.cjs').briefly(async()=>{const {look,removeOwned}=require('../archive/replace-file.cjs'),now=look(source.file);await source.check();if(!await removeOwned(source.file,now))throw Error('This project changed outside NoteMind. Reopen it before renaming.');});renamed=true;
   }catch(error){
    // The new name goes only while there is a whole project at the old one: this one, or what another program made of it.
    if(prepared)try{if(!sameOwner(await fs.lstat(source.file,{bigint:true})))JSON.parse(await fs.readFile(source.file,'utf8'));const named=await fs.lstat(target,{bigint:true});if(sameOwner(named))await fs.unlink(target);}catch(cleanup){if(cleanup.code!=='ENOENT')error.renameCleanupError=cleanup.message;}
    throw error;
   }
  }
  const next={...project,...source.project,name,file:target,fileRevision:{path:require('./path-key.cjs').keyPath(target),hash:source.revision.hash}},warnings=[];
  try{await registry.put(next,false,{owner});}catch(error){if(!renamed)throw error;warnings.push('Project registry: '+error.message);}
  try{await recents.moved(project.file,target);}catch(error){if(!renamed)throw error;warnings.push('Recent projects: '+error.message);}
  warnings.push(...await followWindows(project.id,project.file,target));
  return renamed?{...next,renameCommitted:true,...(warnings.length?{renameWarnings:warnings}:{})}:next;
 }
 // Save Project As. A container project is one file, so the copy is that file once what is open from it has been packed;
 // the registry only writes the older link lists. null: the person was asked about its history and cancelled.
 async function saveAs(project,file){
  file=path.resolve(file.toLowerCase().endsWith('.nmpr')?file:file+'.nmpr');
  const id=await registry.newId(file),name=path.basename(file,path.extname(file));
  let saved={...project,id,name,file,readOnly:false};
  if(project.container){
   const source=project.id==='default'?defaultFile:project.file;
   if(!workspaces.sameFile(file,source)){
    await require('../archive/nm-open-files.cjs').projectSessions().get(source)?.pack();
    const temp=require('../archive/short-names.cjs').beside(file,'.'+require('node:crypto').randomUUID().slice(0,8)+'.tmp');
    const replacing=require('../archive/replace-file.cjs'),seen=replacing.look(file);let placed=false;const place=async()=>{await replacing.replaceFile(temp,file,{seen});placed=true;};
    // The history of its notes is copied before the copy gets its name. After that the project is saved: its notes are listed when they are opened.
    try{await fs.copyFile(source,temp);await copyRecords(source,file,place).catch(error=>{if(!placed)throw error;});if(!placed)return null;}finally{await fs.rm(temp,{force:true}).catch(()=>{});}
   }
   saved=await workspaces.readProject(file,{id});
  }
  await registry.put(saved,false,{replace:!!project.container});
  await remember(file);
  return saved;
 }
 return {home,root,workFolders,recoveryFolders,registry,recents,defaultFile,open,windowState,reload,create,createProtected,rename,saveAs,moved,relocate,recover,leaving,onMoved:listener=>{listeners.push(listener);},isProject,onRename:fn=>{moveRecords=fn;},onCopy:fn=>{copyRecords=fn;}};
};
